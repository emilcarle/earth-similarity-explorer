"""The assignment stage that gives every pixel its codes in the winning codebook.

The stage chooses the winner among the runs of the sweep. It gives every pixel of the
area the pair of codes whose approximation is most similar to the pixel. An HNSW graph
finds each pixel's stage-1 candidates, and every candidate gets its exact stage-2 code.
The stage also measures how faithful the winner is and writes these scores to the area's
metrics. Last, it writes the area statistics, which every search's signature starts
from.

Terms:
    winner: The run with the lowest relative approximation error. Of several tied runs,
        the first listed wins.
    HNSW graph: An index that finds similar vectors quickly without comparing every
        pair.
    code grid: The codes of the pixels of a raster as a uint16 array (2 × rows ×
        columns). The first band holds the stage-1 codes and the second band holds the
        stage-2 codes. Pixels outside the area hold CODES_NODATA in both bands.
    best-F1 threshold: The similarity at or above which the pixels that a search
        retrieves match a query's class best.
    overlap shares: How the pixels that the raw search or the winner retrieves divide
        into three groups. Both searches retrieve the first group, only the raw search
        retrieves the second and only the winner retrieves the third.

Terms of the codebook are defined in pipeline.codebook, those of the evaluation in
pipeline.evaluation, those of the sweep in pipeline.stages.training and those of the
release in shared.

Run from the project root with
    uv run python -m earth_similarity_explorer.pipeline.stages.assignment <area id>
"""

import argparse
import time
from pathlib import Path
from typing import Any

import faiss
import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import MultiPolygon, Polygon

from earth_similarity_explorer.pipeline.boundary import (
    define_tile_extent,
    define_utm_epsg,
    load_boundary,
)
from earth_similarity_explorer.pipeline.codebook import (
    Codebook,
    approximate_pixels,
    find_pixel_codes,
)
from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import (
    decode_tile,
    decode_vectors,
    get_inside_mask,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.evaluation import get_rarity_bands
from earth_similarity_explorer.pipeline.params import Params, load_params
from earth_similarity_explorer.settings import (
    AREA_STATISTICS_CHUNK_PAIRS,
    AREA_STATISTICS_FILE,
    BENCHMARK_DIR,
    CLASS_LABELS_FILE,
    CLASS_QUERIES_FILE,
    CODEBOOK_DIR,
    CODES_BANDS,
    CODES_FILE,
    CODES_GEOTIFF_OPTIONS,
    CODES_NODATA,
    EMBEDDING_BANDS,
    EMBEDDING_PIXEL_SIZE_M,
    EVALUATION_PIXELS_FILE,
    HNSW_BUILD_CANDIDATES,
    HNSW_LINKS,
    HNSW_SEARCH_CANDIDATES,
    METRICS_FILE,
    QUERY_OVERLAPS_FILE,
    RUN_CODEBOOKS_DIR,
    RUNS_FILE,
    SAMPLES_DIR,
    STAGE1_CODES_FILE,
    STAGE2_CODES_FILE,
    TRAINING_DIR,
)


# WINNER
def get_best_model(runs: pd.DataFrame) -> pd.Series:
    """Choose the winner among the runs.

    Args:
        runs: The runs table (table with one row per run and among others the columns
            run (str) and relative_approximation_error (float64)).

    Returns:
        The winner's row of the runs table (Series indexed by column name).
    """
    # argmin gives the position of the first lowest error
    return runs.iloc[int(runs["relative_approximation_error"].to_numpy().argmin())]


# PIXEL CODES
def build_stage1_graph(stage1_codes: np.ndarray) -> Any:
    """Build an HNSW graph that finds stage-1 codes by cosine similarity.

    Args:
        stage1_codes: Stage-1 codes (float32 array, K1 × 64).

    Returns:
        FAISS HNSW index over the stage-1 codes.
    """
    # Link the codes by cosine similarity (the inner product of unit vectors)
    graph: Any = faiss.IndexHNSWFlat(
        stage1_codes.shape[1], HNSW_LINKS, faiss.METRIC_INNER_PRODUCT
    )
    graph.hnsw.efConstruction = HNSW_BUILD_CANDIDATES
    graph.add(x=np.ascontiguousarray(a=stage1_codes, dtype=np.float32))
    graph.hnsw.efSearch = HNSW_SEARCH_CANDIDATES
    return graph


def find_tile_codes(
    stored: np.ndarray, codebook: Codebook, stage1_graph: Any
) -> np.ndarray:
    """Find the stage-1 code and the stage-2 code of every pixel of one export tile.

    Args:
        stored: Stored values of the tile (int8 array, 64 × rows × columns).
        codebook: The winning codebook (Codebook).
        stage1_graph: HNSW graph over the stage-1 codes from build_stage1_graph.

    Returns:
        The tile's code grid (uint16 array, 2 × rows × columns).
    """
    # Find the codes of the pixels inside the area, in row-major order
    stage1_ids, stage2_ids = find_pixel_codes(
        vectors=decode_tile(stored=stored), codebook=codebook, stage1_graph=stage1_graph
    )
    # Place them on the tile's raster, which keeps the no-data value outside the area
    inside: np.ndarray = get_inside_mask(stored=stored)
    codes: np.ndarray = np.full(
        shape=(2, *inside.shape), fill_value=CODES_NODATA, dtype=np.uint16
    )
    codes[0][inside] = stage1_ids
    codes[1][inside] = stage2_ids
    return codes


# FIDELITY
def get_pixel_errors(
    vectors: np.ndarray,
    stage1_ids: np.ndarray,
    stage2_ids: np.ndarray,
    codebook: Codebook,
) -> np.ndarray:
    """Measure the approximation error of each pixel.

    The length of the approximation doesn't change the error.

    Args:
        vectors: Unit vectors of the pixels (float32 array, pixels × 64).
        stage1_ids: Stage-1 code of each pixel (integer array, pixels).
        stage2_ids: Stage-2 code of each pixel (integer array, pixels).
        codebook: The codebook that the codes belong to (Codebook).

    Returns:
        Approximation error of each pixel (float32 array, pixels).
    """
    # Add each pixel's stage-2 code to its stage-1 mean
    approximations: np.ndarray = (
        codebook.stage1_means[stage1_ids] + codebook.stage2_codes[stage2_ids]
    )
    # Calculate the cosine similarity of each unit vector and its approximation scaled
    # to unit length
    similarities: np.ndarray = np.sum(
        a=vectors * approximations, axis=1
    ) / np.linalg.norm(x=approximations, axis=1)
    return 1 - similarities


def get_best_f1_threshold(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> float:
    """Find the best-F1 threshold of a search for one query's class.

    The similarities are counted in equal bins between -1 and 1 like in the class
    scoring. The threshold is the lower edge of the bin with the highest F1. Retrieving
    the pixels at or above the threshold therefore gives that F1. Of several bins with
    the same F1, the highest bin wins.

    Args:
        similarities: Similarity of every evaluation pixel to the query (float32 array,
            evaluation pixels).
        is_positive: Whether each evaluation pixel lies inside a polygon of the query's
            class (bool array, evaluation pixels).
        score_bins: Number of bins between -1 and 1.

    Returns:
        The best-F1 threshold (a bin edge between -1 and 1).
    """
    # Clip the similarities to -1…1, since rounding can put the similarity of identical
    # vectors just above 1
    clipped: np.ndarray = np.clip(a=similarities, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, edges = np.histogram(
        a=clipped[is_positive], bins=score_bins, range=(-1, 1)
    )
    all_pixels, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels retrieved at each
    # threshold
    true_positives: np.ndarray = np.cumsum(a=positives[::-1])
    retrieved: np.ndarray = np.cumsum(a=all_pixels[::-1])
    # Calculate F1 at each threshold (2 TP divided by retrieved plus positive pixels)
    f1: np.ndarray = 2 * true_positives / (retrieved + is_positive.sum())
    # Take the lower edge of the first bin from the top with the highest F1
    return float(edges[score_bins - 1 - int(np.argmax(a=f1))])


def get_overlap_shares(
    raw_retrieved: np.ndarray, model_retrieved: np.ndarray
) -> dict[str, float]:
    """Split the pixels that either search retrieves into the overlap shares.

    Args:
        raw_retrieved: Whether the raw search retrieves each evaluation pixel (bool
            array).
        model_retrieved: Whether the search over the codebook retrieves each evaluation
            pixel (bool array).

    Returns:
        The three overlap shares as a dict with the keys same_share, raw_only_share and
        model_only_share.
    """
    # Count the pixels retrieved by at least one of the searches
    either: int = int((raw_retrieved | model_retrieved).sum())
    return {
        "same_share": float((raw_retrieved & model_retrieved).sum() / either),
        "raw_only_share": float((raw_retrieved & ~model_retrieved).sum() / either),
        "model_only_share": float((model_retrieved & ~raw_retrieved).sum() / either),
    }


def score_query_overlaps(
    class_queries: pd.DataFrame,
    codebook: Codebook,
    evaluation_vectors: np.ndarray,
    approximated_evaluation: np.ndarray,
    is_class: dict[str, np.ndarray],
    score_bins: int,
) -> pd.DataFrame:
    """Compare the evaluation pixels that each class query retrieves with both searches.

    The raw search compares the query with the evaluation pixels. The search over the
    codebook compares the query's approximation with the approximations of the
    evaluation pixels. Each search retrieves the pixels at or above its own best-F1
    threshold.

    Args:
        class_queries: The benchmark's class queries (table with one row per query and
            at least the columns pixel_id (int64), class_name (str) and A00 to A63
            (int8)).
        codebook: The winning codebook (Codebook).
        evaluation_vectors: Unit vectors of the evaluation pixels (float32 array,
            evaluation pixels × 64).
        approximated_evaluation: The codebook's approximations of the evaluation pixels
            (float32 array, evaluation pixels × 64).
        is_class: Whether each evaluation pixel lies inside a polygon of each class
            (dict from class name to bool array).
        score_bins: Number of bins between -1 and 1.

    Returns:
        Both best-F1 thresholds and the overlap shares of every query (table with one
        row per query and the columns pixel_id (int64), class_name (str), raw_threshold,
        model_threshold, same_share, raw_only_share and model_only_share (float64)).
    """
    # Decode the queries and approximate them with the winning codebook
    query_vectors: np.ndarray = decode_vectors(
        stored=class_queries[EMBEDDING_BANDS].to_numpy()
    )
    query_approximations: np.ndarray = approximate_pixels(
        vectors=query_vectors, codebook=codebook
    )
    rows: list[dict[str, float]] = []
    for query_vector, query_approximation, class_name in zip(
        query_vectors, query_approximations, class_queries["class_name"], strict=True
    ):
        # Cosine similarity of every evaluation pixel to the query with both searches
        raw_similarities: np.ndarray = evaluation_vectors @ query_vector
        model_similarities: np.ndarray = approximated_evaluation @ query_approximation
        # Cut each search at its own best-F1 threshold
        raw_threshold: float = get_best_f1_threshold(
            similarities=raw_similarities,
            is_positive=is_class[class_name],
            score_bins=score_bins,
        )
        model_threshold: float = get_best_f1_threshold(
            similarities=model_similarities,
            is_positive=is_class[class_name],
            score_bins=score_bins,
        )
        rows.append(
            {
                "raw_threshold": raw_threshold,
                "model_threshold": model_threshold,
                **get_overlap_shares(
                    raw_retrieved=np.clip(a=raw_similarities, a_min=-1, a_max=1)
                    >= raw_threshold,
                    model_retrieved=np.clip(a=model_similarities, a_min=-1, a_max=1)
                    >= model_threshold,
                ),
            }
        )
    # Keep each query's pixel and class next to its scores
    return class_queries[["pixel_id", "class_name"]].join(
        other=pd.DataFrame(data=rows, index=class_queries.index)
    )


# CODE TABLES
def build_code_tables(
    codebook: Codebook, codes: np.ndarray
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Build the table of the stage-1 codes and the table of the stage-2 codes.

    A row's position is its code's ID. A code's pixel count is the number of pixels
    inside the area that have this code.

    Args:
        codebook: The winning codebook (Codebook).
        codes: The area's code grid (uint16 array, 2 × rows × columns).

    Returns:
        stage1_table: Table with one row per stage-1 code and the columns pixel_count
            (int64), homogeneity (float32) and A00 to A63 (float32 values of the code's
            mean). The homogeneity is the length of the code's mean. It is 1 when all
            training pixels of the code are alike and lower when they differ.
        stage2_table: Table with one row per stage-2 code and the columns pixel_count
            (int64) and A00 to A63 (float32 values of the code).
    """
    # Count the pixels of each code in the area's code raster
    inside: np.ndarray = codes[0] != CODES_NODATA
    stage1_counts: np.ndarray = np.bincount(
        codes[0][inside], minlength=len(codebook.stage1_means)
    )
    stage2_counts: np.ndarray = np.bincount(
        codes[1][inside], minlength=len(codebook.stage2_codes)
    )
    # The length of a stage-1 mean is 1 when all its training pixels are alike and
    # lower when they differ (its homogeneity)
    homogeneity: np.ndarray = np.linalg.norm(x=codebook.stage1_means, axis=1)
    # One column per band (A00 to A63) for the stage-1 means and the stage-2 offsets
    stage1_table: pd.DataFrame = pd.DataFrame(
        data={
            "pixel_count": stage1_counts,
            "homogeneity": homogeneity,
            **{
                band: codebook.stage1_means[:, i]
                for i, band in enumerate(iterable=EMBEDDING_BANDS)
            },
        }
    )
    stage2_table: pd.DataFrame = pd.DataFrame(
        data={
            "pixel_count": stage2_counts,
            **{
                band: codebook.stage2_codes[:, i]
                for i, band in enumerate(iterable=EMBEDDING_BANDS)
            },
        }
    )
    return stage1_table, stage2_table


# AREA STATISTICS
def get_area_statistics(
    codes: np.ndarray, codebook: Codebook
) -> tuple[np.ndarray, np.ndarray]:
    """Get the mean and covariance of the approximations of all the area's pixels.

    Args:
        codes: The area's code grid (uint16 array, 2 × rows × columns).
        codebook: The winning codebook (Codebook).

    Returns:
        area_mean: Mean of the pixels' approximations (float64 array, 64).
        covariance: Covariance of the pixels' approximations (float64 array, 64 × 64).
    """
    # Number each code pair as stage-1 code × K2 + stage-2 code and count its pixels
    # inside the area (K1 × K2 counts)
    inside: np.ndarray = codes[0] != CODES_NODATA
    stage2_count: int = len(codebook.stage2_codes)
    pixels_per_pair: np.ndarray = np.bincount(
        codes[0][inside].astype(np.int64) * stage2_count + codes[1][inside],
        minlength=len(codebook.stage1_means) * stage2_count,
    )
    # Keep the pairs that at least one pixel uses
    pair_numbers: np.ndarray = np.flatnonzero(pixels_per_pair)
    # Add up the approximations and their outer products, weighted by each pair's
    # pixels, for AREA_STATISTICS_CHUNK_PAIRS pairs at a time
    approximation_sum: np.ndarray = np.zeros(shape=len(EMBEDDING_BANDS))
    outer_product_sum: np.ndarray = np.zeros(
        shape=(len(EMBEDDING_BANDS), len(EMBEDDING_BANDS))
    )
    for start in range(0, len(pair_numbers), AREA_STATISTICS_CHUNK_PAIRS):
        chunk: np.ndarray = pair_numbers[start : start + AREA_STATISTICS_CHUNK_PAIRS]
        # Split each pair number back into its stage-1 code and stage-2 code
        stage1_ids, stage2_ids = np.divmod(chunk, stage2_count)
        # Add each pair's stage-2 code to its stage-1 mean and scale the sum to unit
        # length (float64, pairs × 64)
        approximations: np.ndarray = codebook.stage1_means[stage1_ids].astype(
            np.float64
        ) + codebook.stage2_codes[stage2_ids].astype(np.float64)
        approximations /= np.linalg.norm(x=approximations, axis=1, keepdims=True)
        weights: np.ndarray = pixels_per_pair[chunk].astype(np.float64)
        approximation_sum += weights @ approximations
        outer_product_sum += (approximations * weights[:, None]).T @ approximations
    # Calculate the mean (64) and the covariance (64 × 64) from the sums over all pixels
    pixel_count: int = int(pixels_per_pair.sum())
    area_mean: np.ndarray = approximation_sum / pixel_count
    covariance: np.ndarray = outer_product_sum / pixel_count - np.outer(
        a=area_mean, b=area_mean
    )
    return area_mean, covariance


# CODE RASTER
def write_codes(codes: np.ndarray, transform: Any, crs: Any, path: Path) -> None:
    """Write the area's code grid as a GeoTIFF.

    Args:
        codes: The area's code grid (uint16 array, 2 × rows × columns).
        transform: Transform from pixel column and row to UTM metres (rasterio Affine).
        crs: The area's UTM zone as an EPSG code (str).
        path: GeoTIFF to write with the band names CODES_BANDS and the no-data value
            CODES_NODATA.
    """
    with rasterio.open(
        fp=path,
        mode="w",
        driver="GTiff",
        width=codes.shape[2],
        height=codes.shape[1],
        count=codes.shape[0],
        dtype="uint16",
        crs=crs,
        transform=transform,
        nodata=CODES_NODATA,
        **CODES_GEOTIFF_OPTIONS,
    ) as destination:
        destination.write(codes)
        destination.descriptions = CODES_BANDS


def main() -> None:
    """Choose the winner of the area named on the command line and assign its pixels.

    The stage checks how often the HNSW graph finds the same stage-1 code as exact
    search on the evaluation pixels. It measures the winner's approximation errors and
    overlap shares. It then gives every pixel of the area its codes, tile by tile. It
    writes five kinds of files to the area's codebook folder. These are the metrics
    (JSON), the overlap shares of every query (Parquet), the code raster (GeoTIFF), the
    two code tables (Parquet) and the area statistics (NumPy archive with the arrays
    area_mean and covariance).
    """
    # Read the area config from the command line
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Choose one area's winning codebook and assign its pixels."
        )
    )
    area_id: str = config.id
    out_dir: Path = CODEBOOK_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)

    # Choose the winner among the training runs and load its codebook
    runs: pd.DataFrame = pd.read_csv(
        filepath_or_buffer=TRAINING_DIR / area_id / RUNS_FILE
    )
    winner: pd.Series = get_best_model(runs=runs)
    with np.load(
        file=TRAINING_DIR / area_id / RUN_CODEBOOKS_DIR / f"{winner['run']}.npz"
    ) as stored_codebook:
        codebook: Codebook = Codebook(
            stage1_codes=stored_codebook["stage1_codes"],
            stage1_means=stored_codebook["stage1_means"],
            stage2_codes=stored_codebook["stage2_codes"],
        )
    stage1_graph: Any = build_stage1_graph(stage1_codes=codebook.stage1_codes)

    params: Params = load_params(overrides=config.overrides)

    # Check the graph against exact search on the evaluation pixels (the share of the
    # pixels that get the same stage-1 code)
    evaluation: pd.DataFrame = pd.read_parquet(
        path=SAMPLES_DIR / area_id / EVALUATION_PIXELS_FILE,
        columns=["pixel_id", "rarity", *EMBEDDING_BANDS],
    )
    evaluation_vectors: np.ndarray = decode_vectors(
        stored=evaluation[EMBEDDING_BANDS].to_numpy()
    )
    graph_ids, _ = find_pixel_codes(
        vectors=evaluation_vectors, codebook=codebook, stage1_graph=stage1_graph
    )
    exact_ids, exact_stage2_ids = find_pixel_codes(
        vectors=evaluation_vectors, codebook=codebook
    )
    stage1_agreement: float = float(np.mean(graph_ids == exact_ids))
    print(
        f"Winner {winner['run']} with relative approximation error "
        f"{winner['relative_approximation_error']:.3f}, graph agrees with exact search on {stage1_agreement:.2%} of the evaluation pixels",
        flush=True,
    )

    # Measure the winner's approximation error on every evaluation pixel, with the exact
    # codes the training scored it with
    evaluation_errors: np.ndarray = get_pixel_errors(
        vectors=evaluation_vectors,
        stage1_ids=exact_ids,
        stage2_ids=exact_stage2_ids,
        codebook=codebook,
    )
    # Average the scan codebook's error per rarity band (a pixel's rarity is its error
    # to the nearest scan code), the yardstick of the relative approximation error
    scan_errors: pd.Series = (
        evaluation["rarity"]
        .groupby(
            by=get_rarity_bands(
                rarity=evaluation["rarity"].to_numpy(),
                band_percentiles=params.evaluation.band_percentiles,
            )
        )
        .mean()
    )
    # Mark for each class the evaluation pixels inside its polygons
    class_labels: pd.DataFrame = pd.read_parquet(
        path=BENCHMARK_DIR / area_id / CLASS_LABELS_FILE
    )
    is_class: dict[str, np.ndarray] = {
        str(class_name): np.isin(
            element=evaluation["pixel_id"].to_numpy(),
            test_elements=labelled["pixel_id"].to_numpy(),
        )
        for class_name, labelled in class_labels.groupby(by="class_name")
    }
    # Compare the evaluation pixels each class query retrieves with the winner and with
    # the raw embeddings (about 5 minutes on Upper Bavaria)
    approximations: np.ndarray = (
        codebook.stage1_means[exact_ids] + codebook.stage2_codes[exact_stage2_ids]
    )
    query_overlaps: pd.DataFrame = score_query_overlaps(
        class_queries=pd.read_parquet(
            path=BENCHMARK_DIR / area_id / CLASS_QUERIES_FILE
        ),
        codebook=codebook,
        evaluation_vectors=evaluation_vectors,
        approximated_evaluation=approximations
        / np.linalg.norm(x=approximations, axis=1, keepdims=True),
        is_class=is_class,
        score_bins=params.evaluation.score_bins,
    )
    query_overlaps.to_parquet(path=out_dir / QUERY_OVERLAPS_FILE, index=False)
    class_overlaps: pd.DataFrame = query_overlaps.groupby(by="class_name")[
        ["same_share", "raw_only_share", "model_only_share"]
    ].mean()

    # Get the area's UTM zone and the extent of its tiles as the export defined them
    boundary: Polygon | MultiPolygon = load_boundary(path=config.boundary)
    crs: str = define_utm_epsg(boundary=boundary)
    west, south, east, north = define_tile_extent(
        boundary=boundary, crs=crs, tile_size_m=params.export.tile_size_m
    )
    # Create the area's code raster over that extent, with no-data where no tile has
    # pixels
    transform: Any = from_origin(
        west=west,
        north=north,
        xsize=EMBEDDING_PIXEL_SIZE_M,
        ysize=EMBEDDING_PIXEL_SIZE_M,
    )
    width: int = (east - west) // EMBEDDING_PIXEL_SIZE_M
    height: int = (north - south) // EMBEDDING_PIXEL_SIZE_M
    codes: np.ndarray = np.full(
        shape=(2, height, width), fill_value=CODES_NODATA, dtype=np.uint16
    )
    # Give each tile's pixels their codes and place them by the offset of the tile's
    # north-west corner (in pixels)
    error_sum: float = 0.0
    for tile_dir in list_tile_dirs(area_id=area_id):
        start: float = time.perf_counter()
        stored, tile_transform = read_tile(tile_dir=tile_dir)
        tile_codes: np.ndarray = find_tile_codes(
            stored=stored, codebook=codebook, stage1_graph=stage1_graph
        )
        row: int = round((transform.f - tile_transform.f) / EMBEDDING_PIXEL_SIZE_M)
        col: int = round((tile_transform.c - transform.c) / EMBEDDING_PIXEL_SIZE_M)
        codes[:, row : row + stored.shape[1], col : col + stored.shape[2]] = tile_codes
        # Add up the approximation errors of the tile's pixels with their served codes
        # (decoding the tile a second time costs about a second per tile)
        inside: np.ndarray = get_inside_mask(stored=stored)
        error_sum += float(
            get_pixel_errors(
                vectors=decode_tile(stored=stored),
                stage1_ids=tile_codes[0][inside],
                stage2_ids=tile_codes[1][inside],
                codebook=codebook,
            ).sum()
        )
        print(f"{tile_dir.name} in {time.perf_counter() - start:.1f} s", flush=True)

    # Write the winner's settings and scores as the area's metrics, without the training
    # times, which change with every run and stay in the runs table. Next to them the
    # winner's fidelity, the scan codebook's error per band and the graph's agreement
    metrics: pd.Series = pd.concat(
        objs=[
            winner.drop(labels=["training_seconds", "scoring_seconds"]),
            pd.Series(
                data={
                    "stage1_agreement": stage1_agreement,
                    # Average error on the evaluation pixels and on all pixels of the
                    # area
                    "approximation_error": float(evaluation_errors.mean()),
                    "approximation_error_all_pixels": error_sum
                    / int(np.sum(a=codes[0] != CODES_NODATA)),
                    "retrieval_overlap": float(class_overlaps["same_share"].mean()),
                    **{
                        f"scan_error_{band}": float(error)
                        for band, error in scan_errors.items()
                    },
                    **{
                        f"class_approximation_error_{class_name}": float(
                            evaluation_errors[is_positive].mean()
                        )
                        for class_name, is_positive in is_class.items()
                    },
                    # Per class the mean shares of the pixels either search retrieves
                    # that both retrieve, raw search only and the winner only
                    **{
                        f"retrieval_{name}_{class_name}": float(
                            class_overlaps.loc[class_name, column]
                        )
                        for class_name in class_overlaps.index
                        for name, column in [
                            ("overlap", "same_share"),
                            ("raw_only", "raw_only_share"),
                            ("model_only", "model_only_share"),
                        ]
                    },
                }
            ),
        ]
    )
    metrics.to_json(path_or_buf=out_dir / METRICS_FILE, indent=2)
    print(
        f"Average approximation error {metrics['approximation_error']:.4f} on the "
        f"evaluation pixels, {metrics['approximation_error_all_pixels']:.4f} on all pixels",
        flush=True,
    )

    path: Path = out_dir / CODES_FILE
    write_codes(codes=codes, transform=transform, crs=crs, path=path)
    print(f"Wrote {width} × {height} pixels to {path}", flush=True)

    # Write the codebook as two tables, without pandas' index because the row number is
    # the ID
    stage1_table, stage2_table = build_code_tables(codebook=codebook, codes=codes)
    stage1_table.to_parquet(path=out_dir / STAGE1_CODES_FILE, index=False)
    stage2_table.to_parquet(path=out_dir / STAGE2_CODES_FILE, index=False)
    print(
        f"Wrote {len(stage1_table)} stage-1 and {len(stage2_table)} stage-2 codes "
        f"to {out_dir}",
        flush=True,
    )

    # Write the mean and covariance of the approximations of all the area's pixels
    area_mean, covariance = get_area_statistics(codes=codes, codebook=codebook)
    np.savez(
        file=out_dir / AREA_STATISTICS_FILE, area_mean=area_mean, covariance=covariance
    )
    print(
        f"Wrote the area statistics, with a mean variance per band of "
        f"{np.trace(a=covariance) / len(covariance):.2e}",
        flush=True,
    )


if __name__ == "__main__":
    main()

"""Assignment of every pixel to its pair of codes in the winning codebook.

The assignment stage chooses the winner among the training runs and writes its settings
and scores as the area's metrics. It then gives every pixel the pair of codes whose
approximation is most similar to it, trying the stage-1 codes an HNSW graph finds most
similar, each with its exact stage-2 code.

Next to the training scores, the metrics describe how faithful the winner is. They hold
its approximation error on the evaluation pixels, on every pixel of the area and on each
class, the scan codebook's error per rarity band (the yardstick of the relative error),
and how far the pixels retrieved with the winner overlap those retrieved with the raw
embeddings for the class queries.

Run from the project root with uv run python -m earth_similarity_explorer.pipeline.stages.assignment <area id>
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
    """Return the training run with the lowest relative approximation error, the first listed if several tie."""
    # argmin gives the position of the first lowest error
    return runs.iloc[int(runs["relative_approximation_error"].to_numpy().argmin())]


# PIXEL CODES
def build_stage1_graph(stage1_codes: np.ndarray) -> Any:
    """Return an HNSW graph over the stage-1 codes."""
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
    """Return the two codes of every pixel in a tile (2 × rows × columns), with no-data outside the area."""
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
    """Return how far each pixel's approximation lies from the pixel (1 minus their cosine similarity, 0 = identical)."""
    # Add each pixel's stage-2 code to its stage-1 mean
    approximations: np.ndarray = (
        codebook.stage1_means[stage1_ids] + codebook.stage2_codes[stage2_ids]
    )
    # Calculate the cosine similarity of each unit vector and its approximation scaled to unit length
    similarities: np.ndarray = np.sum(
        a=vectors * approximations, axis=1
    ) / np.linalg.norm(x=approximations, axis=1)
    return 1 - similarities


def get_best_f1_threshold(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> float:
    """Return the similarity at or above which a search's retrieved pixels match the class best (its best-F1 threshold).

    The pixels are binned like in the class scoring, so retrieving the pixels at or above
    the threshold gives the same best F1.
    """
    # Clip the similarities to -1…1, since rounding can put the similarity of identical vectors just above 1
    clipped: np.ndarray = np.clip(a=similarities, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, edges = np.histogram(
        a=clipped[is_positive], bins=score_bins, range=(-1, 1)
    )
    all_pixels, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels retrieved at each threshold
    true_positives: np.ndarray = np.cumsum(a=positives[::-1])
    retrieved: np.ndarray = np.cumsum(a=all_pixels[::-1])
    # Calculate F1 at each threshold (2 TP divided by retrieved plus positive pixels)
    f1: np.ndarray = 2 * true_positives / (retrieved + is_positive.sum())
    # Take the lower edge of the first bin from the top with the highest F1
    return float(edges[score_bins - 1 - int(np.argmax(a=f1))])


def get_overlap_shares(
    raw_retrieved: np.ndarray, model_retrieved: np.ndarray
) -> dict[str, float]:
    """Return how the pixels retrieved raw and model search split into:
    a) those retrieved by both,
    b) those retrieved by raw search only and
    c) those retrieved by the model only.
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
    """Return for each class query both searches' best-F1 thresholds and how far the evaluation pixels they retrieve overlap.

    Raw search compares the query with the evaluation pixels, the model compares the
    query's approximation with theirs, as in the class scoring. Gives one row per query.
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
    """Return the table of the stage-1 codes and the table of the stage-2 codes, one row per code.

    The stage-1 table holds each code's pixel count, homogeneity and mean, the stage-2
    table each code's pixel count and offset. A row's number is its code's ID.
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


# CODE RASTER
def write_codes(codes: np.ndarray, transform: Any, crs: Any, path: Path) -> None:
    """Write the code raster as a uint16 GeoTIFF with the band names as descriptions."""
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
    """Choose the winning codebook of the area named on the command line and give every pixel its codes."""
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
    # Average the scan codebook's error per rarity band (a pixel's rarity is its error to
    # the nearest scan code), the yardstick of the relative approximation error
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
    # the raw embeddings (on Upper Bavaria about 5 minutes for 3,000 queries)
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
    # Create the area's code raster over that extent, with no-data where no tile has pixels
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
                    # Average error on the evaluation pixels and on all pixels of the area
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

    # Write the codebook as two tables, without pandas' index because the row number is the ID
    stage1_table, stage2_table = build_code_tables(codebook=codebook, codes=codes)
    stage1_table.to_parquet(path=out_dir / STAGE1_CODES_FILE, index=False)
    stage2_table.to_parquet(path=out_dir / STAGE2_CODES_FILE, index=False)
    print(
        f"Wrote {len(stage1_table)} stage-1 and {len(stage2_table)} stage-2 codes "
        f"to {out_dir}",
        flush=True,
    )


if __name__ == "__main__":
    main()

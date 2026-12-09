"""The evaluation stage that scores the winner of the sweep.

The stage chooses the winner again from the runs table. It takes the winner's settings
and its errors in the rarity bands as the sweep measured them. It adds the scan
codebook's error in each band, the explained variance of the code raster's
approximations and the HNSW agreement. The release stage reads the winner's split from
these metrics.

The stage then scores the label classes. Each class's mean approximation gives two
queries, its signature and its cosine query. Both rank the evaluation pixels in a raw
search and in a codebook search, whose best F1, class retrieval ratio and overlap shares
the stage compares. Both searches are also scored with the signature at every alpha
of a small grid.

Terms:
    HNSW agreement: The share of the evaluation pixels whose stage-1 code in the code
        raster is the one that exact search over the stage-1 codes finds.
    cosine query: A class's mean approximation scaled to unit length. A pixel's score
        is the cosine similarity of the pixel and the class's mean.
    similarity: How a class's query is built, either signature or cosine.

Terms of the codebook are defined in pipeline.codebook, those of the scoring in
pipeline.scoring, those of the pixels in pipeline.embeddings, those of the sampling
in pipeline.stages.sampling, those of the sweep in pipeline.stages.training, those of
the code raster and the signature in shared and those of the classes in
pipeline.stages.labels.

Run from the project root with
    uv run python -m earth_similarity_explorer.pipeline.stages.evaluation <area id>
"""

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from rasterio.windows import Window

from earth_similarity_explorer.pipeline.codebook import (
    Codebook,
    find_pixel_codes,
    get_pixel_errors,
    load_codebook,
)
from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import (
    decode_vectors,
    get_inside_mask,
    get_pixel_offsets,
    get_tile_window,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.params import Params, load_params
from earth_similarity_explorer.pipeline.scoring import (
    get_best_model,
    get_class_quality,
    get_class_retrieval_interval,
    get_explained_variance,
    get_overlap_shares,
    get_rarity_bands,
)
from earth_similarity_explorer.settings import (
    AREA_STATISTICS_FILE,
    CLASS_SCORES_FILE,
    CLASSES_FILE,
    CODEBOOK_DIR,
    CODES_FILE,
    EMBEDDING_BANDS,
    EVALUATION_CLASSES_FILE,
    EVALUATION_DIR,
    EVALUATION_PIXELS_FILE,
    EVALUATION_SEED,
    LABELS_DIR,
    METRICS_FILE,
    RUN_CODEBOOKS_DIR,
    RUNS_FILE,
    SAMPLES_DIR,
    TRAINING_DIR,
)
from earth_similarity_explorer.shared import get_signature, get_signature_matrix


# CODE RASTER
def read_pixel_codes(
    pixel_ids: np.ndarray, tile_dirs: list[Path], offsets: np.ndarray, codes_path: Path
) -> tuple[np.ndarray, np.ndarray]:
    """Read the codes that the code raster gives the pixels with the given IDs.

    Each export tile is read once and only if it holds one of the pixels.

    Args:
        pixel_ids: IDs of the pixels in any order (int64 array, pixels).
        tile_dirs: Folders of the area's export tiles in the order of list_tile_dirs.
        offsets: First pixel ID of each tile and the area's pixel count from
            get_pixel_offsets (int64 array, tiles + 1).
        codes_path: The area's code raster (GeoTIFF).

    Returns:
        stage1_ids: Stage-1 code of each pixel in the order of pixel_ids (int64 array,
            pixels).
        stage2_ids: Stage-2 code of each pixel in the same order (int64 array, pixels).
    """
    codes: np.ndarray = np.empty(shape=(2, len(pixel_ids)), dtype=np.int64)
    # Sort the IDs, so the pixels of each tile form one run
    order: np.ndarray = np.argsort(a=pixel_ids)
    sorted_ids: np.ndarray = pixel_ids[order]
    with rasterio.open(fp=codes_path) as source:
        for tile, tile_dir in enumerate(tile_dirs):
            # Find the run of this tile's pixels and skip tiles without any
            start, stop = np.searchsorted(
                a=sorted_ids, v=[offsets[tile], offsets[tile + 1]]
            )
            if start == stop:
                continue
            # Read the first band alone, which is enough to find the pixels inside
            stored, tile_transform = read_tile(tile_dir=tile_dir, indexes=[1])
            # Read the tile's part of the code raster
            window: Window = get_tile_window(
                area_transform=source.transform,
                tile_transform=tile_transform,
                tile_shape=stored.shape[1:],
            )
            # Keep the codes of the pixels inside the area, in pixel ID order (2 ×
            # the tile's pixels)
            tile_codes: np.ndarray = source.read(window=window)[
                :, get_inside_mask(stored=stored)
            ]
            # Subtract the tile's first ID to index its inside pixels
            local: np.ndarray = sorted_ids[start:stop] - offsets[tile]
            codes[:, order[start:stop]] = tile_codes[:, local]
    return codes[0], codes[1]


# CLASS SEARCHES
def get_class_search_scores(
    queries: np.ndarray,
    vectors: np.ndarray,
    approximations: np.ndarray,
    class_masks: np.ndarray,
) -> pd.DataFrame:
    """Score how well the raw and the codebook search find each class from its query.

    Each search retrieves the pixels at or above the threshold of its own best F1.

    Args:
        queries: Query of each class (float64 array, classes × 64).
        vectors: Unit vectors of the evaluation pixels (float32 array, pixels × 64).
        approximations: Approximation of each evaluation pixel (float32 array, pixels ×
            64).
        class_masks: Whether each evaluation pixel belongs to each class (bool array,
            classes × pixels).

    Returns:
        Table with one row per class and the columns raw_best_f1, codebook_best_f1,
        class_retrieval_ratio, same_share, raw_only_share and codebook_only_share
        (float64).
    """
    class_rows: list[dict[str, float]] = []
    for query, is_class in zip(queries, class_masks, strict=True):
        # Score the evaluation pixels by the query, the raw search by their unit vectors
        # and the codebook search by their approximations
        raw_scores: np.ndarray = vectors @ query
        codebook_scores: np.ndarray = approximations @ query
        # Find each search's best F1 and the threshold where it is reached
        raw_best_f1, _, _, raw_threshold = get_class_quality(
            scores=raw_scores, is_class=is_class
        )
        codebook_best_f1, _, _, codebook_threshold = get_class_quality(
            scores=codebook_scores, is_class=is_class
        )
        class_rows.append(
            {
                "raw_best_f1": raw_best_f1,
                "codebook_best_f1": codebook_best_f1,
                # Divide the codebook search's best F1 by the raw search's, capped at 1
                "class_retrieval_ratio": min(codebook_best_f1 / raw_best_f1, 1),
                # Compare the pixels that both searches retrieve at their thresholds
                **get_overlap_shares(
                    raw_retrieved=raw_scores >= raw_threshold,
                    codebook_retrieved=codebook_scores >= codebook_threshold,
                ),
            }
        )
    return pd.DataFrame(data=class_rows)


def get_label_set_metrics(
    class_search_scores: pd.DataFrame,
    resamples: int,
    confidence: float,
    rng: np.random.Generator,
) -> dict[str, float]:
    """Summarize how well both searches find the classes of one label set.

    Args:
        class_search_scores: Scores of the classes of one label set with one
            similarity from get_class_search_scores (table with one row per class).
        resamples: Number of resamples for the confidence interval of C.
        confidence: Share of the resampled scores inside the interval (0 to 1).
        rng: Random generator that draws the resamples (numpy Generator).

    Returns:
        The label set's metrics as a dict with the keys median_raw_best_f1,
        median_codebook_best_f1, class_retrieval_score, class_retrieval_low and
        class_retrieval_high.
    """
    ratios: np.ndarray = class_search_scores["class_retrieval_ratio"].to_numpy()
    low, high = get_class_retrieval_interval(
        class_retrieval_ratios=ratios,
        resamples=resamples,
        confidence=confidence,
        rng=rng,
    )
    return {
        "median_raw_best_f1": float(class_search_scores["raw_best_f1"].median()),
        "median_codebook_best_f1": float(
            class_search_scores["codebook_best_f1"].median()
        ),
        "class_retrieval_score": float(ratios.mean()),
        "class_retrieval_low": low,
        "class_retrieval_high": high,
    }


# EVALUATION STAGE
def main() -> None:
    """Score the winner of the area named on the command line.

    The stage writes the winner's settings and scores to the area's evaluation folder as
    JSON (a DVC metrics file). The key labels holds the metrics of each label set. The
    stage also writes the class scores table (Parquet) with one row per class and
    similarity. Its columns are class_id (int64), label_set, name and similarity (str),
    approximation_error (float64) and the columns of get_class_search_scores.
    """
    # Read the area config from the command line, and the area's parameters
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(description="Score one area's winning codebook.")
    )
    area_id: str = config.id
    params: Params = load_params(overrides=config.overrides)
    out_dir: Path = EVALUATION_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)
    start: float = time.perf_counter()

    # Choose the winner among the training runs, as the assignment stage did, and load
    # its codebook
    winner: pd.Series = get_best_model(
        runs=pd.read_csv(filepath_or_buffer=TRAINING_DIR / area_id / RUNS_FILE)
    )
    codebook: Codebook = load_codebook(
        path=TRAINING_DIR / area_id / RUN_CODEBOOKS_DIR / f"{winner['run']}.npz"
    )

    # Read the evaluation pixels in pixel ID order, the order of the evaluation classes
    evaluation: pd.DataFrame = pd.read_parquet(
        path=SAMPLES_DIR / area_id / EVALUATION_PIXELS_FILE,
        columns=["pixel_id", "rarity", *EMBEDDING_BANDS],
    ).sort_values(by="pixel_id", ignore_index=True)
    vectors: np.ndarray = decode_vectors(stored=evaluation[EMBEDDING_BANDS].to_numpy())
    # Find each evaluation pixel's stage-1 code by exact search, and read the codes that
    # the HNSW graph gave it in the code raster
    exact_ids, _ = find_pixel_codes(vectors=vectors, codebook=codebook)
    tile_dirs: list[Path] = list_tile_dirs(area_id=area_id)
    served_stage1_ids, served_stage2_ids = read_pixel_codes(
        pixel_ids=evaluation["pixel_id"].to_numpy(),
        tile_dirs=tile_dirs,
        offsets=get_pixel_offsets(tile_dirs=tile_dirs),
        codes_path=CODEBOOK_DIR / area_id / CODES_FILE,
    )
    hnsw_agreement: float = float(np.mean(served_stage1_ids == exact_ids))
    # Average the scan codebook's error per rarity band (a pixel's rarity is its error
    # to the nearest scan code), the yardstick of the relative error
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

    # Read the classes and the evaluation pixels' class ID in each label set
    classes: pd.DataFrame = pd.read_parquet(
        path=LABELS_DIR / area_id / CLASSES_FILE,
        columns=["label_set", "name", *EMBEDDING_BANDS],
    )
    evaluation_classes: pd.DataFrame = pd.read_parquet(
        path=LABELS_DIR / area_id / EVALUATION_CLASSES_FILE
    )
    # Mark the evaluation pixels of each class in its label set (classes × pixels)
    class_masks: np.ndarray = np.stack(
        arrays=[
            evaluation_classes[label_set].to_numpy() == class_id
            for class_id, label_set in enumerate(iterable=classes["label_set"])
        ]
    )
    # Add each evaluation pixel's stage-2 code to its stage-1 mean and scale the sum to
    # unit length, as the app approximates the pixel (float32, pixels × 64)
    approximations: np.ndarray = (
        codebook.stage1_means[served_stage1_ids]
        + codebook.stage2_codes[served_stage2_ids]
    )
    approximations /= np.linalg.norm(x=approximations, axis=1, keepdims=True)
    # Calculate the share of the evaluation pixels' variance that the approximations
    # explain
    explained_variance: float = get_explained_variance(
        vectors=vectors, approximations=approximations
    )
    # Average the approximation error of each class's evaluation pixels
    pixel_errors: np.ndarray = get_pixel_errors(
        vectors=vectors,
        stage1_ids=served_stage1_ids,
        stage2_ids=served_stage2_ids,
        codebook=codebook,
    )
    class_info: pd.DataFrame = pd.DataFrame(
        data={
            "class_id": np.arange(len(classes)),
            "label_set": classes["label_set"],
            "name": classes["name"],
            "approximation_error": [
                float(pixel_errors[is_class].mean()) for is_class in class_masks
            ],
        }
    )

    # Build each class's queries from its mean approximation, the signature as the API
    # builds it and the cosine query (classes × 64)
    class_means: np.ndarray = classes[EMBEDDING_BANDS].to_numpy()
    with np.load(file=CODEBOOK_DIR / area_id / AREA_STATISTICS_FILE) as statistics:
        area_mean: np.ndarray = statistics["area_mean"]
        covariance: np.ndarray = statistics["covariance"]
    queries: dict[str, np.ndarray] = {
        "signature": get_signature(
            selection_mean=class_means,
            area_mean=area_mean,
            signature_matrix=get_signature_matrix(
                covariance=covariance, alpha=params.signature.alpha
            ),
        ),
        "cosine": class_means / np.linalg.norm(x=class_means, axis=1, keepdims=True),
    }
    # Score both searches for every class with each similarity's queries
    class_scores: pd.DataFrame = pd.concat(
        objs=[
            pd.concat(
                objs=[
                    class_info.assign(similarity=similarity),
                    get_class_search_scores(
                        queries=class_queries,
                        vectors=vectors,
                        approximations=approximations,
                        class_masks=class_masks,
                    ),
                ],
                axis=1,
            )
            for similarity, class_queries in queries.items()
        ],
        ignore_index=True,
    )
    # Score both searches for every class with the signature at each alpha of the grid
    alpha_grid_scores: dict[str, pd.DataFrame] = {
        f"{alpha:g}": get_class_search_scores(
            queries=get_signature(
                selection_mean=class_means,
                area_mean=area_mean,
                signature_matrix=get_signature_matrix(
                    covariance=covariance, alpha=alpha
                ),
            ),
            vectors=vectors,
            approximations=approximations,
            class_masks=class_masks,
        )
        for alpha in params.evaluation.signature_alphas
    }

    # Summarize each label set's classes per similarity
    rng: np.random.Generator = np.random.default_rng(seed=EVALUATION_SEED)
    label_metrics: dict[str, dict[str, object]] = {}
    for label_set, label_set_scores in class_scores.groupby(by="label_set", sort=False):
        label_set_metrics: dict[str, object] = {}
        for similarity, search_scores in label_set_scores.groupby(
            by="similarity", sort=False
        ):
            search_metrics: dict[str, float] = get_label_set_metrics(
                class_search_scores=search_scores,
                resamples=params.evaluation.bootstrap_resamples,
                confidence=params.evaluation.confidence,
                rng=rng,
            )
            label_set_metrics[str(similarity)] = search_metrics
            print(
                f"{label_set} {similarity}: median best F1 raw "
                f"{search_metrics['median_raw_best_f1']:.3f}, codebook "
                f"{search_metrics['median_codebook_best_f1']:.3f}, C "
                f"{search_metrics['class_retrieval_score']:.3f} "
                f"({search_metrics['class_retrieval_low']:.3f} to "
                f"{search_metrics['class_retrieval_high']:.3f})",
                flush=True,
            )
        # Summarize the label set's classes with the signature at each alpha of the grid
        is_in_label_set: np.ndarray = (classes["label_set"] == label_set).to_numpy()
        alpha_grid_metrics: dict[str, dict[str, float]] = {
            alpha: get_label_set_metrics(
                class_search_scores=grid_scores[is_in_label_set],
                resamples=params.evaluation.bootstrap_resamples,
                confidence=params.evaluation.confidence,
                rng=rng,
            )
            for alpha, grid_scores in alpha_grid_scores.items()
        }
        label_set_metrics["alpha_grid"] = alpha_grid_metrics
        print(
            f"{label_set} alpha grid: "
            + ", ".join(
                f"{alpha} F1 {grid_metrics['median_codebook_best_f1']:.3f} C "
                f"{grid_metrics['class_retrieval_score']:.3f}"
                for alpha, grid_metrics in alpha_grid_metrics.items()
            ),
            flush=True,
        )
        label_metrics[str(label_set)] = label_set_metrics

    # Write the winner's settings and scores as the area's metrics, without the
    # training times, which change with every run and stay in the runs table. pandas
    # turns the numpy values of the winner's row into JSON values
    metrics: dict[str, object] = json.loads(
        s=pd.concat(
            objs=[
                winner.drop(labels=["training_seconds", "scoring_seconds"]),
                pd.Series(
                    data={
                        "explained_variance": explained_variance,
                        "hnsw_agreement": hnsw_agreement,
                        **{
                            f"scan_error_{band}": float(error)
                            for band, error in scan_errors.items()
                        },
                    }
                ),
            ]
        ).to_json()
    )
    metrics["labels"] = label_metrics
    (out_dir / METRICS_FILE).write_text(
        data=json.dumps(obj=metrics, indent=2), encoding="utf-8"
    )
    # Write the class scores without pandas' index, which carries no meaning
    class_scores.to_parquet(path=out_dir / CLASS_SCORES_FILE, index=False)
    print(
        f"Winner {winner['run']} with relative approximation error "
        f"{winner['relative_approximation_error']:.3f}, explained variance "
        f"{explained_variance:.2%}, HNSW agreement "
        f"{hnsw_agreement:.2%}. Scored {len(classes)} classes in "
        f"{time.perf_counter() - start:.0f} s",
        flush=True,
    )


if __name__ == "__main__":
    main()

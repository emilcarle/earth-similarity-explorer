"""Training of two-stage codebooks that approximate every pixel by a stage-1 mean plus a stage-2 code.

Stage 1 groups the pixels into codes by their embeddings. Stage 2 groups what each
pixel's stage-1 mean leaves unexplained (the residual) into codes of its own. A pixel is
then approximated by the mean of its stage-1 code plus its stage-2 code, scaled to unit
length, and gets the pair of codes whose approximation is most similar to it. k-means and
the nearest-code search run on FAISS.

The training stage (main) trains one codebook per split of the pixel ID's bits and per
sample pool, the sweep, in parallel processes, and scores each by its approximation error
and by how well it finds the evaluation classes compared with the raw search. It writes
every run's codebook, settings and scores.

Run from the project root with uv run python -m earth_similarity_explorer.codebook <area id>
"""

import argparse
import time
from concurrent.futures import Future, ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import faiss
import numpy as np
import pandas as pd

from earth_similarity_explorer.config import load_area_from_command_line
from earth_similarity_explorer.fidelity import (
    get_approximation_errors,
    get_class_answers,
    get_class_ratios,
    get_class_retrieval_interval,
    get_class_retrieval_score,
    get_rarity_bands,
    get_relative_error,
)
from earth_similarity_explorer.params import Params, load_params
from earth_similarity_explorer.pixel_extraction import decode_vectors
from earth_similarity_explorer.settings import (
    BENCHMARK_DIR,
    CLASS_LABELS_FILE,
    CLASS_QUERIES_FILE,
    CLASS_SCORES_FILE,
    EMBEDDING_BANDS,
    EVALUATION_PIXELS_FILE,
    KMEANS_ERRORS_FILE,
    POOL_FILE_PREFIX,
    RUN_CODEBOOKS_DIR,
    RUNS_FILE,
    SAMPLES_DIR,
    STAGE1_CANDIDATES,
    TRAINING_DIR,
    TRAINING_SEED,
    Settings,
)


# K-MEANS AND NEAREST-CODE SEARCH
def train_codes(
    vectors: np.ndarray,
    code_count: int,
    tolerance: float,
    max_iterations: int,
    seed: int,
    metric: Literal["cosine", "euclidean"],
) -> tuple[np.ndarray, np.ndarray]:
    """Return the codes (code_count × dimensions, float32) of a seeded k-means on the vectors, and its error at every iteration.

    With the cosine metric, every code is scaled to unit length after each iteration
    (spherical k-means), so that codes and vectors can be compared by direction.
    The error is the mean distance of the vectors to their nearest code at the start of
    each iteration, as 1 minus the cosine similarity (cosine) or as the squared distance
    (euclidean). Training stops once an iteration lowers the error by less than the
    tolerance (a share of the error before it), or after max_iterations.
    """
    training_vectors: np.ndarray = np.ascontiguousarray(a=vectors, dtype=np.float32)
    # Set up k-means to run one iteration per training call
    kmeans: Any = faiss.Kmeans(
        d=vectors.shape[1],
        k=code_count,
        niter=1,
        seed=seed,
        spherical=metric == "cosine",
        # Train on every vector (FAISS would otherwise subsample to 256 per code)
        max_points_per_centroid=len(vectors),
        # Silence the warning about few points per code, which only the fixture triggers
        min_points_per_centroid=1,
    )
    errors: list[float] = []
    for _ in range(max_iterations):
        # Train one iteration from the current codes (none at first, so FAISS draws
        # random vectors as the first codes)
        kmeans.train(x=training_vectors, init_centroids=kmeans.centroids)
        # Mean nearness of the vectors to the codes before this update (FAISS sums it)
        nearness: float = float(kmeans.obj[0]) / len(vectors)
        errors.append(1 - nearness if metric == "cosine" else nearness)
        # Stop once the error fell by less than the tolerance since the last iteration
        if len(errors) > 1 and errors[-1] > errors[-2] * (1 - tolerance):
            break
    return kmeans.centroids, np.array(object=errors)


def find_nearest_codes(
    vectors: np.ndarray, codes: np.ndarray, metric: Literal["cosine", "euclidean"]
) -> tuple[np.ndarray, np.ndarray]:
    """Return each vector's nearest code and how near it is, by exact search.

    With the cosine metric, nearness is the cosine similarity (the inner product of unit
    vectors). With the euclidean metric, it is the squared distance.
    """
    # Compare every vector with every code
    index: Any = (
        faiss.IndexFlatIP(codes.shape[1])
        if metric == "cosine"
        else faiss.IndexFlatL2(codes.shape[1])
    )
    index.add(x=np.ascontiguousarray(a=codes, dtype=np.float32))
    # Keep the single nearest code (k = 1) per vector
    nearness, code_ids = index.search(
        x=np.ascontiguousarray(a=vectors, dtype=np.float32), k=1
    )
    return code_ids[:, 0], nearness[:, 0]


# TWO-STAGE CODEBOOK
@dataclass(frozen=True)
class Codebook:
    """A two-stage codebook trained by k-means.

    Stage-1 codes are unit vectors, stage-2 codes are mean residuals.
    """

    # Stage-1 codes as unit vectors (K1 × 64)
    stage1_codes: np.ndarray
    # The mean of each stage-1 code's training pixels, not renormalized (K1 × 64)
    stage1_means: np.ndarray
    # Stage-2 codes (K2 × 64), the offsets, each the mean of the residuals assigned to it
    stage2_codes: np.ndarray


def get_code_means(
    vectors: np.ndarray, code_ids: np.ndarray, codes: np.ndarray
) -> np.ndarray:
    """Return the mean of the vectors assigned to each code.

    A code that no vector is assigned to keeps its own vector as its mean.
    """
    # Average the vectors of each code (codes without a vector come out as NaN rows)
    means: np.ndarray = (
        pd.DataFrame(data=vectors)
        .groupby(by=code_ids)
        .mean()
        .reindex(index=range(len(codes)))
        .to_numpy()
    )
    # Fill the codes without a vector with the code itself
    return np.where(np.isnan(means), codes, means).astype(dtype=np.float32)


def train_codebook(
    sample: np.ndarray,
    stage1_code_count: int,
    stage2_code_count: int,
    tolerance: float,
    max_iterations: int,
    seed: int,
) -> tuple[Codebook, pd.DataFrame]:
    """Train a two-stage codebook on the sample pixels.

    Also returns the k-means error of both stages at every iteration, one row per stage
    and iteration.
    """
    # Train the stage-1 codes, which compare pixels by direction
    stage1_codes, stage1_errors = train_codes(
        vectors=sample,
        code_count=stage1_code_count,
        tolerance=tolerance,
        max_iterations=max_iterations,
        seed=seed,
        metric="cosine",
    )
    # Assign every sample pixel to its stage-1 code and calculate each code's mean
    stage1_ids, _ = find_nearest_codes(
        vectors=sample, codes=stage1_codes, metric="cosine"
    )
    stage1_means: np.ndarray = get_code_means(
        vectors=sample, code_ids=stage1_ids, codes=stage1_codes
    )
    # Train the stage-2 codes on the residuals (pixel minus its stage-1 mean)
    stage2_codes, stage2_errors = train_codes(
        vectors=sample - stage1_means[stage1_ids],
        code_count=stage2_code_count,
        tolerance=tolerance,
        max_iterations=max_iterations,
        seed=seed,
        metric="euclidean",
    )
    codebook: Codebook = Codebook(
        stage1_codes=stage1_codes,
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
    )
    # One row per stage and iteration (counted from 1)
    errors: pd.DataFrame = pd.concat(
        objs=[
            pd.DataFrame(
                data={
                    "stage": stage,
                    "iteration": np.arange(1, len(stage_errors) + 1),
                    "error": stage_errors,
                }
            )
            for stage, stage_errors in [(1, stage1_errors), (2, stage2_errors)]
        ],
        ignore_index=True,
    )
    return codebook, errors


def find_stage1_candidates(
    vectors: np.ndarray,
    codebook: Codebook,
    stage1_graph: Any | None,
    candidate_count: int,
) -> np.ndarray:
    """Return each pixel's most similar stage-1 codes (pixels × candidate_count).

    The codes are searched exactly, or through an HNSW graph of the stage-1 codes if one
    is given.
    """
    # Compare every pixel with every stage-1 code, unless a graph is given
    index: Any = stage1_graph
    if index is None:
        index = faiss.IndexFlatIP(codebook.stage1_codes.shape[1])
        index.add(x=np.ascontiguousarray(a=codebook.stage1_codes, dtype=np.float32))
    # Ask for at most as many candidates as there are codes (FAISS fills the rest with -1)
    _, candidates = index.search(
        x=np.ascontiguousarray(a=vectors, dtype=np.float32),
        k=min(candidate_count, len(codebook.stage1_codes)),
    )
    return candidates


def find_pixel_codes(
    vectors: np.ndarray,
    codebook: Codebook,
    stage1_graph: Any | None = None,
    candidate_count: int = STAGE1_CANDIDATES,
) -> tuple[np.ndarray, np.ndarray]:
    """Return each pixel's stage-1 code and stage-2 code (two IDs per pixel), the pair whose approximation is most similar to the pixel.

    Each of the pixel's candidate_count most similar stage-1 codes is paired with the
    stage-2 code nearest to what its mean leaves unexplained, and the pair whose scaled
    approximation has the highest cosine similarity to the pixel wins. With one candidate
    the pixel simply gets its most similar stage-1 code. Stage 2 is always searched exactly.
    """
    candidates: np.ndarray = find_stage1_candidates(
        vectors=vectors,
        codebook=codebook,
        stage1_graph=stage1_graph,
        candidate_count=candidate_count,
    )
    best_similarities: np.ndarray = np.full(shape=len(vectors), fill_value=-np.inf)
    stage1_ids: np.ndarray = candidates[:, 0]
    stage2_ids: np.ndarray = np.zeros(shape=len(vectors), dtype=np.int64)
    for stage1_candidates in candidates.T:
        # Find the stage-2 code nearest to what the candidate's mean leaves unexplained
        means: np.ndarray = codebook.stage1_means[stage1_candidates]
        stage2_candidates, _ = find_nearest_codes(
            vectors=vectors - means, codes=codebook.stage2_codes, metric="euclidean"
        )
        # Score the pair by the cosine similarity of the pixel and its scaled approximation
        approximations: np.ndarray = means + codebook.stage2_codes[stage2_candidates]
        similarities: np.ndarray = np.sum(
            a=vectors * approximations, axis=1
        ) / np.linalg.norm(x=approximations, axis=1)
        # Keep the pair where it beats the pairs of the candidates before
        is_better: np.ndarray = similarities > best_similarities
        stage1_ids = np.where(is_better, stage1_candidates, stage1_ids)
        stage2_ids = np.where(is_better, stage2_candidates, stage2_ids)
        best_similarities = np.where(is_better, similarities, best_similarities)
    return stage1_ids, stage2_ids


def approximate_pixels(
    vectors: np.ndarray, codebook: Codebook, candidate_count: int = STAGE1_CANDIDATES
) -> np.ndarray:
    """Return each pixel's approximation (its stage-1 mean plus its stage-2 code) as a unit vector."""
    # Find each pixel's two codes
    stage1_ids, stage2_ids = find_pixel_codes(
        vectors=vectors, codebook=codebook, candidate_count=candidate_count
    )
    # Add each pixel's stage-2 code to its stage-1 mean
    approximations: np.ndarray = (
        codebook.stage1_means[stage1_ids] + codebook.stage2_codes[stage2_ids]
    )
    # Scale to unit length so that search compares directions only
    return approximations / np.linalg.norm(x=approximations, axis=1, keepdims=True)


# TRAINING STAGE
def score_codebook(
    codebook: Codebook,
    approximated_evaluation: np.ndarray,
    class_queries: pd.DataFrame,
    is_class: dict[str, np.ndarray],
    score_bins: int,
) -> pd.DataFrame:
    """Return how well a search over a codebook finds each class query's class, next to the raw search.

    The approximated queries are compared with the codebook's approximations of the
    evaluation pixels. Gives one row per class query.
    """
    # Score the approximated class queries against the class labels
    class_answers: pd.DataFrame = get_class_answers(
        class_names=class_queries["class_name"],
        query_vectors=approximate_pixels(
            vectors=decode_vectors(stored=class_queries[EMBEDDING_BANDS].to_numpy()),
            codebook=codebook,
        ),
        evaluation_vectors=approximated_evaluation,
        is_class=is_class,
        score_bins=score_bins,
    ).add_prefix(prefix="model_")
    # Keep the queries' classes and raw answers next to the codebook's answers
    return class_queries.drop(columns=EMBEDDING_BANDS).join(other=class_answers)


def train_and_score_run(
    area_id: str, params: Params, alpha: float, stage1_bits: int
) -> tuple[dict[str, Any], pd.DataFrame, pd.DataFrame]:
    """Train and score the codebook of one split and sample pool, write it, and return its row of the runs table, its class scores and its k-means errors.

    Every run reads its own inputs, since it runs in a process of its own.
    """
    # Read the evaluation pixels and the benchmark's queries and class labels
    evaluation: pd.DataFrame = pd.read_parquet(
        path=SAMPLES_DIR / area_id / EVALUATION_PIXELS_FILE,
        columns=["pixel_id", "rarity", *EMBEDDING_BANDS],
    )
    evaluation_ids: np.ndarray = evaluation["pixel_id"].to_numpy()
    evaluation_vectors: np.ndarray = decode_vectors(
        stored=evaluation[EMBEDDING_BANDS].to_numpy()
    )
    # Give every evaluation pixel its rarity band, over which the approximation error
    # is averaged
    evaluation_bands: np.ndarray = get_rarity_bands(
        rarity=evaluation["rarity"].to_numpy(),
        band_percentiles=params.evaluation.band_percentiles,
    )
    # Average the scan codebook's error per band (a pixel's rarity is its error to the
    # nearest scan code), against which the run's error is measured
    scan_errors: pd.Series = evaluation["rarity"].groupby(by=evaluation_bands).mean()
    class_queries: pd.DataFrame = pd.read_parquet(
        path=BENCHMARK_DIR / area_id / CLASS_QUERIES_FILE
    )
    class_labels: pd.DataFrame = pd.read_parquet(
        path=BENCHMARK_DIR / area_id / CLASS_LABELS_FILE
    )
    # Mark for each class the evaluation pixels inside its polygons
    is_class: dict[str, np.ndarray] = {
        str(class_name): np.isin(
            element=evaluation_ids, test_elements=labelled["pixel_id"]
        )
        for class_name, labelled in class_labels.groupby(by="class_name")
    }

    # Split the pixel ID's bits. The largest stage-1 ID stays free, since it marks
    # pixels outside the area
    run_name: str = f"bits{stage1_bits}_alpha{alpha:g}"
    stage2_bits: int = params.sweep.id_bits - stage1_bits
    stage1_code_count: int = 2**stage1_bits - 1
    stage2_code_count: int = 2**stage2_bits
    sample_size: int = params.sample.points_per_code * stage1_code_count
    # Read the start of the pool of sample pixels drawn with weight rarity^alpha, which
    # is a sample of that size
    sample: np.ndarray = decode_vectors(
        stored=pd.read_parquet(
            path=SAMPLES_DIR / area_id / f"{POOL_FILE_PREFIX}{alpha:g}.parquet",
            columns=EMBEDDING_BANDS,
        ).to_numpy()[:sample_size]
    )
    training_start: float = time.perf_counter()
    codebook, run_errors = train_codebook(
        sample=sample,
        stage1_code_count=stage1_code_count,
        stage2_code_count=stage2_code_count,
        tolerance=params.sweep.tolerance,
        max_iterations=params.sweep.max_iterations,
        seed=TRAINING_SEED,
    )
    # Count the iterations each stage ran until it stopped
    iterations_run: pd.Series = run_errors.groupby(by="stage").size()
    scoring_start: float = time.perf_counter()
    # Approximate the evaluation pixels, which every query is compared with
    approximated_evaluation: np.ndarray = approximate_pixels(
        vectors=evaluation_vectors, codebook=codebook
    )
    # Measure how far the approximations lie from the pixels in each rarity band
    approximation_errors: pd.Series = get_approximation_errors(
        vectors=evaluation_vectors,
        approximations=approximated_evaluation,
        bands=evaluation_bands,
    )
    # Score the run's error relative to the scan codebook, which selects the winner
    relative_error: float = get_relative_error(
        approximation_errors=approximation_errors, scan_errors=scan_errors
    )
    # Answer every class query with the codebook
    run_class_scores: pd.DataFrame = score_codebook(
        codebook=codebook,
        approximated_evaluation=approximated_evaluation,
        class_queries=class_queries,
        is_class=is_class,
        score_bins=params.evaluation.score_bins,
    )
    # Calculate C and the range it would likely fall in with other queries, from the
    # same resamples in every run, so a run's interval doesn't depend on the runs before it
    class_retrieval_low, class_retrieval_high = get_class_retrieval_interval(
        class_scores=run_class_scores,
        resamples=params.evaluation.bootstrap_resamples,
        confidence=params.evaluation.confidence,
        rng=np.random.default_rng(seed=TRAINING_SEED),
    )
    # Write the run's codebook, named after the run
    np.savez(
        file=TRAINING_DIR / area_id / RUN_CODEBOOKS_DIR / f"{run_name}.npz",
        stage1_codes=codebook.stage1_codes,
        stage1_means=codebook.stage1_means,
        stage2_codes=codebook.stage2_codes,
    )
    print(
        f"{run_name} ({stage1_bits} + {stage2_bits} bits): "
        f"relative approximation error {relative_error:.3f}",
        flush=True,
    )
    # Return the run's settings, its scores in total, per band and per class, and its
    # times, then its answers to the class queries and its k-means errors
    run: dict[str, Any] = {
        "run": run_name,
        "stage1_bits": stage1_bits,
        "stage2_bits": stage2_bits,
        "stage1_codes": stage1_code_count,
        "stage2_codes": stage2_code_count,
        "vector_count": stage1_code_count + stage2_code_count,
        "alpha": alpha,
        "sample_pixels": sample_size,
        "tolerance": params.sweep.tolerance,
        "max_iterations": params.sweep.max_iterations,
        "stage1_iterations": iterations_run[1],
        "stage2_iterations": iterations_run[2],
        "seed": TRAINING_SEED,
        "relative_approximation_error": relative_error,
        "class_retrieval": get_class_retrieval_score(class_scores=run_class_scores),
        "class_retrieval_low": class_retrieval_low,
        "class_retrieval_high": class_retrieval_high,
        **{
            f"approximation_error_{band}": error
            for band, error in approximation_errors.items()
        },
        **{
            f"class_ratio_{class_name}": ratio
            for class_name, ratio in get_class_ratios(
                class_scores=run_class_scores
            ).items()
        },
        "training_seconds": scoring_start - training_start,
        "scoring_seconds": time.perf_counter() - scoring_start,
    }
    return (
        run,
        run_class_scores.assign(run=run_name),
        run_errors.assign(run=run_name),
    )


def main() -> None:
    """Train a codebook per split and sample pool in parallel processes, score each by its approximation error and class retrieval, and write all runs."""
    # Read the area config from the command line, and the area's parameters
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Train one area's codebooks and score each of them."
        )
    )
    area_id: str = config.id
    params: Params = load_params(overrides=config.overrides)
    out_dir: Path = TRAINING_DIR / area_id
    (out_dir / RUN_CODEBOOKS_DIR).mkdir(parents=True, exist_ok=True)

    # List the runs, one per sample pool and split
    run_settings: list[tuple[float, int]] = [
        (alpha, stage1_bits)
        for alpha in params.sample.alphas
        for stage1_bits in params.sweep.stage1_bits
    ]
    # Train and score the runs in parallel processes, the largest splits first, so
    # that no long run starts last
    with ProcessPoolExecutor(max_workers=Settings().training_workers) as executor:
        started_runs: dict[tuple[float, int], Future] = {
            (alpha, stage1_bits): executor.submit(
                train_and_score_run,
                area_id=area_id,
                params=params,
                alpha=alpha,
                stage1_bits=stage1_bits,
            )
            for alpha, stage1_bits in sorted(
                run_settings, key=lambda setting: setting[1], reverse=True
            )
        }
        # Collect the results in the order of the list, so the runs table keeps it
        results: list[tuple[dict[str, Any], pd.DataFrame, pd.DataFrame]] = [
            started_runs[setting].result() for setting in run_settings
        ]

    # Write the runs, every run's k-means errors and every run's answer to every class query
    pd.DataFrame(data=[run for run, _, _ in results]).to_csv(
        path_or_buf=out_dir / RUNS_FILE, index=False
    )
    pd.concat(objs=[run_errors for _, _, run_errors in results], ignore_index=True)[
        ["run", "stage", "iteration", "error"]
    ].to_csv(path_or_buf=out_dir / KMEANS_ERRORS_FILE, index=False)
    pd.concat(
        objs=[run_class_scores for _, run_class_scores, _ in results],
        ignore_index=True,
    ).to_parquet(path=out_dir / CLASS_SCORES_FILE, index=False)
    print(f"Wrote {len(results)} runs to {out_dir}", flush=True)


if __name__ == "__main__":
    main()

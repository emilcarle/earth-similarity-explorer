"""The training stage that trains and scores the codebooks of the sweep.

For every split and every sample pool, the stage trains one two-stage codebook on the
start of the pool. The runs train in parallel processes. The stage scores each run by
its approximation error relative to the scan codebook's error. It also scores how well a
search over the run's approximations finds the evaluation classes compared with the raw
search.

Terms:
    split: How the bits of a pixel's code ID are divided between its stage-1 code and
        its stage-2 code. The largest stage-1 ID stays free, so a split with b stage-1
        bits has 2^b - 1 stage-1 codes.
    run: One codebook trained on one split and one sample pool. A run is named after
        both.
    sweep: All runs of an area. The sweep holds one run for every split and sample pool.

Terms of the codebook are defined in pipeline.codebook, those of the evaluation in
pipeline.evaluation and those of the sampling in pipeline.stages.sampling.

Run from the project root with
    uv run python -m earth_similarity_explorer.pipeline.stages.training <area id>
"""

import argparse
import time
from concurrent.futures import Future, ProcessPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from earth_similarity_explorer.pipeline.codebook import (
    Codebook,
    approximate_pixels,
    train_codebook,
)
from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import decode_vectors
from earth_similarity_explorer.pipeline.evaluation import (
    get_approximation_errors,
    get_class_answers,
    get_class_ratios,
    get_class_retrieval_interval,
    get_class_retrieval_score,
    get_rarity_bands,
    get_relative_error,
)
from earth_similarity_explorer.pipeline.params import Params, load_params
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
    TRAINING_DIR,
    TRAINING_SEED,
    Settings,
)


# SCORING
def score_codebook(
    codebook: Codebook,
    approximated_evaluation: np.ndarray,
    class_queries: pd.DataFrame,
    is_class: dict[str, np.ndarray],
    score_bins: int,
) -> pd.DataFrame:
    """Score a codebook on the class queries next to the raw search's scores.

    Each query is approximated by the codebook and compared with the codebook's
    approximations of the evaluation pixels.

    Args:
        codebook: The codebook to score (Codebook).
        approximated_evaluation: The codebook's approximations of the evaluation pixels
            (float32 array, evaluation pixels × 64).
        class_queries: The benchmark's class queries (table with one row per query and
            the columns pixel_id (int64), class_name (str), A00 to A63 (int8) and the
            raw search's scores with the prefix raw_ (float64)).
        is_class: Whether each evaluation pixel lies inside a polygon of each class
            (dict from class name to bool array).
        score_bins: Number of bins of the similarities from -1 to 1.

    Returns:
        The scores of every query (table with one row per query and the columns
        pixel_id, class_name, the raw_ scores and the same scores of the codebook with
        the prefix model_).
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


# TRAINING STAGE
def train_and_score_run(
    area_id: str, params: Params, alpha: float, stage1_bits: int
) -> tuple[dict[str, Any], pd.DataFrame, pd.DataFrame]:
    """Train the codebook of one run, score it and write it.

    The run reads the evaluation pixels, the benchmark and its sample pool itself. It
    writes the codebook to the area's training folder as a NumPy archive. The archive
    holds the float32 arrays stage1_codes and stage1_means (K1 × 64) and stage2_codes
    (K2 × 64).

    Args:
        area_id: ID of the area.
        params: The area's parameters (Params).
        alpha: Alpha of the sample pool to train on.
        stage1_bits: Number of bits of the split that go to the stage-1 code.

    Returns:
        run: The run's settings, scores and times (dict from column of the runs table to
            value).
        run_class_scores: The run's scores of every class query (table from
            score_codebook with the added column run).
        run_errors: The k-means error of both stages at every iteration (table with one
            row per stage and iteration and the columns stage, iteration, error and
            run).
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
    # same resamples in every run, so a run's interval doesn't depend on the runs before
    # it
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
    """Train and score the sweep of the area named on the command line.

    The runs train in parallel processes with the largest splits first. The stage writes
    three tables to the area's training folder. The runs table (CSV) has one row per
    run. The k-means errors (CSV) have one row per run, stage and iteration. The class
    scores (Parquet) have one row per run and class query.
    """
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

    # Write the runs, every run's k-means errors and every run's answer to every class
    # query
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

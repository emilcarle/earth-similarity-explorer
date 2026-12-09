"""Two-stage codebooks that approximate each pixel by a pair of codes.

train_codebook trains a codebook on sample pixels, and load_codebook reads a stored
one. find_pixel_codes gives each pixel the
pair of codes whose approximation is most similar to the pixel. approximate_pixels
returns these approximations, and get_pixel_errors measures how far given codes lie from
their pixels.

Terms:
    stage-1 code: One of K1 unit vectors that spherical k-means finds among the pixels.
    stage-1 mean: Unscaled mean of the training pixels of a stage-1 code.
    residual: The part of a pixel that its stage-1 mean leaves unexplained (the pixel
        minus the mean).
    stage-2 code: One of K2 vectors that k-means finds among the residuals.
    code pair: A pixel's stage-1 code and stage-2 code.
    approximation: The sum of a pixel's stage-1 mean and its stage-2 code. The sum is
        scaled to unit length.
    K1, K2: Number of stage-1 codes and number of stage-2 codes.
    code ID: A code's position among the codes of its stage, counted from 0. Arrays with
        one row per code hold the codes in code ID order.

Terms of k-means are defined in pipeline.kmeans.
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import faiss
import numpy as np
import pandas as pd

from earth_similarity_explorer.pipeline.kmeans import find_nearest_codes, train_codes
from earth_similarity_explorer.settings import STAGE1_CANDIDATES


# TWO-STAGE CODEBOOK
@dataclass(frozen=True)
class Codebook:
    """A two-stage codebook that approximates each pixel by a pair of codes.

    Attributes:
        stage1_codes: Stage-1 codes (float32 array, K1 × 64).
        stage1_means: Stage-1 means (float32 array, K1 × 64).
        stage2_codes: Stage-2 codes (float32 array, K2 × 64).
    """

    stage1_codes: np.ndarray
    stage1_means: np.ndarray
    stage2_codes: np.ndarray


def load_codebook(path: Path) -> Codebook:
    """Read a codebook that the training stage wrote.

    Args:
        path: NumPy archive that holds the float32 arrays stage1_codes, stage1_means and
            stage2_codes.

    Returns:
        The codebook (Codebook).
    """
    with np.load(file=path) as stored:
        return Codebook(
            stage1_codes=stored["stage1_codes"],
            stage1_means=stored["stage1_means"],
            stage2_codes=stored["stage2_codes"],
        )


def get_code_means(
    vectors: np.ndarray, code_ids: np.ndarray, codes: np.ndarray
) -> np.ndarray:
    """Return the mean of the vectors assigned to each code.

    A code without assigned vectors keeps its own vector as its mean.

    Args:
        vectors: Vectors assigned to the codes (float32 array, vectors × 64).
        code_ids: Code that each vector is assigned to (int64 array, vectors).
        codes: The codes (float32 array, codes × 64).

    Returns:
        Mean of the vectors of each code (float32 array, codes × 64).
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

    Spherical k-means trains the stage-1 codes on the pixels. Each pixel is then
    assigned to its most similar stage-1 code. Then k-means trains the stage-2 codes on
    the residuals.

    Args:
        sample: Unit vectors of the sample pixels (float32 array, pixels × 64).
        stage1_code_count: Number of stage-1 codes K1.
        stage2_code_count: Number of stage-2 codes K2.
        tolerance: Smallest share of the error that one k-means iteration must remove
            for the training to go on (0 to 1).
        max_iterations: Most k-means iterations of each stage.
        seed: Seed of the random first codes of both stages.

    Returns:
        codebook: The trained codebook (Codebook).
        run_errors: k-means error of each stage at every iteration (table with one row
            per stage and iteration and the columns stage (int64), iteration (int64,
            counted from 1) and error (float64)).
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
    """Return each pixel's most similar stage-1 codes in order of similarity.

    Args:
        vectors: Unit vectors of the pixels (float32 array, pixels × 64).
        codebook: The codebook whose stage-1 codes are searched (Codebook).
        stage1_graph: FAISS HNSW index over the stage-1 codes or None for an exact
            search.
        candidate_count: Number of stage-1 codes to find per pixel.

    Returns:
        IDs of the most similar stage-1 codes of each pixel (int64 array, pixels ×
        candidate_count or pixels × K1 when K1 is smaller).
    """
    # Compare every pixel with every stage-1 code, unless a graph is given
    index: Any = stage1_graph
    if index is None:
        index = faiss.IndexFlatIP(codebook.stage1_codes.shape[1])
        index.add(x=np.ascontiguousarray(a=codebook.stage1_codes, dtype=np.float32))
    # Ask for at most as many candidates as there are codes (FAISS fills the rest with
    # -1)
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
    """Find the pair of codes whose approximation is most similar to each pixel.

    The pixel's candidate_count most similar stage-1 codes are the candidates. Each
    candidate is paired with the stage-2 code nearest to the pixel minus the candidate's
    mean. The pair whose approximation has the highest cosine similarity to the pixel
    wins. The stage-2 codes are always searched exactly.

    Args:
        vectors: Unit vectors of the pixels (float32 array, pixels × 64).
        codebook: The codebook whose codes the pixels get (Codebook).
        stage1_graph: FAISS HNSW index over the stage-1 codes or None for an exact
            search.
        candidate_count: Number of stage-1 codes to try per pixel.

    Returns:
        stage1_ids: Stage-1 code of each pixel (int64 array, pixels).
        stage2_ids: Stage-2 code of each pixel (int64 array, pixels).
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
        # Score the pair by the cosine similarity of the pixel and its scaled
        # approximation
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
    """Return each pixel's approximation by its pair of codes.

    Args:
        vectors: Unit vectors of the pixels (float32 array, pixels × 64).
        codebook: The codebook whose codes approximate the pixels (Codebook).
        candidate_count: Number of stage-1 codes to try per pixel.

    Returns:
        Approximation of each pixel (float32 array, pixels × 64).
    """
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

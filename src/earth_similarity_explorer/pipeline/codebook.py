"""Two-stage codebooks that approximate every pixel by a stage-1 mean plus a stage-2 code.

Stage 1 groups the pixels into codes by their embeddings. Stage 2 groups what each
pixel's stage-1 mean leaves unexplained (the residual) into codes of its own. A pixel is
then approximated by the mean of its stage-1 code plus its stage-2 code, scaled to unit
length, and gets the pair of codes whose approximation is most similar to it.
"""

from dataclasses import dataclass
from typing import Any

import faiss
import numpy as np
import pandas as pd

from earth_similarity_explorer.pipeline.kmeans import find_nearest_codes, train_codes
from earth_similarity_explorer.settings import STAGE1_CANDIDATES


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

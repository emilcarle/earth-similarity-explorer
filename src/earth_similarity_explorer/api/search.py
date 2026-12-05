"""Similarity search over an area's codebook.

A search scores every stage-1 mean and every stage-2 code against a query. A pixel's
similarity to the query is the sum of its two codes' scores times its inverse length.

Terms:
    query: Vector that the pixels are compared with.
    score: Inner product of a stage-1 mean or a stage-2 code with the unit-length
        query.
    score level: A score stored as a 16-bit integer. Minus the stage's score bound
        becomes 0 and plus the score bound becomes SCORE_LEVEL_MAX.

Terms of the codebook are defined in pipeline.codebook and those of the release in
shared.
"""

import numpy as np

from earth_similarity_explorer.settings import SCORE_DTYPE, SCORE_LEVEL_MAX


def get_selection_query(
    stage1_means: np.ndarray,
    stage2_codes: np.ndarray,
    stage1_weights: np.ndarray,
    stage2_weights: np.ndarray,
) -> np.ndarray:
    """Return the query of a selection as the sum of its pixels' approximations.

    The weight of a code is the sum of the inverse lengths of all selected pixels that
    use this code.

    Args:
        stage1_means: Stage-1 means (float32 array, K1 × 64).
        stage2_codes: Stage-2 codes (float32 array, K2 × 64).
        stage1_weights: Weight of each stage-1 code (float64 array, K1).
        stage2_weights: Weight of each stage-2 code (float64 array, K2).

    Returns:
        The query (float64 array, 64).
    """
    # Calculate the weighted sum of the stage-1 means and of the stage-2 codes (by the
    # summed inverse lengths of each code, 64)
    return stage1_weights @ stage1_means + stage2_weights @ stage2_codes


def score_codes(
    stage1_means: np.ndarray, stage2_codes: np.ndarray, query_vector: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Score every stage-1 mean and every stage-2 code against a query.

    Args:
        stage1_means: Stage-1 means (float32 array, K1 × 64).
        stage2_codes: Stage-2 codes (float32 array, K2 × 64).
        query_vector: Query of any length (float array, 64).

    Returns:
        stage1_scores: Score of each stage-1 mean (float array, K1).
        stage2_scores: Score of each stage-2 code (float array, K2).
    """
    # Scale the query to unit length (64)
    query_vector = query_vector / np.linalg.norm(x=query_vector)
    # Calculate the dot product of every code with the query (K1 and K2 scores)
    return stage1_means @ query_vector, stage2_codes @ query_vector


def encode_scores(scores: np.ndarray, score_bound: float) -> bytes:
    """Clip one stage's scores to its score bound and encode them as score levels.

    Args:
        scores: Score of each code of the stage (float array, codes).
        score_bound: Score bound of the stage.

    Returns:
        Score level of each code (bytes, one little-endian uint16 per code).
    """
    # Clip scores that float rounding pushed past the bound, which would wrap around
    # to 0
    clipped: np.ndarray = np.clip(a=scores, a_min=-score_bound, a_max=score_bound)
    # Map −bound…bound to 0…SCORE_LEVEL_MAX, so a score of 0 becomes the middle level
    levels: np.ndarray = np.round(
        a=(clipped + score_bound) / (2 * score_bound) * SCORE_LEVEL_MAX
    )
    return levels.astype(dtype=SCORE_DTYPE).tobytes()


def decode_scores(encoded_scores: bytes, score_bound: float) -> np.ndarray:
    """Decode one stage's score levels into scores the way the web page does.

    Args:
        encoded_scores: Score level of each code (bytes, one little-endian uint16 per
            code).
        score_bound: Score bound of the stage.

    Returns:
        Score of each code (float64 array, codes).
    """
    # Read the 16-bit integers (0 to SCORE_LEVEL_MAX)
    levels: np.ndarray = np.frombuffer(buffer=encoded_scores, dtype=SCORE_DTYPE)
    # Map 0…SCORE_LEVEL_MAX back to −bound…bound
    return levels / SCORE_LEVEL_MAX * 2 * score_bound - score_bound

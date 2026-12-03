"""Similarity search over an area's codebook."""

import numpy as np

from earth_similarity_explorer.settings import SCORE_DTYPE, SCORE_LEVEL_MAX


def score_codes(
    stage1_means: np.ndarray,
    stage2_codes: np.ndarray,
    stage1_code: int,
    stage2_code: int,
) -> tuple[np.ndarray, np.ndarray]:
    """Return how similar every stage-1 code and every stage-2 code is to a clicked code pair.

    A pixel's similarity to the clicked pixel is the sum of its stage-1 code's score and
    its stage-2 code's score, times the pixel's inverse length.
    """
    # Approximate the clicked pixel as its stage-1 mean plus its stage-2 code (64)
    query: np.ndarray = stage1_means[stage1_code] + stage2_codes[stage2_code]
    # Scale the query to unit length
    query = query / np.linalg.norm(x=query)
    # Calculate the dot product of every code with the query (K1 and K2 scores)
    return stage1_means @ query, stage2_codes @ query


def encode_scores(scores: np.ndarray, score_bound: float) -> bytes:
    """Turn scores between minus and plus the score bound into two bytes each."""
    # Clip scores that float rounding pushed past the bound, which would wrap around to 0
    clipped: np.ndarray = np.clip(a=scores, a_min=-score_bound, a_max=score_bound)
    # Map −bound…bound to 0…65535, so a score of 0 becomes 32768
    levels: np.ndarray = np.round(
        a=(clipped + score_bound) / (2 * score_bound) * SCORE_LEVEL_MAX
    )
    return levels.astype(dtype=SCORE_DTYPE).tobytes()

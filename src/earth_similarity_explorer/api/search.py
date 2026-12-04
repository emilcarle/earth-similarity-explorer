"""Similarity search over an area's codebook."""

import numpy as np

from earth_similarity_explorer.settings import SCORE_DTYPE, SCORE_LEVEL_MAX


def get_selection_query(
    stage1_means: np.ndarray,
    stage2_codes: np.ndarray,
    stage1_weights: np.ndarray,
    stage2_weights: np.ndarray,
) -> np.ndarray:
    """Return the direction of the weighed mean of the selected pixels' approximations scaled to unit length.

    A pixel's approximation scaled to unit length is its stage-1 mean plus its stage-2
    code, times its inverse length. Summed over the pixels, each code adds up the inverse
    lengths of the pixels that use it.
    """
    # Calculate the weighted sum of the stage-1 means and of the stage-2 codes (by the
    # summed inverse lengths of each code, 64)
    return stage1_weights @ stage1_means + stage2_weights @ stage2_codes


def score_codes(
    stage1_means: np.ndarray, stage2_codes: np.ndarray, query_vector: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Return how similar every stage-1 code and every stage-2 code is to a query.

    A pixel's similarity to the query is the sum of its stage-1 code's score and its
    stage-2 code's score, times the pixel's inverse length.
    """
    # Scale the query to unit length (64)
    query_vector = query_vector / np.linalg.norm(x=query_vector)
    # Calculate the dot product of every code with the query (K1 and K2 scores)
    return stage1_means @ query_vector, stage2_codes @ query_vector


def encode_scores(scores: np.ndarray, score_bound: float) -> bytes:
    """Turn scores between minus and plus the score bound into two bytes each."""
    # Clip scores that float rounding pushed past the bound, which would wrap around to 0
    clipped: np.ndarray = np.clip(a=scores, a_min=-score_bound, a_max=score_bound)
    # Map −bound…bound to 0…65535, so a score of 0 becomes 32768
    levels: np.ndarray = np.round(
        a=(clipped + score_bound) / (2 * score_bound) * SCORE_LEVEL_MAX
    )
    return levels.astype(dtype=SCORE_DTYPE).tobytes()


def decode_scores(encoded_scores: bytes, score_bound: float) -> np.ndarray:
    """Turn two bytes per score back into the score they stand for, as the web page does."""
    # Read the 16-bit integers (0 to 65535)
    levels: np.ndarray = np.frombuffer(buffer=encoded_scores, dtype=SCORE_DTYPE)
    # Map 0…65535 back to −bound…bound
    return levels / SCORE_LEVEL_MAX * 2 * score_bound - score_bound

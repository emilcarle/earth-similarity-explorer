"""Tests for the similarity search."""

import numpy as np

from earth_similarity_explorer.api.search import encode_scores, score_codes
from earth_similarity_explorer.settings import SCORE_DTYPE


# TESTS
def test_code_scores_combine_into_the_cosine_of_two_approximations() -> None:
    """A pixel's stage-1 plus stage-2 score, times its inverse length, is the cosine between its approximation and the clicked one."""
    # Four stage-1 means and three shorter stage-2 codes of 64 values
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_means: np.ndarray = rng.normal(size=(4, 64))
    stage2_codes: np.ndarray = rng.normal(scale=0.1, size=(3, 64))

    stage1_scores, stage2_scores = score_codes(
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        stage1_code=1,
        stage2_code=2,
    )

    # The approximations of all 12 code pairs (4 × 3 × 64) and the clicked one
    approximations: np.ndarray = stage1_means[:, None] + stage2_codes[None, :]
    clicked: np.ndarray = approximations[1, 2]
    cosines: np.ndarray = (approximations @ clicked) / (
        np.linalg.norm(x=approximations, axis=-1) * np.linalg.norm(x=clicked)
    )
    combined: np.ndarray = (
        stage1_scores[:, None] + stage2_scores[None, :]
    ) / np.linalg.norm(x=approximations, axis=-1)
    np.testing.assert_allclose(actual=combined, desired=cosines)


def test_encode_scores_maps_the_score_range_onto_16_bit_integers() -> None:
    """Scores from minus to plus the bound become 0 to 65535, and a score past the bound stays at the end."""
    # The ends, the middle and a score that float rounding pushed past the bound
    scores: np.ndarray = np.array(object=[-0.5, 0.0, 0.5, 0.5000001])

    levels: np.ndarray = np.frombuffer(
        buffer=encode_scores(scores=scores, score_bound=0.5), dtype=SCORE_DTYPE
    )

    assert levels.tolist() == [0, 32768, 65535, 65535]

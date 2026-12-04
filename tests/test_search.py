"""Tests for the similarity search."""

import numpy as np

from earth_similarity_explorer.api.search import (
    decode_scores,
    encode_scores,
    get_selection_query,
    score_codes,
)
from earth_similarity_explorer.api.selection import get_code_weights
from earth_similarity_explorer.settings import SCORE_DTYPE, SCORE_LEVEL_MAX


# TESTS
def test_code_scores_combine_into_the_cosine_of_two_approximations() -> None:
    """A pixel's stage-1 plus stage-2 score, times its inverse length, is the cosine between its approximation and the clicked one."""
    # Four stage-1 means and three shorter stage-2 codes of 64 values
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_means: np.ndarray = rng.normal(size=(4, 64))
    stage2_codes: np.ndarray = rng.normal(scale=0.1, size=(3, 64))

    # A click on a pixel with stage-1 code 1 and stage-2 code 2
    stage1_scores, stage2_scores = score_codes(
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        query_vector=stage1_means[1] + stage2_codes[2],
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


def test_selection_query_is_the_mean_of_the_unit_approximations() -> None:
    """The query summed from the weight of every code points the same way as the mean of the selected pixels' approximations, each scaled to unit length."""
    # Four stage-1 means and three shorter stage-2 codes of 64 values, and five selected
    # pixels whose code pairs repeat both codes
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_means: np.ndarray = rng.normal(size=(4, 64))
    stage2_codes: np.ndarray = rng.normal(scale=0.1, size=(3, 64))
    pixel_stage1_codes: np.ndarray = np.array(object=[0, 0, 3, 3, 1])
    pixel_stage2_codes: np.ndarray = np.array(object=[2, 1, 2, 0, 2])
    # The pixels' approximations (5 × 64) and their exact inverse lengths
    approximations: np.ndarray = (
        stage1_means[pixel_stage1_codes] + stage2_codes[pixel_stage2_codes]
    )
    inverse_lengths: np.ndarray = 1 / np.linalg.norm(x=approximations, axis=1)

    query_vector: np.ndarray = get_selection_query(
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        stage1_weights=get_code_weights(
            codes=pixel_stage1_codes, inverse_lengths=inverse_lengths, code_count=4
        ),
        stage2_weights=get_code_weights(
            codes=pixel_stage2_codes, inverse_lengths=inverse_lengths, code_count=3
        ),
    )

    # Mean of the unit approximations, computed pixel by pixel (64)
    mean: np.ndarray = (approximations * inverse_lengths[:, None]).mean(axis=0)
    np.testing.assert_allclose(
        actual=query_vector / np.linalg.norm(x=query_vector),
        desired=mean / np.linalg.norm(x=mean),
    )


def test_encode_scores_maps_the_score_range_onto_16_bit_integers() -> None:
    """Scores from minus to plus the bound become 0 to 65535, and a score past the bound stays at the end."""
    # The ends, the middle and a score that float rounding pushed past the bound
    scores: np.ndarray = np.array(object=[-0.5, 0.0, 0.5, 0.5000001])

    levels: np.ndarray = np.frombuffer(
        buffer=encode_scores(scores=scores, score_bound=0.5), dtype=SCORE_DTYPE
    )

    assert levels.tolist() == [0, 32768, 65535, 65535]


def test_decoded_scores_lie_within_half_a_step_of_the_encoded_ones() -> None:
    """Scores encoded as 16-bit integers decode to within half a step of themselves, the ends of the range included."""
    # Scores across the whole range of a stage-2 bound
    scores: np.ndarray = np.linspace(start=-0.15, stop=0.15, num=1001)

    decoded: np.ndarray = decode_scores(
        encoded_scores=encode_scores(scores=scores, score_bound=0.15), score_bound=0.15
    )

    # One step is 2 × 0.15 / 65535, so half a step is 0.15 / 65535. A score exactly
    # halfway between two integers (such as 0) lies half a step from both, plus float
    # rounding.
    np.testing.assert_allclose(
        actual=decoded, desired=scores, rtol=0, atol=0.15 / SCORE_LEVEL_MAX + 1e-12
    )

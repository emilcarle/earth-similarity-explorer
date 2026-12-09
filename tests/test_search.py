"""Tests of the similarity search over the codebook (api.search)."""

import numpy as np
import pytest

from earth_similarity_explorer.api.search import (
    decode_scores,
    encode_scores,
    get_score_scale,
    get_selection_alpha,
    get_selection_mean,
    score_codes,
)
from earth_similarity_explorer.api.thresholds import (
    PixelCounts,
    get_combination_code_weights,
)
from earth_similarity_explorer.settings import SCORE_DTYPE, SCORE_LEVEL_MAX


# TESTS
def test_code_scores_combine_into_the_cosine_of_two_approximations() -> None:
    """A pixel's score sum times its inverse length is its cosine to the query."""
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


def test_selection_mean_is_the_mean_of_the_unit_approximations() -> None:
    """The mean built from the code weights is the mean of the unit approximations."""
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
    stage1_weights, stage2_weights = get_combination_code_weights(
        combinations=PixelCounts(
            stage1_codes=pixel_stage1_codes,
            stage2_codes=pixel_stage2_codes,
            inverse_lengths=inverse_lengths,
            pixel_counts=np.ones(shape=5, dtype=np.int64),
        ),
        stage1_count=4,
        stage2_count=3,
    )

    selection_mean: np.ndarray = get_selection_mean(
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        stage1_weights=stage1_weights,
        stage2_weights=stage2_weights,
        pixel_count=5,
    )

    # Mean of the unit approximations, computed pixel by pixel (64)
    np.testing.assert_allclose(
        actual=selection_mean,
        desired=(approximations * inverse_lengths[:, None]).mean(axis=0),
    )


@pytest.mark.parametrize(
    argnames=("ground_share", "expected_alpha"),
    argvalues=[(0.0, 0.001), (1.0, 10.0), (0.5, 0.1), (0.25, 0.01)],
)
def test_selection_alpha_moves_on_a_log_scale_with_the_ground_share(
    ground_share: float, expected_alpha: float
) -> None:
    """The alpha moves from the class alpha to the ground alpha on a log scale."""
    alpha: float = get_selection_alpha(
        ground_share=ground_share, class_alpha=0.001, ground_alpha=10.0
    )

    assert alpha == pytest.approx(expected=expected_alpha)


def test_score_scale_lets_the_stage_closer_to_its_bound_reach_it() -> None:
    """The scale stretches both stages until the first of them reaches its bound."""
    # Stage 1 could stretch 2 times to its bound 1, stage 2 only 1.25 times to 0.1
    scale: float = get_score_scale(
        stage1_scores=np.array(object=[-0.5, 0.2]),
        stage2_scores=np.array(object=[0.08, -0.01]),
        stage1_score_bound=1.0,
        stage2_score_bound=0.1,
    )

    assert scale == pytest.approx(expected=1.25)


def test_encode_scores_maps_the_score_range_onto_16_bit_integers() -> None:
    """Scores span the score levels from minus to plus the bound and clip beyond it."""
    # The ends, the middle and a score that float rounding pushed past the bound
    scores: np.ndarray = np.array(object=[-0.5, 0.0, 0.5, 0.5000001])

    levels: np.ndarray = np.frombuffer(
        buffer=encode_scores(scores=scores, score_bound=0.5), dtype=SCORE_DTYPE
    )

    assert levels.tolist() == [0, 32768, 65535, 65535]


def test_decoded_scores_lie_within_half_a_step_of_the_encoded_ones() -> None:
    """Decoded scores lie within half a step of the encoded scores across the range."""
    # Scores across the whole range of a stage-2 bound
    scores: np.ndarray = np.linspace(start=-0.15, stop=0.15, num=1001)

    decoded: np.ndarray = decode_scores(
        encoded_scores=encode_scores(scores=scores, score_bound=0.15), score_bound=0.15
    )

    # One step is 2 × 0.15 / SCORE_LEVEL_MAX, so half a step is 0.15 / SCORE_LEVEL_MAX.
    # A score exactly halfway between two integers (such as 0) lies half a step from
    # both, plus float rounding.
    np.testing.assert_allclose(
        actual=decoded, desired=scores, rtol=0, atol=0.15 / SCORE_LEVEL_MAX + 1e-12
    )

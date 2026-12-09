"""Tests of the scoring of codebooks (pipeline.scoring)."""

import numpy as np
import pandas as pd
import pytest

from earth_similarity_explorer.pipeline.scoring import (
    fit_probability_curve,
    get_approximation_errors,
    get_best_model,
    get_class_quality,
    get_class_retrieval_interval,
    get_explained_variance,
    get_overlap_shares,
    get_rarity_bands,
    get_relative_error,
)


# TESTS
def test_rarity_bands_split_at_percentiles() -> None:
    """Bands at the 50th and 90th percentile hold a half, two fifths and a tenth."""
    rarity: np.ndarray = np.arange(100) / 100

    bands: np.ndarray = get_rarity_bands(
        rarity=rarity, band_percentiles=[0, 50, 90, 100]
    )

    names, counts = np.unique(ar=bands, return_counts=True)
    assert names.tolist() == ["0-50", "50-90", "90-100"]
    assert counts.tolist() == [50, 40, 10]


def test_approximation_error_is_the_mean_of_one_minus_cosine_per_band() -> None:
    """A band's error averages 1 minus each pixel's cosine to its approximation."""
    vectors: np.ndarray = np.array(object=[[1, 0], [1, 0], [0, 1]])
    # Exact, at a right angle (cosine 0) and at 60° (cosine 0.5)
    approximations: np.ndarray = np.array(
        object=[[1, 0], [0, 1], [np.sqrt(3) / 2, 0.5]]
    )

    errors: pd.Series = get_approximation_errors(
        vectors=vectors,
        approximations=approximations,
        bands=np.array(object=["0-50", "0-50", "50-100"]),
    )

    # (0 + 1) / 2 in the first band, 1 - 0.5 in the second
    np.testing.assert_allclose(actual=errors.to_numpy(), desired=[0.5, 0.5])
    assert errors.index.tolist() == ["0-50", "50-100"]


@pytest.mark.parametrize(
    argnames=("approximations", "explained_variance"),
    argvalues=[
        # Every pixel approximated by itself
        ([[1, 0], [0, 1], [-1, 0], [0, -1]], 1),
        # Every pixel approximated by the pixels' mean
        ([[0, 0], [0, 0], [0, 0], [0, 0]], 0),
        # Half of the pixels approximated by the mean
        ([[1, 0], [0, 1], [0, 0], [0, 0]], 0.5),
    ],
)
def test_explained_variance_compares_the_residual_with_the_spread_around_the_mean(
    approximations: list[list[float]], explained_variance: float
) -> None:
    """Explained variance is 1 minus the residual over the spread around the mean."""
    # Four unit vectors around the origin, whose mean is the origin
    vectors: np.ndarray = np.array(object=[[1, 0], [0, 1], [-1, 0], [0, -1]])

    np.testing.assert_allclose(
        actual=get_explained_variance(
            vectors=vectors, approximations=np.array(object=approximations)
        ),
        desired=explained_variance,
    )


def test_relative_error_weighs_each_band_by_the_scan_error() -> None:
    """Each band's error is divided by the scan codebook's error in the same band."""
    bands: list[str] = ["0-50", "99.9-100"]
    scan_errors: pd.Series = pd.Series(data=[0.01, 0.10], index=bands)
    # Both codebooks have the same mean error per band (0.03), but the first one
    # halves the common band's error and the second one the rare band's
    better_common: pd.Series = pd.Series(data=[0.005, 0.055], index=bands)
    better_rare: pd.Series = pd.Series(data=[0.010, 0.050], index=bands)

    common: float = get_relative_error(
        approximation_errors=better_common, scan_errors=scan_errors
    )
    rare: float = get_relative_error(
        approximation_errors=better_rare, scan_errors=scan_errors
    )

    # (0.5 + 0.55) / 2 against (1 + 0.5) / 2
    np.testing.assert_allclose(actual=[common, rare], desired=[0.525, 0.75])


def test_winner_is_the_first_run_with_the_lowest_relative_error() -> None:
    """The first run with the lowest relative error wins."""
    runs: pd.DataFrame = pd.DataFrame(
        data={
            "run": ["bits8_alpha0", "bits9_alpha0", "bits9_alpha1"],
            "relative_approximation_error": [0.68, 0.53, 0.53],
        }
    )

    winner: pd.Series = get_best_model(runs=runs)

    assert winner["run"] == "bits9_alpha0"


def test_class_quality_is_taken_at_the_threshold_of_the_best_f1() -> None:
    """The quality is the F1, precision and recall at the threshold of the best F1."""
    # A pixel outside the class scores highest. At the threshold 0.6 the search
    # retrieves five pixels, three of them in the class (precision 0.6, recall 1)
    scores: np.ndarray = np.array(object=[0.95, 0.9, 0.8, 0.7, 0.6, 0.5])
    is_class: np.ndarray = np.array(object=[False, True, True, False, True, False])

    best_f1, precision, recall, threshold = get_class_quality(
        scores=scores, is_class=is_class
    )

    assert (best_f1, precision, recall, threshold) == pytest.approx(
        expected=(0.75, 0.6, 1, 0.6)
    )


def test_probability_curve_never_falls() -> None:
    """The curve is the class's share at each score, pooled where it would fall."""
    scores: np.ndarray = np.array(object=[1.0, 2.0, 3.0, 4.0, 5.0, 6.0])
    is_class: np.ndarray = np.array(object=[False, True, False, True, True, True])

    curve_scores, curve_probabilities = fit_probability_curve(
        scores=scores, is_class=is_class
    )

    # The pixels at 2 and 3 pool to a share of 0.5
    np.testing.assert_allclose(
        actual=np.interp(scores, curve_scores, curve_probabilities),
        desired=[0, 0.5, 0.5, 1, 1, 1],
    )


def test_overlap_shares_split_the_pixels_that_either_search_retrieves() -> None:
    """The overlap shares split the pixels that at least one search retrieves."""
    # Five of six pixels are retrieved, two by both searches, one by the raw search
    # alone and two by the codebook search alone
    raw_retrieved: np.ndarray = np.array(object=[True, True, True, False, False, False])
    codebook_retrieved: np.ndarray = np.array(
        object=[False, True, True, True, True, False]
    )

    overlap_shares: dict[str, float] = get_overlap_shares(
        raw_retrieved=raw_retrieved, codebook_retrieved=codebook_retrieved
    )

    assert overlap_shares == pytest.approx(
        expected={"same_share": 0.4, "raw_only_share": 0.2, "codebook_only_share": 0.4}
    )


def test_class_retrieval_interval_surrounds_c_within_the_class_ratios() -> None:
    """The interval of C holds C and lies between the lowest and highest class ratio."""
    class_retrieval_ratios: np.ndarray = np.array(object=[0.7, 0.9, 0.95, 1, 1, 1])

    low, high = get_class_retrieval_interval(
        class_retrieval_ratios=class_retrieval_ratios,
        resamples=1000,
        confidence=0.95,
        rng=np.random.default_rng(seed=0),
    )

    # C is the mean ratio 0.925
    assert 0.7 <= low < 0.925 < high <= 1

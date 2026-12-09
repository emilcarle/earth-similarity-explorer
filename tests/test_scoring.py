"""Tests of the scoring of codebooks (pipeline.scoring)."""

import numpy as np
import pandas as pd
import pytest

from earth_similarity_explorer.pipeline.scoring import (
    get_approximation_errors,
    get_average_precision,
    get_best_f1,
    get_best_model,
    get_class_answers,
    get_class_ratios,
    get_class_retrieval_interval,
    get_class_retrieval_score,
    get_precision_recall,
    get_rarity_bands,
    get_relative_error,
)

# Precision and recall of the ranking in the first test, used by the later tests
PRECISION: list[float] = [1 / 3, 1 / 3, 1 / 2]
RECALL: list[float] = [1 / 2, 1 / 2, 1]


# TESTS
def test_precision_recall_at_every_threshold() -> None:
    """Tied pixels count together, and thresholds without class pixels are dropped."""
    # Four bins from -1 to 1. The top bin holds one negative, the next a tie of a
    # positive and a negative, the next nothing and the lowest one positive
    similarities: np.ndarray = np.array(object=[0.9, 0.3, 0.3, -0.6])
    is_positive: np.ndarray = np.array(object=[False, True, False, True])

    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=4
    )

    # The top threshold retrieves no positive. The next retrieves the tie (1 of 3
    # retrieved pixels, 1 of 2 positives), the empty bin changes nothing, and the lowest
    # retrieves all
    np.testing.assert_allclose(actual=precision, desired=PRECISION)
    np.testing.assert_allclose(actual=recall, desired=RECALL)


def test_similarity_above_one_counts_in_the_top_bin() -> None:
    """A similarity rounded just above 1 still counts in the top bin."""
    similarities: np.ndarray = np.array(object=[1.0000001, -1.0])
    is_positive: np.ndarray = np.array(object=[True, False])

    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=4
    )

    np.testing.assert_allclose(actual=precision, desired=[1, 1, 1, 1 / 2])
    np.testing.assert_allclose(actual=recall, desired=[1, 1, 1, 1])


def test_best_f1_is_the_highest_over_thresholds() -> None:
    """The best F1 and its precision and recall come from the best threshold."""
    # F1 is 0.4 at the first two thresholds and 2 × 1/2 × 1 ÷ (1/2 + 1) = 2/3 at the
    # last
    best_f1, precision_at_best_f1, recall_at_best_f1 = get_best_f1(
        precision=np.array(object=PRECISION), recall=np.array(object=RECALL)
    )

    assert best_f1 == pytest.approx(expected=2 / 3)
    assert (precision_at_best_f1, recall_at_best_f1) == pytest.approx(
        expected=(1 / 2, 1)
    )


def test_average_precision_weights_precision_by_added_recall() -> None:
    """Each threshold's precision counts as much as the recall it adds."""
    # 1/2 × 1/3 at the first threshold, nothing at the second and 1/2 × 1/2 at the last
    average_precision: float = get_average_precision(
        precision=np.array(object=PRECISION), recall=np.array(object=RECALL)
    )

    assert average_precision == pytest.approx(expected=1 / 6 + 1 / 4)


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


def test_class_retrieval_caps_each_class_at_one() -> None:
    """A class where the model beats the raw search counts as 1 and no more."""
    # Bogs: raw mean 0.3, model mean 0.4, a ratio of 1.33. Ponds: 0.5 and 0.25, a ratio
    # of 0.5
    class_scores: pd.DataFrame = pd.DataFrame(
        data={
            "class_name": ["bogs", "bogs", "ponds"],
            "raw_best_f1": [0.2, 0.4, 0.5],
            "model_best_f1": [0.3, 0.5, 0.25],
        }
    )

    class_ratios: pd.Series = get_class_ratios(class_scores=class_scores)
    class_retrieval: float = get_class_retrieval_score(class_scores=class_scores)

    assert class_ratios.to_dict() == pytest.approx(expected={"bogs": 1, "ponds": 0.5})
    # (1 + 0.5) / 2, where 1.33 would give 0.92 without the cap
    assert class_retrieval == pytest.approx(expected=0.75)


def test_bootstrap_keeps_every_class_in_each_resample() -> None:
    """Resampling within classes keeps every class, so equal scores give no spread."""
    # Bogs have a ratio of 0.5 on both queries and ponds 1 on their only query, so
    # C = 0.75
    class_scores: pd.DataFrame = pd.DataFrame(
        data={
            "class_name": ["bogs", "bogs", "ponds"],
            "raw_best_f1": [0.4, 0.4, 0.5],
            "model_best_f1": [0.2, 0.2, 0.5],
        }
    )

    interval: tuple[float, float] = get_class_retrieval_interval(
        class_scores=class_scores,
        resamples=50,
        confidence=0.95,
        rng=np.random.default_rng(seed=0),
    )

    # A resample across all queries would sometimes drop ponds and move C
    assert interval == pytest.approx(expected=(0.75, 0.75))


def test_class_answers_score_each_query_against_its_own_class() -> None:
    """Each query is scored against the pixels of its own class."""
    # Pixels 0 and 2 are bogs, pixel 1 a pond
    evaluation_vectors: np.ndarray = np.array(object=[[1, 0], [0, 1], [0.8, 0.6]])
    is_class: dict[str, np.ndarray] = {
        "bogs": np.array(object=[True, False, True]),
        "ponds": np.array(object=[False, True, False]),
    }

    answers: pd.DataFrame = get_class_answers(
        class_names=pd.Series(data=["bogs", "ponds"]),
        query_vectors=np.array(object=[[1, 0], [0, 1]]),
        evaluation_vectors=evaluation_vectors,
        is_class=is_class,
        score_bins=4,
    )

    # The bog query's top bin (similarity 0.5 to 1) holds both bogs and nothing else.
    # The pond query's top bin holds the pond and a bog, so precision 1/2 and recall 1
    assert answers["best_f1"].tolist() == pytest.approx(expected=[1, 2 / 3])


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

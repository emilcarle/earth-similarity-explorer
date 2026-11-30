"""Tests for the fidelity score of approximated vectors against the raw search."""

import numpy as np
import pytest

from earth_similarity_explorer.fidelity import (
    get_average_precision,
    get_best_f1,
    get_precision_recall,
)

# Precision and recall of the ranking in the first test, used by the later tests
PRECISION: list[float] = [1 / 3, 1 / 3, 1 / 2]
RECALL: list[float] = [1 / 2, 1 / 2, 1]


# TESTS
def test_precision_recall_from_binned_scores() -> None:
    """Tied scores are lit together, and thresholds that light no positive are left out."""
    # Four bins from -1 to 1. The top bin holds one negative, the next a tie of a
    # positive and a negative, the next nothing and the lowest one positive
    scores: np.ndarray = np.array(object=[0.9, 0.3, 0.3, -0.6])
    is_positive: np.ndarray = np.array(object=[False, True, False, True])

    precision, recall = get_precision_recall(
        scores=scores, is_positive=is_positive, score_bins=4
    )

    # The top threshold lights no positive. The next lights the tie (1 of 3 lit pixels,
    # 1 of 2 positives), the empty bin changes nothing, and the lowest lights all
    np.testing.assert_allclose(actual=precision, desired=PRECISION)
    np.testing.assert_allclose(actual=recall, desired=RECALL)


def test_score_above_one_counts_in_the_top_bin() -> None:
    """A score rounded just above 1 is lit at the highest threshold instead of being lost."""
    scores: np.ndarray = np.array(object=[1.0000001, -1.0])
    is_positive: np.ndarray = np.array(object=[True, False])

    precision, recall = get_precision_recall(
        scores=scores, is_positive=is_positive, score_bins=4
    )

    np.testing.assert_allclose(actual=precision, desired=[1, 1, 1, 1 / 2])
    np.testing.assert_allclose(actual=recall, desired=[1, 1, 1, 1])


def test_best_f1_is_the_highest_over_thresholds() -> None:
    """Best F1 takes the threshold where precision and recall balance best, and returns both there."""
    # F1 is 0.4 at the first two thresholds and 2 × 1/2 × 1 ÷ (1/2 + 1) = 2/3 at the last
    best_f1, precision_at_best_f1, recall_at_best_f1 = get_best_f1(
        precision=np.array(object=PRECISION), recall=np.array(object=RECALL)
    )

    assert best_f1 == pytest.approx(expected=2 / 3)
    assert (precision_at_best_f1, recall_at_best_f1) == pytest.approx(
        expected=(1 / 2, 1)
    )


def test_average_precision_weights_precision_by_added_recall() -> None:
    """Each threshold's precision counts with the recall it adds."""
    # 1/2 × 1/3 at the first threshold, nothing at the second and 1/2 × 1/2 at the last
    average_precision: float = get_average_precision(
        precision=np.array(object=PRECISION), recall=np.array(object=RECALL)
    )

    assert average_precision == pytest.approx(expected=1 / 6 + 1 / 4)

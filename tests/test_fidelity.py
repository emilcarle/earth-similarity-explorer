"""Tests for the fidelity score of approximated vectors against the raw search."""

import numpy as np
import pandas as pd
import pytest

from earth_similarity_explorer.fidelity import (
    ModelScores,
    find_lit_pixels,
    get_average_precision,
    get_band_overlap_score,
    get_best_f1,
    get_class_retrieval_score,
    get_fidelity,
    get_highlight_sizes,
    get_precision_recall,
    get_same_size_f1,
    score_model,
)

# Precision and recall of the ranking in the first test, used by the later tests
PRECISION: list[float] = [1 / 3, 1 / 3, 1 / 2]
RECALL: list[float] = [1 / 2, 1 / 2, 1]


# TESTS
def test_precision_recall_at_every_slider_position() -> None:
    """Equally similar pixels are lit together, and slider positions that light no class pixel are left out."""
    # Four bins from -1 to 1. The top bin holds one negative, the next a tie of a
    # positive and a negative, the next nothing and the lowest one positive
    similarities: np.ndarray = np.array(object=[0.9, 0.3, 0.3, -0.6])
    is_positive: np.ndarray = np.array(object=[False, True, False, True])

    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=4
    )

    # The top threshold lights no positive. The next lights the tie (1 of 3 lit pixels,
    # 1 of 2 positives), the empty bin changes nothing, and the lowest lights all
    np.testing.assert_allclose(actual=precision, desired=PRECISION)
    np.testing.assert_allclose(actual=recall, desired=RECALL)


def test_similarity_above_one_counts_in_the_top_bin() -> None:
    """A pixel whose similarity is rounded just above 1 is still counted, in the top bin."""
    similarities: np.ndarray = np.array(object=[1.0000001, -1.0])
    is_positive: np.ndarray = np.array(object=[True, False])

    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=4
    )

    np.testing.assert_allclose(actual=precision, desired=[1, 1, 1, 1 / 2])
    np.testing.assert_allclose(actual=recall, desired=[1, 1, 1, 1])


def test_best_f1_is_the_highest_over_thresholds() -> None:
    """Best F1 comes from the slider position where precision and recall balance best, and returns both there."""
    # F1 is 0.4 at the first two thresholds and 2 × 1/2 × 1 ÷ (1/2 + 1) = 2/3 at the last
    best_f1, precision_at_best_f1, recall_at_best_f1 = get_best_f1(
        precision=np.array(object=PRECISION), recall=np.array(object=RECALL)
    )

    assert best_f1 == pytest.approx(expected=2 / 3)
    assert (precision_at_best_f1, recall_at_best_f1) == pytest.approx(
        expected=(1 / 2, 1)
    )


def test_average_precision_weights_precision_by_added_recall() -> None:
    """Each slider position's precision counts as much as the recall it adds."""
    # 1/2 × 1/3 at the first threshold, nothing at the second and 1/2 × 1/2 at the last
    average_precision: float = get_average_precision(
        precision=np.array(object=PRECISION), recall=np.array(object=RECALL)
    )

    assert average_precision == pytest.approx(expected=1 / 6 + 1 / 4)


def test_lit_pixels_keep_ties_with_the_last_pixel() -> None:
    """A highlight of 3 pixels also lights a pixel just as similar as the third."""
    similarities: np.ndarray = np.array(object=[0.2, 0.9, 0.5, 0.5, 0.7])
    pixel_ids: np.ndarray = np.array(object=[10, 11, 12, 13, 14])

    # 20 % and 60 % of 5 pixels are highlights of 1 and 3 pixels
    one, three = find_lit_pixels(
        similarities=similarities, pixel_ids=pixel_ids, shares_percent=[20, 60]
    )

    np.testing.assert_array_equal(actual=one, desired=[11])
    # 0.9, 0.7 and the tie at 0.5 give 4 pixels
    np.testing.assert_array_equal(actual=np.sort(a=three), desired=[11, 12, 13, 14])


def test_same_size_f1_counts_pixels_lit_by_both() -> None:
    """Two highlights of 3 pixels with 2 pixels in common agree by 2 × 2 ÷ (3 + 3)."""
    f1: float = get_same_size_f1(
        raw_lit=np.array(object=[812, 77, 4031]),
        model_lit=np.array(object=[812, 4031, 556]),
    )

    assert f1 == pytest.approx(expected=2 / 3)


def test_highlight_sizes_follow_the_shares() -> None:
    """Shares of 0.01 % and 5 % of 20,000 pixels light 2 and 1,000 pixels."""
    sizes: list[int] = get_highlight_sizes(shares_percent=[0.01, 5], pixel_count=20_000)

    assert sizes == [2, 1000]


def test_class_retrieval_caps_each_class_at_one() -> None:
    """A class where the model beats the raw search counts as 1, not more."""
    # Bogs: raw mean 0.3, model mean 0.4, a ratio of 1.33. Ponds: 0.5 and 0.25, a ratio of 0.5
    class_scores: pd.DataFrame = pd.DataFrame(
        data={
            "class_name": ["bogs", "bogs", "ponds"],
            "raw_best_f1": [0.2, 0.4, 0.5],
            "model_best_f1": [0.3, 0.5, 0.25],
        }
    )

    class_retrieval: float = get_class_retrieval_score(class_scores=class_scores)

    # (1 + 0.5) / 2, where 1.33 would give 0.92 without the cap
    assert class_retrieval == pytest.approx(expected=0.75)


def test_band_overlap_counts_each_band_equally() -> None:
    """A band with one query counts as much as a band with two."""
    band_scores: pd.DataFrame = pd.DataFrame(
        data={"band": ["0-50", "0-50", "99.9-100"], "same_size_f1": [0.2, 0.4, 0.9]}
    )

    same_size_overlap: float = get_band_overlap_score(band_scores=band_scores)

    # (0.3 + 0.9) / 2, where the mean over the queries would give 0.5
    assert same_size_overlap == pytest.approx(expected=0.6)


def test_fidelity_is_half_class_retrieval_and_half_band_overlap() -> None:
    """F is the mean of C and B."""
    fidelity: float = get_fidelity(
        class_scores=pd.DataFrame(
            data={"class_name": ["bogs"], "raw_best_f1": [0.4], "model_best_f1": [0.2]}
        ),
        band_scores=pd.DataFrame(data={"band": ["0-50"], "same_size_f1": [0.8]}),
    )

    # C = 0.2 / 0.4 = 0.5 and B = 0.8
    assert fidelity == pytest.approx(expected=0.65)


def test_bootstrap_keeps_every_class_and_band_in_each_resample() -> None:
    """Resampling within each class and band never drops one, so equal scores within each give a zero-width interval."""
    # Bogs have a ratio of 0.5 on both queries and ponds 1 on their only query, so C = 0.75.
    # Band 0-50 scores 0.8 on all three queries and band 99.9-100 0.2 on its only one, so B = 0.5
    class_scores: pd.DataFrame = pd.DataFrame(
        data={
            "class_name": ["bogs", "bogs", "ponds"],
            "raw_best_f1": [0.4, 0.4, 0.5],
            "model_best_f1": [0.2, 0.2, 0.5],
        }
    )
    band_scores: pd.DataFrame = pd.DataFrame(
        data={
            "band": ["0-50", "0-50", "0-50", "99.9-100"],
            "same_size_f1": [0.8, 0.8, 0.8, 0.2],
        }
    )

    model_scores: ModelScores = score_model(
        class_scores=class_scores,
        band_scores=band_scores,
        resamples=50,
        confidence=0.95,
        rng=np.random.default_rng(seed=0),
    )

    assert (
        model_scores.class_retrieval,
        model_scores.same_size_overlap,
        model_scores.fidelity,
    ) == pytest.approx(expected=(0.75, 0.5, 0.625))
    # A resample across all queries would sometimes drop ponds or the rare band and move F
    assert model_scores.fidelity_interval == pytest.approx(expected=(0.625, 0.625))

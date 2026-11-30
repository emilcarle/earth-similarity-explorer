"""Calculation of fidelity, which compares a search over codebook vectors with the raw search.

Class queries are scored against the class labels of the evaluation pixels,
and band queries by how much the two highlights agree.
"""

import numpy as np


# CLASS FIDELITY
def get_precision_recall(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the precision and recall of one query at every score bin."""
    # Clip the similarities to -1…1, since rounding can put the similarity of identical vectors just above 1
    clipped: np.ndarray = np.clip(a=similarities, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, _ = np.histogram(a=clipped[is_positive], bins=score_bins, range=(-1, 1))
    all_pixels, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels lit at each threshold
    true_positives: np.ndarray = np.cumsum(a=positives[::-1])
    lit: np.ndarray = np.cumsum(a=all_pixels[::-1])
    # Keep the thresholds that light at least one positive, where both are above 0
    lights_a_positive: np.ndarray = true_positives > 0
    precision: np.ndarray = true_positives[lights_a_positive] / lit[lights_a_positive]
    recall: np.ndarray = true_positives[lights_a_positive] / is_positive.sum()
    return precision, recall


def get_best_f1(
    precision: np.ndarray, recall: np.ndarray
) -> tuple[float, float, float]:
    """Return the highest F1 (and its precision and recall) over all thresholds of one query."""
    # Calculate F1 (the harmonic mean of precision and recall) at every threshold
    f1: np.ndarray = 2 * precision * recall / (precision + recall)
    # Find the first threshold from the top with the highest F1
    best_threshold: int = int(np.argmax(a=f1))
    return (
        float(f1[best_threshold]),
        float(precision[best_threshold]),
        float(recall[best_threshold]),
    )


def get_average_precision(precision: np.ndarray, recall: np.ndarray) -> float:
    """Return the average precision of one query (aka. the area under its precision-recall curve)."""
    # Calculate the recall each threshold adds to the one above it (from 0 at the top)
    added_recall: np.ndarray = np.diff(a=recall, prepend=0)
    # Sum the precision weighted by the added recall
    return float(np.sum(a=added_recall * precision))


def get_class_retrieval(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> dict[str, float]:
    """Return how well one query's highlight finds the pixels of its class.

    Gives the best F1 with the precision and recall at its slider position, and the
    average precision over all slider positions.
    """
    # Calculate precision and recall at every slider position
    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=score_bins
    )
    # Find the best F1 and summarise all positions by the average precision
    best_f1, precision_at_best_f1, recall_at_best_f1 = get_best_f1(
        precision=precision, recall=recall
    )
    return {
        "best_f1": best_f1,
        "precision_at_best_f1": precision_at_best_f1,
        "recall_at_best_f1": recall_at_best_f1,
        "average_precision": get_average_precision(precision=precision, recall=recall),
    }


# RARITY BAND FIDELITY
def get_highlight_sizes(shares_percent: list[float], pixel_count: int) -> list[int]:
    """Return how many pixels a highlight of each share lights, out of pixel_count pixels."""
    return [round(share / 100 * pixel_count) for share in shares_percent]


def find_lit_pixels(
    similarities: np.ndarray, pixel_ids: np.ndarray, shares_percent: list[float]
) -> list[np.ndarray]:
    """Return the pixels a highlight lights up, for each share of the pixels in shares_percent."""
    # Calculate how many pixels the highlight of each share lights
    highlight_sizes: list[int] = get_highlight_sizes(
        shares_percent=shares_percent, pixel_count=len(similarities)
    )
    # Find the similarities of the most similar pixels (enough for the largest highlight), unordered
    largest_size: int = max(highlight_sizes)
    top_unordered: np.ndarray = np.partition(a=similarities, kth=-largest_size)[
        -largest_size:
    ]
    # Sort them, most similar first
    top_similarities: np.ndarray = np.sort(a=top_unordered)[::-1]
    # Light every pixel at least as similar as the last pixel that fits into each highlight
    return [
        pixel_ids[similarities >= top_similarities[size - 1]]
        for size in highlight_sizes
    ]


def get_same_size_f1(raw_lit: np.ndarray, model_lit: np.ndarray) -> float:
    """Return how much two highlights of the same size agree, from 0 (no pixel in common) to 1 (identical)."""
    # Count the pixels lit by both highlights
    lit_by_both: int = len(
        np.intersect1d(ar1=raw_lit, ar2=model_lit, assume_unique=True)
    )
    # Calculate F1, which for two highlights is twice the shared pixels over both sizes
    return 2 * lit_by_both / (len(raw_lit) + len(model_lit))

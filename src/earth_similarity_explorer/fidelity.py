"""Calculation of fidelity, which compares a search over codebook vectors with the raw search.

Class queries are scored against the class labels of the evaluation pixels,
and band queries by how much the two highlights agree.
"""

import numpy as np


def get_precision_recall(
    scores: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the precision and recall of one query at every input threshold."""
    # Clip the scores to -1…1, since rounding can put a score of identical vectors just above 1
    clipped: np.ndarray = np.clip(a=scores, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, _ = np.histogram(a=clipped[is_positive], bins=score_bins, range=(-1, 1))
    everything, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels lit at each threshold
    true_positives: np.ndarray = np.cumsum(a=positives[::-1])
    lit: np.ndarray = np.cumsum(a=everything[::-1])
    # Keep the thresholds that light at least one positive, where both are above 0
    keep: np.ndarray = true_positives > 0
    precision: np.ndarray = true_positives[keep] / lit[keep]
    recall: np.ndarray = true_positives[keep] / is_positive.sum()
    return precision, recall


def get_best_f1(
    precision: np.ndarray, recall: np.ndarray
) -> tuple[float, float, float]:
    """Return the highest F1 (and its precision and recall) over all thresholds of one query."""
    # Calculate F1 (the harmonic mean of precision and recall) at every threshold
    f1: np.ndarray = 2 * precision * recall / (precision + recall)
    # Find the first threshold from the top with the highest F1
    best: int = int(np.argmax(a=f1))
    return float(f1[best]), float(precision[best]), float(recall[best])


def get_average_precision(precision: np.ndarray, recall: np.ndarray) -> float:
    """Return the average precision of one query (aka. the area under its precision-recall curve)."""
    # Calculate the recall each threshold adds to the one above it (from 0 at the top)
    added_recall: np.ndarray = np.diff(a=recall, prepend=0)
    # Sum the precision weighted by the added recall
    return float(np.sum(a=added_recall * precision))

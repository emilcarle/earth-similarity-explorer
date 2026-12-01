"""Scoring of codebooks by how faithfully they stand in for the raw embeddings.

The approximation error measures how far the codebook's approximations of the evaluation
pixels lie from the pixels, per band of rarity. Class queries measure how well a search
over the approximations finds the pixels of a class, compared with the raw search.
"""

from itertools import pairwise

import numpy as np
import pandas as pd


# CLASS SCORING
def get_precision_recall(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the precision and recall of one query at every score bin."""
    # Clip the similarities to -1…1, since rounding can put the similarity of identical vectors just above 1
    clipped: np.ndarray = np.clip(a=similarities, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, _ = np.histogram(a=clipped[is_positive], bins=score_bins, range=(-1, 1))
    all_pixels, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels retrieved at each threshold
    true_positives: np.ndarray = np.cumsum(a=positives[::-1])
    retrieved: np.ndarray = np.cumsum(a=all_pixels[::-1])
    # Keep the thresholds that retrieve at least one positive, where both are above 0
    retrieves_a_positive: np.ndarray = true_positives > 0
    precision: np.ndarray = (
        true_positives[retrieves_a_positive] / retrieved[retrieves_a_positive]
    )
    recall: np.ndarray = true_positives[retrieves_a_positive] / is_positive.sum()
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
    """Return how well a search from one query retrieves the pixels of its class.

    Gives the best F1 with the precision and recall at its threshold, and the average
    precision over all thresholds.
    """
    # Calculate precision and recall at every threshold
    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=score_bins
    )
    # Find the best F1 and summarise all thresholds by the average precision
    best_f1, precision_at_best_f1, recall_at_best_f1 = get_best_f1(
        precision=precision, recall=recall
    )
    return {
        "best_f1": best_f1,
        "precision_at_best_f1": precision_at_best_f1,
        "recall_at_best_f1": recall_at_best_f1,
        "average_precision": get_average_precision(precision=precision, recall=recall),
    }


def get_class_answers(
    class_names: pd.Series,
    query_vectors: np.ndarray,
    evaluation_vectors: np.ndarray,
    is_class: dict[str, np.ndarray],
    score_bins: int,
) -> pd.DataFrame:
    """Return how well a search retrieves each class query's class.

    With raw vectors it scores the raw search, with a model's approximations the model.
    is_class marks for each class the evaluation pixels inside its polygons.
    """
    answers: list[dict[str, float]] = [
        get_class_retrieval(
            # Similarity of every evaluation pixel to the query (cosine, as both are unit vectors)
            similarities=evaluation_vectors @ query_vector,
            is_positive=is_class[class_name],
            score_bins=score_bins,
        )
        for class_name, query_vector in zip(class_names, query_vectors, strict=True)
    ]
    return pd.DataFrame(data=answers)


# APPROXIMATION ERROR
def get_rarity_bands(rarity: np.ndarray, band_percentiles: list[float]) -> np.ndarray:
    """Return the band of each rarity, named by its percentiles of the same rarities (e.g. "90-99")."""
    names: np.ndarray = np.array(
        object=[f"{low:g}-{high:g}" for low, high in pairwise(band_percentiles)]
    )
    # Calculate the inner band edges (the first and last percentiles are the minimum and maximum)
    edges: np.ndarray = np.percentile(a=rarity, q=band_percentiles[1:-1])
    # Count the edges at or below each rarity, which gives the index of its band
    return names[np.searchsorted(a=edges, v=rarity, side="right")]


def get_approximation_errors(
    vectors: np.ndarray, approximations: np.ndarray, bands: np.ndarray
) -> pd.Series:
    """Return for each rarity band how far the pixels' approximations lie from the pixels, on average (0 = identical).

    The error of a pixel is 1 minus the cosine similarity of its unit vector and its
    unit-length approximation.
    """
    # Calculate each pixel's error from the cosine similarity (row-wise inner product)
    pixel_errors: np.ndarray = 1 - np.sum(a=vectors * approximations, axis=1)
    # Average the errors of each band's pixels
    return pd.Series(data=pixel_errors).groupby(by=bands).mean()


def get_relative_error(
    approximation_errors: pd.Series, scan_errors: pd.Series
) -> float:
    """Return a codebook's approximation error relative to the scan codebook's, averaged over the rarity bands (lower is better).

    Each band's error is divided by the scan codebook's error in the same band, so a band
    counts by how much the codebook improves on the scan and not by the size of its
    errors, which grow with rarity.
    """
    return float((approximation_errors / scan_errors).mean())


# CLASS RETRIEVAL SCORE
def get_class_ratios(class_scores: pd.DataFrame) -> pd.Series:
    """Return for each class how well the model finds it compared with the raw search (1 = as well).

    A class where the model beats the raw search is capped at 1.
    """
    # Average the best F1 of the raw search and of the model over each class's queries
    class_means: pd.DataFrame = class_scores.groupby(by="class_name")[
        ["raw_best_f1", "model_best_f1"]
    ].mean()
    # Divide the model's by the raw search's, capped at 1
    return (class_means["model_best_f1"] / class_means["raw_best_f1"]).clip(upper=1)


def get_class_retrieval_score(class_scores: pd.DataFrame) -> float:
    """Return C, the mean over the classes of how well the model finds them (1 = as well as the raw search)."""
    return float(get_class_ratios(class_scores=class_scores).mean())


def get_class_retrieval_interval(
    class_scores: pd.DataFrame,
    resamples: int,
    confidence: float,
    rng: np.random.Generator,
) -> tuple[float, float]:
    """Return the range C would likely fall in if other queries had been drawn (a bootstrap interval)."""
    # Calculate C on resamples that draw each class's queries again with replacement
    resampled_scores: list[float] = [
        get_class_retrieval_score(
            class_scores=class_scores.groupby(by="class_name").sample(
                frac=1, replace=True, random_state=rng
            )
        )
        for _ in range(resamples)
    ]
    # Keep the middle share of the resampled scores (95 % at a confidence of 0.95)
    tail_percent: float = (1 - confidence) / 2 * 100
    low, high = np.percentile(a=resampled_scores, q=[tail_percent, 100 - tail_percent])
    return float(low), float(high)

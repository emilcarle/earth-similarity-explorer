"""Scores of how faithfully a codebook stands in for the raw embeddings.

get_approximation_errors and get_relative_error measure how far the approximations of
the evaluation pixels lie from the pixels in each rarity band. get_class_answers
measures how well a search from each class query retrieves the pixels of the query's
class. get_class_retrieval_score compares the answers of the model with the answers of
the raw search. get_best_model chooses the winner among the runs of a sweep.

Terms:
    raw search: A search that compares the query with each pixel's own unit vector.
    model: A codebook that stands in for the raw embeddings. Its search compares the
        query's approximation with the approximations of the pixels.
    class query: A pixel inside the polygons of an evaluation class. A search from the
        class query should retrieve the other pixels of that class.
    rarity band: The pixels whose rarity lies between two percentiles of the rarity. The
        band's name joins the two percentiles with a hyphen.
    approximation error: 1 minus the cosine similarity of a pixel and its approximation.
        It runs from 0 for the same direction to 2 for opposite directions.
    relative error: The mean over the rarity bands of a codebook's approximation error
        divided by the scan codebook's approximation error in the same band. A relative
        error below 1 means that the codebook approximates better than the scan
        codebook.
    winner: The run with the lowest relative error. Of several tied runs, the first
        listed wins.
    class retrieval score C: The mean over the classes of the model's best F1 divided by
        the raw search's best F1. Each class's ratio is capped at 1. A score of 1 means
        that the model finds every class as well as the raw search.

Terms of the codebook are defined in pipeline.codebook, those of the sampling in
pipeline.stages.sampling and those of the sweep in pipeline.stages.training.
"""

from itertools import pairwise

import numpy as np
import pandas as pd


# CLASS SCORING
def get_precision_recall(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the precision and recall of one query's search at every threshold.

    The similarities are counted in score_bins equal bins from -1 to 1. Each bin edge is
    a threshold. A search retrieves the pixels in the bins above the threshold, so
    pixels in the same bin are retrieved together. A similarity just above 1 from
    rounding counts in the top bin. Thresholds that retrieve no pixel of the class are
    left out.

    Args:
        similarities: Similarity of each evaluation pixel to the query (float array,
            pixels).
        is_positive: Whether each pixel belongs to the query's class (bool array,
            pixels).
        score_bins: Number of bins from -1 to 1.

    Returns:
        precision: Share of the retrieved pixels that belong to the class (float64
            array, thresholds from the highest down).
        recall: Share of the class's pixels that the search retrieves (float64 array,
            the same thresholds).
    """
    # Clip the similarities to -1…1, since rounding can put the similarity of identical
    # vectors just above 1
    clipped: np.ndarray = np.clip(a=similarities, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, _ = np.histogram(a=clipped[is_positive], bins=score_bins, range=(-1, 1))
    all_pixels, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels retrieved at each
    # threshold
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
    """Return the highest F1 over the thresholds of one query's search.

    Of several thresholds with the same F1, the highest threshold counts.

    Args:
        precision: Precision at each threshold from get_precision_recall (float64 array,
            thresholds).
        recall: Recall at the same thresholds (float64 array, thresholds).

    Returns:
        best_f1: The highest F1.
        precision_at_best_f1: Precision at the threshold of the best F1.
        recall_at_best_f1: Recall at the threshold of the best F1.
    """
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
    """Return the average precision of one query's search.

    Each threshold's precision is weighted by the recall that the threshold adds to the
    threshold above it. The result is the area under the precision-recall curve.

    Args:
        precision: Precision at each threshold from get_precision_recall (float64 array,
            thresholds).
        recall: Recall at the same thresholds (float64 array, thresholds).

    Returns:
        The average precision (0 to 1).
    """
    # Calculate the recall each threshold adds to the one above it (from 0 at the top)
    added_recall: np.ndarray = np.diff(a=recall, prepend=0)
    # Sum the precision weighted by the added recall
    return float(np.sum(a=added_recall * precision))


def get_class_retrieval(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> dict[str, float]:
    """Return how well a search from one query retrieves the pixels of its class.

    Args:
        similarities: Similarity of each evaluation pixel to the query (float array,
            pixels).
        is_positive: Whether each pixel belongs to the query's class (bool array,
            pixels).
        score_bins: Number of bins from -1 to 1 that the similarities are counted in.

    Returns:
        The scores best_f1, precision_at_best_f1, recall_at_best_f1 and
        average_precision (dict from score name to float).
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
    """Return how well a search from each class query retrieves the query's class.

    The raw unit vectors give the scores of the raw search. A model's approximations of
    the queries and the evaluation pixels give the scores of the model.

    Args:
        class_names: Class of each query (str Series, queries).
        query_vectors: Vector of each query (float32 array, queries × 64).
        evaluation_vectors: Vector of each evaluation pixel (float32 array, pixels ×
            64).
        is_class: Whether each evaluation pixel lies inside the polygons of a class
            (dict from class name to bool array, pixels).
        score_bins: Number of bins from -1 to 1 that the similarities are counted in.

    Returns:
        Table with one row per query and the columns best_f1, precision_at_best_f1,
        recall_at_best_f1 and average_precision (float64).
    """
    answers: list[dict[str, float]] = [
        get_class_retrieval(
            # Similarity of every evaluation pixel to the query (cosine, as both are
            # unit vectors)
            similarities=evaluation_vectors @ query_vector,
            is_positive=is_class[class_name],
            score_bins=score_bins,
        )
        for class_name, query_vector in zip(class_names, query_vectors, strict=True)
    ]
    return pd.DataFrame(data=answers)


# APPROXIMATION ERROR
def get_rarity_bands(rarity: np.ndarray, band_percentiles: list[float]) -> np.ndarray:
    """Return the rarity band of each pixel.

    A pixel whose rarity lies exactly on an inner edge belongs to the band above the
    edge.

    Args:
        rarity: Rarity of each pixel (float array, pixels).
        band_percentiles: Edges of the bands as percentiles of these rarities from 0 to
            100 (list of floats).

    Returns:
        Band name of each pixel (str array, pixels).
    """
    names: np.ndarray = np.array(
        object=[f"{low:g}-{high:g}" for low, high in pairwise(band_percentiles)]
    )
    # Calculate the inner band edges (the first and last percentiles are the minimum
    # and maximum)
    edges: np.ndarray = np.percentile(a=rarity, q=band_percentiles[1:-1])
    # Count the edges at or below each rarity, which gives the index of its band
    return names[np.searchsorted(a=edges, v=rarity, side="right")]


def get_approximation_errors(
    vectors: np.ndarray, approximations: np.ndarray, bands: np.ndarray
) -> pd.Series:
    """Return the mean approximation error of the pixels in each rarity band.

    Args:
        vectors: Unit vectors of the pixels (float32 array, pixels × 64).
        approximations: Approximation of each pixel (float32 array, pixels × 64).
        bands: Rarity band of each pixel from get_rarity_bands (str array, pixels).

    Returns:
        Mean approximation error of each band (float Series indexed by band name).
    """
    # Calculate each pixel's error from the cosine similarity (row-wise inner product)
    pixel_errors: np.ndarray = 1 - np.sum(a=vectors * approximations, axis=1)
    # Average the errors of each band's pixels
    return pd.Series(data=pixel_errors).groupby(by=bands).mean()


def get_relative_error(
    approximation_errors: pd.Series, scan_errors: pd.Series
) -> float:
    """Return a codebook's relative error.

    Every rarity band counts with the same weight.

    Args:
        approximation_errors: The codebook's mean approximation error in each rarity
            band (float Series indexed by band name).
        scan_errors: The scan codebook's mean approximation error in each rarity band
            (float Series indexed by band name).

    Returns:
        The relative error (lower is better).
    """
    return float((approximation_errors / scan_errors).mean())


# WINNER
def get_best_model(runs: pd.DataFrame) -> pd.Series:
    """Choose the winner among the runs.

    Args:
        runs: The runs table (table with one row per run and among others the columns
            run (str) and relative_approximation_error (float64)).

    Returns:
        The winner's row of the runs table (Series indexed by column name).
    """
    # argmin gives the position of the first lowest error
    return runs.iloc[int(runs["relative_approximation_error"].to_numpy().argmin())]


# CLASS RETRIEVAL SCORE
def get_class_ratios(class_scores: pd.DataFrame) -> pd.Series:
    """Return how well the model finds each class compared with the raw search.

    A class's ratio is the model's mean best F1 over the class's queries divided by the
    raw search's mean best F1. A ratio above 1 is capped at 1.

    Args:
        class_scores: Table with one row per class query and at least the columns
            class_name (str), raw_best_f1 and model_best_f1 (float64).

    Returns:
        Ratio of each class from 0 to 1 (float Series indexed by class name).
    """
    # Average the best F1 of the raw search and of the model over each class's queries
    class_means: pd.DataFrame = class_scores.groupby(by="class_name")[
        ["raw_best_f1", "model_best_f1"]
    ].mean()
    # Divide the model's by the raw search's, capped at 1
    return (class_means["model_best_f1"] / class_means["raw_best_f1"]).clip(upper=1)


def get_class_retrieval_score(class_scores: pd.DataFrame) -> float:
    """Return the class retrieval score C of a model.

    Args:
        class_scores: Table with one row per class query and at least the columns
            class_name (str), raw_best_f1 and model_best_f1 (float64).

    Returns:
        C from 0 to 1.
    """
    return float(get_class_ratios(class_scores=class_scores).mean())


def get_class_retrieval_interval(
    class_scores: pd.DataFrame,
    resamples: int,
    confidence: float,
    rng: np.random.Generator,
) -> tuple[float, float]:
    """Return the range that C would likely fall in if other queries had been drawn.

    Each resample draws the queries of every class again with replacement and keeps each
    class's number of queries. The interval holds the middle share of the resampled
    scores that the confidence asks for (a bootstrap confidence interval).

    Args:
        class_scores: Table with one row per class query and at least the columns
            class_name (str), raw_best_f1 and model_best_f1 (float64).
        resamples: Number of resamples.
        confidence: Share of the resampled scores inside the interval (0 to 1).
        rng: Random generator that draws the resamples (numpy Generator).

    Returns:
        class_retrieval_low: Lower end of the interval.
        class_retrieval_high: Upper end of the interval.
    """
    # Calculate C on resamples that draw each class's queries again with replacement
    resampled_scores: list[float] = [
        get_class_retrieval_score(
            class_scores=class_scores.groupby(by="class_name").sample(
                frac=1, replace=True, random_state=rng
            )
        )
        for _ in range(resamples)
    ]
    # Keep the middle share of the resampled scores that the confidence level sets
    tail_percent: float = (1 - confidence) / 2 * 100
    low, high = np.percentile(a=resampled_scores, q=[tail_percent, 100 - tail_percent])
    return float(low), float(high)

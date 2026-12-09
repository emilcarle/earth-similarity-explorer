"""Scores of how faithfully a codebook stands in for the raw embeddings and of classes.

get_approximation_errors and get_relative_error measure how far the approximations of
the evaluation pixels lie from the pixels in each rarity band. get_explained_variance
gives the share of the pixels' variance that the approximations explain. get_best_model
chooses the winner among the runs of a sweep. get_class_quality and
fit_probability_curve measure how well a search ranks the evaluation pixels of a class
above the others. get_overlap_shares and get_class_retrieval_interval compare the raw
search with the codebook search.

Terms:
    rarity band: The pixels whose rarity lies between two percentiles of the rarity. The
        band's name joins the two percentiles with a hyphen.
    approximation error: 1 minus the cosine similarity of a pixel and its approximation.
        It runs from 0 for the same direction to 2 for opposite directions.
    explained variance: 1 minus the summed squared distances of the pixels from their
        approximations divided by the summed squared distances of the pixels from their
        mean.
    relative error: The mean over the rarity bands of a codebook's approximation error
        divided by the scan codebook's approximation error in the same band. A relative
        error below 1 means that the codebook approximates better than the scan
        codebook.
    winner: The run with the lowest relative error. Of several tied runs, the first
        listed wins.
    threshold: The lowest score that a search retrieves. A search retrieves the pixels
        whose score is at least the threshold.
    best F1: The highest F1 of a search over all its thresholds. F1 is the harmonic
        mean of precision (the share of the retrieved pixels that belong to the class)
        and recall (the share of the class's pixels that the search retrieves).
    probability curve: The probability that a pixel belongs to a class at each score.
        It never falls as the score rises. Between two of the curve's scores it changes
        linearly, and outside them it stays at the nearer end's probability.
    raw search: A search that ranks the pixels by their own unit vectors.
    codebook search: A search that ranks the pixels by their approximations.
    overlap shares: How the pixels that the raw search or the codebook search retrieves
        split up. The same share holds the pixels that both searches retrieve, the raw
        share those that only the raw search retrieves and the codebook share those
        that only the codebook search retrieves.
    class retrieval ratio: The best F1 of the codebook search for a class divided by
        the best F1 of the raw search for the same class. A ratio above 1 is capped at
        1.
    class retrieval score C: The mean of the class retrieval ratios over the classes of
        a label set. A score of 1 means that the codebook search finds every class as
        well as the raw search.

Terms of the codebook are defined in pipeline.codebook, those of the sampling in
pipeline.stages.sampling and those of the sweep in pipeline.stages.training.
"""

from itertools import pairwise

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import precision_recall_curve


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


def get_explained_variance(vectors: np.ndarray, approximations: np.ndarray) -> float:
    """Return the share of the pixels' variance that their approximations explain.

    Args:
        vectors: Unit vectors of the pixels (float32 array, pixels × 64).
        approximations: Approximation of each pixel (float32 array, pixels × 64).

    Returns:
        The explained variance (1 for exact approximations).
    """
    # Sum the squared distances of the pixels from their approximations (in float64)
    residual: float = float(
        np.sum(a=np.square(vectors - approximations), dtype=np.float64)
    )
    # Sum the squared distances of the pixels from their mean
    total: float = float(
        np.sum(a=np.square(vectors - vectors.mean(axis=0)), dtype=np.float64)
    )
    return 1 - residual / total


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


# CLASS ERROR
def get_class_quality(
    scores: np.ndarray, is_class: np.ndarray
) -> tuple[float, float, float, float]:
    """Find the threshold at which a search finds a class best, and its scores there.

    Args:
        scores: Score of each evaluation pixel in the search (float array, pixels).
        is_class: Whether each pixel belongs to the class (bool array, pixels).

    Returns:
        best_f1: The search's best F1.
        precision: Precision at the threshold of the best F1.
        recall: Recall at the threshold of the best F1.
        threshold: The threshold of the best F1.
    """
    # Calculate precision and recall at every score of a pixel taken as the threshold,
    # from the lowest up. The last pair (precision 1, recall 0) has no threshold
    precision, recall, thresholds = precision_recall_curve(
        y_true=is_class, y_score=scores
    )
    # Calculate the F1 at every threshold. Thresholds above every pixel of the class
    # have a precision and a recall of 0, and get an F1 of 0
    f1: np.ndarray = np.divide(
        2 * precision * recall,
        precision + recall,
        out=np.zeros_like(a=precision),
        where=precision + recall > 0,
    )[:-1]
    # Take the threshold with the highest F1 (the lowest of several tied thresholds)
    best: int = int(np.argmax(a=f1))
    return (
        float(f1[best]),
        float(precision[best]),
        float(recall[best]),
        float(thresholds[best]),
    )


def fit_probability_curve(
    scores: np.ndarray, is_class: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Fit the probability curve of a class to the evaluation pixels' scores.

    Args:
        scores: Score of each evaluation pixel in the class's search (float array,
            pixels).
        is_class: Whether each pixel belongs to the class (bool array, pixels).

    Returns:
        curve_scores: The scores where the curve's slope changes, lowest first (float
            array, points).
        curve_probabilities: The probability at each of those scores (float64 array,
            points).
    """
    # Fit the share of the class's pixels at each score by isotonic regression (the
    # closest curve that never falls)
    regression: IsotonicRegression = IsotonicRegression(
        increasing=True, out_of_bounds="clip"
    ).fit(X=scores, y=is_class)
    return regression.X_thresholds_, regression.y_thresholds_


# RAW AND CODEBOOK SEARCH
def get_overlap_shares(
    raw_retrieved: np.ndarray, codebook_retrieved: np.ndarray
) -> dict[str, float]:
    """Split the pixels that either search retrieves into the overlap shares.

    Args:
        raw_retrieved: Whether the raw search retrieves each pixel (bool array, pixels).
        codebook_retrieved: Whether the codebook search retrieves each pixel (bool
            array, pixels).

    Returns:
        The overlap shares as a dict with the keys same_share, raw_only_share and
        codebook_only_share.
    """
    # Count the pixels that at least one of the searches retrieves
    either: int = int((raw_retrieved | codebook_retrieved).sum())
    return {
        "same_share": float((raw_retrieved & codebook_retrieved).sum() / either),
        "raw_only_share": float((raw_retrieved & ~codebook_retrieved).sum() / either),
        "codebook_only_share": float(
            (codebook_retrieved & ~raw_retrieved).sum() / either
        ),
    }


def get_class_retrieval_interval(
    class_retrieval_ratios: np.ndarray,
    resamples: int,
    confidence: float,
    rng: np.random.Generator,
) -> tuple[float, float]:
    """Return the range that C would likely fall in if other classes had been mapped.

    Each resample draws as many classes as the label set has, with replacement. The
    interval holds the middle share of the resampled scores that the confidence asks for
    (a bootstrap confidence interval).

    Args:
        class_retrieval_ratios: Class retrieval ratio of each class in one label set
            (float array, classes).
        resamples: Number of resamples.
        confidence: Share of the resampled scores inside the interval (0 to 1).
        rng: Random generator that draws the resamples (numpy Generator).

    Returns:
        class_retrieval_low: Lower end of the interval.
        class_retrieval_high: Upper end of the interval.
    """
    # Draw the classes again with replacement and average the ratios of each resample
    # (resamples × classes)
    resampled_scores: np.ndarray = rng.choice(
        a=class_retrieval_ratios,
        size=(resamples, len(class_retrieval_ratios)),
    ).mean(axis=1)
    # Keep the middle share of the resampled scores that the confidence sets
    tail_percent: float = (1 - confidence) / 2 * 100
    low, high = np.percentile(a=resampled_scores, q=[tail_percent, 100 - tail_percent])
    return float(low), float(high)

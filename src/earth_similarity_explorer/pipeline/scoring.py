"""Scores of how faithfully a codebook stands in for the raw embeddings.

get_approximation_errors and get_relative_error measure how far the approximations of
the evaluation pixels lie from the pixels in each rarity band. get_best_model chooses
the winner among the runs of a sweep.

Terms:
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

Terms of the codebook are defined in pipeline.codebook, those of the sampling in
pipeline.stages.sampling and those of the sweep in pipeline.stages.training.
"""

from itertools import pairwise

import numpy as np
import pandas as pd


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

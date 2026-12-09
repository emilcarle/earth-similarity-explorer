"""The 3D point cloud of a selection from a PCA of its pixels.

The cloud axes are fitted to the selection's code pairs, and each pair counts by its
pixels. Every code then gets a cloud position. The web page places each pixel at the sum
of its two codes' positions.

Terms:
    cloud axes: The three principal axes of the selected pixels. Each pixel enters as
        its stage-1 mean plus its stage-2 code without scaling to unit length. The axes
        are unit vectors in the 64 embedding dimensions. The first axis explains the
        most variance.
    cloud position: A code's coordinates along the three cloud axes divided by the
        cloud's radius. The radius is chosen so that nearly all selected pixels lie
        within ±1. A stage-1 code's position is the offset of its mean from the cloud's
        centre. A stage-2 code's position is the code itself measured along the axes. A
        pixel's position is the sum of its two codes' positions.

Terms of the codebook are defined in pipeline.codebook, those of the release in shared
and those of the selection in api.selection.
"""

from dataclasses import dataclass

import numpy as np

from earth_similarity_explorer.settings import (
    CLOUD_FIT_SAMPLE_SIZE,
    CLOUD_FIT_SEED,
    CLOUD_RADIUS_PERCENTILE,
    POSITION_DTYPE,
)


@dataclass(frozen=True)
class CodePairs:
    """The different code pairs among a selection's pixels and their pixel counts.

    The pairs are sorted by stage-1 code and then by stage-2 code.

    Attributes:
        stage1_codes: Stage-1 code of each pair (int64 array, pairs).
        stage2_codes: Stage-2 code of each pair (int64 array, pairs).
        pixel_counts: Number of selected pixels that have each pair (int64 array,
            pairs).
    """

    stage1_codes: np.ndarray
    stage2_codes: np.ndarray
    pixel_counts: np.ndarray


@dataclass(frozen=True)
class PCA:
    """The cloud axes of a selection's pixels and the cloud's centre.

    Attributes:
        mean: Centre of the cloud as the mean of the selected pixels (float64 array,
            64).
        axes: The cloud axes as unit vectors in rows (float64 array, 3 × 64).
        explained_variance: Share of the total variance along each axis (float64 array,
            3).
    """

    mean: np.ndarray
    axes: np.ndarray
    explained_variance: np.ndarray


# CODE PAIRS
def count_code_pairs(
    stage1_codes: np.ndarray,
    stage2_codes: np.ndarray,
    pixel_counts: np.ndarray,
    stage2_count: int,
) -> CodePairs:
    """Count the selected pixels of each different pair of stage-1 and stage-2 code.

    Each row stands for one or more selected pixels that share both codes. A row can be
    a single pixel or a group of counted pixels.

    Args:
        stage1_codes: Stage-1 code of each row (uint32 array, rows).
        stage2_codes: Stage-2 code of each row (uint32 array, rows).
        pixel_counts: Number of selected pixels in each row (int64 array, rows).
        stage2_count: Number of stage-2 codes (K2).

    Returns:
        The different code pairs and their pixel counts (CodePairs).
    """
    # Number each pair as one integer (stage-1 code × K2 + stage-2 code), since finding
    # single numbers is much faster than finding rows of two
    pair_ids, pair_of_row = np.unique(
        ar=stage1_codes.astype(dtype=np.int64) * stage2_count + stage2_codes,
        return_inverse=True,
    )
    # Sum the pixels of the rows of each pair (float64 sums, exact for whole numbers)
    pair_pixel_counts: np.ndarray = np.bincount(pair_of_row, weights=pixel_counts)
    # Split each number back into its two codes
    return CodePairs(
        stage1_codes=pair_ids // stage2_count,
        stage2_codes=pair_ids % stage2_count,
        pixel_counts=pair_pixel_counts.astype(dtype=np.int64),
    )


# PCA
def get_cloud_axes(
    covariance: np.ndarray, reference_axes: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """Find the three principal axes of a covariance and the variance along each.

    The sign of each axis is set in one of two ways. With reference axes, each axis
    points the same way as the reference axis of the same rank. Without them, the
    largest component of each axis is positive.

    Args:
        covariance: Covariance between the bands of some pixels (float64 array, 64 ×
            64).
        reference_axes: Axes for the found axes to point along (float64 array, 3 × 64).
            None leaves the sign of each axis to its largest component.

    Returns:
        axes: The three principal axes as unit vectors in rows, the largest first
            (float64 array, 3 × 64).
        explained_variance: Share of the total variance along each axis (float64 array,
            3).
    """
    # Calculate the eigenvectors and their variances
    variances, eigenvectors = np.linalg.eigh(a=covariance)
    # Keep the three eigenvectors with the highest variance
    axes: np.ndarray = eigenvectors[:, :-4:-1].T
    # Calculate the explained variance captured by the first three principal components
    explained_variance: np.ndarray = variances[:-4:-1] / variances.sum()

    # Without reference axes, the largest value of each axis sets its positive direction
    if reference_axes is None:
        signed_by: np.ndarray = axes[np.arange(3), np.argmax(a=np.abs(axes), axis=1)]
    # With reference axes, follow their orientation, so the clouds of different
    # selections don't appear mirrored
    else:
        signed_by = np.vecdot(axes, reference_axes)
    # Multiply each axis whose chosen value is negative by −1 to flip it
    signs: np.ndarray = np.where(signed_by < 0, -1.0, 1.0)
    return axes * signs[:, None], explained_variance


def fit_pca(
    stage1_means: np.ndarray,
    stage2_codes: np.ndarray,
    pairs: CodePairs,
    reference_axes: np.ndarray | None = None,
) -> PCA:
    """Fit the cloud axes and the cloud's centre to a selection's code pairs.

    Each code pair counts by its number of pixels. For a selection of more than
    CLOUD_FIT_SAMPLE_SIZE pixels, the fit uses a random sample of that many pixels drawn
    with a fixed seed. Each drawn pair then counts by its number of draws. The axes are
    signed as get_cloud_axes describes.

    Args:
        stage1_means: Stage-1 means (float32 array, K1 × 64).
        stage2_codes: Stage-2 codes (float32 array, K2 × 64).
        pairs: The selection's code pairs and their pixel counts (CodePairs).
        reference_axes: Axes for the fitted axes to point along (float64 array, 3 × 64).
            None leaves the sign of each axis to its largest component.

    Returns:
        The cloud axes, the cloud's centre and the explained variance (PCA).
    """
    # Fit on every pair, weighted by its pixels, when the selection has at most
    # CLOUD_FIT_SAMPLE_SIZE pixels
    if pairs.pixel_counts.sum() <= CLOUD_FIT_SAMPLE_SIZE:
        sample: np.ndarray = np.arange(len(pairs.pixel_counts))
        weights: np.ndarray = pairs.pixel_counts
    # Otherwise draw CLOUD_FIT_SAMPLE_SIZE pixels (fixed seed, so the same selection
    # always gets the same axes) and weight each drawn pair by its draws
    # Drawing pairs by their pixels keeps the weight of the few pairs that hold most
    # pixels of a uniform cover like water, which a draw of pairs would miss by chance
    else:
        rng: np.random.Generator = np.random.default_rng(seed=CLOUD_FIT_SEED)
        drawn_pairs: np.ndarray = rng.choice(
            a=len(pairs.pixel_counts),
            size=CLOUD_FIT_SAMPLE_SIZE,
            p=pairs.pixel_counts / pairs.pixel_counts.sum(),
        )
        sample, weights = np.unique(ar=drawn_pairs, return_counts=True)
    # Build the approximations of the sampled pairs (stage-1 mean plus stage-2 code,
    # N × 64) only for the sample, since all pairs of the whole area take 160 MB
    vectors: np.ndarray = (
        stage1_means[pairs.stage1_codes[sample]]
        + stage2_codes[pairs.stage2_codes[sample]]
    )
    # Calculate the weighted mean (by pixel count) for each band (64)
    # The mean vector is the centre of the cloud
    mean: np.ndarray = np.average(a=vectors, axis=0, weights=weights)
    # Calculate the weighted covariance (by pixel count) between the bands (64 × 64)
    covariance: np.ndarray = np.cov(
        m=vectors, rowvar=False, aweights=weights, bias=True
    )
    # Find the three principal axes, signed along the reference axes if there are any
    axes, explained_variance = get_cloud_axes(
        covariance=covariance, reference_axes=reference_axes
    )
    return PCA(mean=mean, axes=axes, explained_variance=explained_variance)


# POSITIONS
def get_cloud_positions(
    pca: PCA, stage1_means: np.ndarray, stage2_codes: np.ndarray, pairs: CodePairs
) -> np.ndarray:
    """Return the cloud position of every stage-1 code and then of every stage-2 code.

    The cloud's radius is the CLOUD_RADIUS_PERCENTILE percentile of the selected pixels'
    coordinates on all three axes.

    Args:
        pca: The selection's cloud axes and the cloud's centre (PCA).
        stage1_means: Stage-1 means (float32 array, K1 × 64).
        stage2_codes: Stage-2 codes (float32 array, K2 × 64).
        pairs: The selection's code pairs and their pixel counts (CodePairs).

    Returns:
        Cloud position of each code (float16 array, (K1 + K2) × 3).
    """
    # Place the stage-1 means by their offset from the cloud's centre along each axis
    # (K1 × 3)
    stage1_positions: np.ndarray = (stage1_means - pca.mean) @ pca.axes.T
    # Place the stage-2 codes along each axis without the centre (K2 × 3), since a
    # pixel's approximation is the sum of its two codes and the centre is subtracted
    # once
    stage2_positions: np.ndarray = stage2_codes @ pca.axes.T
    # Calculate the position of every selected pixel, each pair's position repeated once
    # per pixel (pixels × 3)
    # A plain percentile over the pixels takes 8 ms for the whole area, a percentile
    # over the pairs weighted by their pixels 150 ms
    pixel_positions: np.ndarray = np.repeat(
        a=stage1_positions[pairs.stage1_codes] + stage2_positions[pairs.stage2_codes],
        repeats=pairs.pixel_counts,
        axis=0,
    )
    # Calculate the cloud's radius as the CLOUD_RADIUS_PERCENTILE of the pixels'
    # coordinates on all three axes
    # One radius for all axes keeps the cloud's proportions, and a percentile keeps a
    # few outliers from squeezing the rest of the cloud together
    radius: float = float(
        np.percentile(a=np.abs(pixel_positions), q=CLOUD_RADIUS_PERCENTILE)
    )
    # Divide every code's position by the radius ((K1 + K2) × 3, 16-bit floats)
    positions: np.ndarray = np.concatenate([stage1_positions, stage2_positions])
    return (positions / radius).astype(dtype=POSITION_DTYPE)

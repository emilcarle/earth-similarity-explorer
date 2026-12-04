"""Creation of the 3D PCA point cloud of a selection."""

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
    """Every pair of stage-1 and stage-2 code among a selection's pixels and their pixel counts."""

    stage1_codes: np.ndarray
    stage2_codes: np.ndarray
    pixel_counts: np.ndarray


@dataclass(frozen=True)
class PCA:
    """Three principal axes of a selection's pixels."""

    # Weighted mean vector (the centre of the cloud)
    mean: np.ndarray
    # The axes as unit vectors, one per row (3 × 64)
    axes: np.ndarray
    # Share of the total variance along each axis (3)
    explained_variance: np.ndarray


# CODE PAIRS
def count_code_pairs(
    stage1_codes: np.ndarray, stage2_codes: np.ndarray, stage2_count: int
) -> CodePairs:
    """Count the selected pixels per unique pair of stage-1 and stage-2 code."""
    # Number each pair as one integer (stage-1 code × K2 + stage-2 code), since counting
    # single numbers is much faster than counting rows of two
    pair_ids, pixel_counts = np.unique(
        ar=stage1_codes.astype(dtype=np.int64) * stage2_count + stage2_codes,
        return_counts=True,
    )
    # Split each number back into its two codes
    return CodePairs(
        stage1_codes=pair_ids // stage2_count,
        stage2_codes=pair_ids % stage2_count,
        pixel_counts=pixel_counts,
    )


# PCA
def fit_pca(
    stage1_means: np.ndarray,
    stage2_codes: np.ndarray,
    pairs: CodePairs,
    reference_axes: np.ndarray | None = None,
) -> PCA:
    """Fit the three principal axes of a selection's pixels from its code pairs, each pair weighted by its pixels, or from a random sample of the pixels of a large selection.

    If reference_axes (3 × 64, the global axes) is supplied each axis is flipped
    to point the same way as the reference axis of the same rank.
    Without them each axis is flipped so that its largest component is positive.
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
    return PCA(
        mean=mean, axes=axes * signs[:, None], explained_variance=explained_variance
    )


# POSITIONS
def get_cloud_positions(
    pca: PCA, stage1_means: np.ndarray, stage2_codes: np.ndarray, pairs: CodePairs
) -> np.ndarray:
    """Return the cloud position of every stage-1 code and then every stage-2 code, scaled so that nearly all selected pixels lie within ±1 on each axis.

    A pixel's position is the sum of its stage-1 code's and its stage-2 code's position.
    """
    # Place the stage-1 means by their offset from the cloud's centre along each axis
    # (K1 × 3)
    stage1_positions: np.ndarray = (stage1_means - pca.mean) @ pca.axes.T
    # Place the stage-2 codes along each axis without the centre (K2 × 3), since a
    # pixel's approximation is the sum of its two codes and the centre is subtracted once
    stage2_positions: np.ndarray = stage2_codes @ pca.axes.T
    # Calculate the position of every selected pixel, each pair's position repeated once
    # per pixel (pixels × 3, at most 24 MB within the selection budget)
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

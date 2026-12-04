"""Compute the share of an area that a similarity threshold highlights, and the natural breaks of a search."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks

from earth_similarity_explorer.api.tiles import (
    decode_inverse_lengths,
    read_code_tile,
    split_code_ids,
)
from earth_similarity_explorer.settings import (
    NO_SEGMENT_ID,
    SLIDER_BEND_MIN_CURVATURE,
    SLIDER_BEND_SMOOTHING_BINS,
    SLIDER_BREAK_BINS,
    SLIDER_BREAK_MAX_SHARE,
    SLIDER_BREAK_MIN_GAP,
    SLIDER_HISTOGRAM_BINS,
    SLIDER_MAX_TILE_PIXELS,
    SLIDER_MIN_SHARE,
    SLIDER_STEPS_PER_DECADE,
    SLIDER_VALLEY_MIN_DEPTH,
    SLIDER_VALLEY_SMOOTHING_BINS,
)
from earth_similarity_explorer.shared import ReleaseMetadata


@dataclass(frozen=True)
class PixelCounts:
    """Every combination of stage-1 code, stage-2 code and inverse length and their pixel counts."""

    stage1_codes: np.ndarray
    stage2_codes: np.ndarray
    inverse_lengths: np.ndarray
    pixel_counts: np.ndarray


def choose_slider_level(metadata: ReleaseMetadata) -> int:
    """Return the finest pyramid level whose code tiles hold at most SLIDER_MAX_TILE_PIXELS pixels."""
    for level, tiles in enumerate(metadata.tiles):
        # Count every pixel of the level's tiles, also those outside the area, since the
        # area's own pixels are known only once the tiles are read
        if len(tiles) * metadata.tile_size_px**2 <= SLIDER_MAX_TILE_PIXELS:
            return level
    # The coarsest level holds the whole raster in one tile, so it is within the budget
    # unless SLIDER_MAX_TILE_PIXELS is set below one tile's pixels
    return len(metadata.tiles) - 1


def count_code_combinations(
    release_dir: Path, metadata: ReleaseMetadata, level: int
) -> PixelCounts:
    """Count the pixels of the area with each combination of codes and inverse length."""
    tile_keys: list[np.ndarray] = []
    for col, row in metadata.tiles[level]:
        packed_ids, inverse_length_bytes = read_code_tile(
            release_dir=release_dir, level=level, col=col, row=row
        )
        # Keep the pixels of the area
        is_in_area: np.ndarray = packed_ids != NO_SEGMENT_ID
        # Join each pixel's packed ID (24 bits) and inverse length byte (8 bits) into one
        # 32-bit key, since counting single numbers is 30 times faster than counting pairs
        tile_keys.append(packed_ids[is_in_area] << 8 | inverse_length_bytes[is_in_area])
    # Count the pixels with each key
    keys, pixel_counts = np.unique(
        ar=np.concatenate(tile_keys, dtype=np.uint32), return_counts=True
    )
    # Split the keys back into the two codes and the inverse length
    stage1_codes, stage2_codes = split_code_ids(
        packed_ids=keys >> 8, stage2_bits=metadata.stage2_bits
    )
    return PixelCounts(
        stage1_codes=stage1_codes,
        stage2_codes=stage2_codes,
        inverse_lengths=decode_inverse_lengths(
            inverse_length_bytes=keys & 255, metadata=metadata
        ),
        pixel_counts=pixel_counts,
    )


def get_similarity_histogram(
    similarities: np.ndarray, pixel_counts: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Return how many of the area's pixels lie in each narrow bin of similarity to the query, and the bins' edges, from the least similar bin up."""
    # Count the pixels of each combination of codes and inverse length in its bin
    return np.histogram(
        a=similarities, bins=SLIDER_HISTOGRAM_BINS, weights=pixel_counts
    )


def get_slider_thresholds(
    bin_pixels: np.ndarray, bin_edges: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Return for each slider position the strictest similarity threshold that highlights at least the position's share of the area."""
    # The share each position stands for, from the whole area down to SLIDER_MIN_SHARE in
    # equal steps on a log scale (401 positions)
    step_count: int = round(-np.log10(SLIDER_MIN_SHARE) * SLIDER_STEPS_PER_DECADE)
    position_shares: np.ndarray = np.logspace(
        start=0, stop=np.log10(SLIDER_MIN_SHARE), num=step_count + 1
    )
    # Calculate the share of the area at or above each bin's lower edge, from the most
    # similar bin down, so the shares grow
    shares_from_top: np.ndarray = np.cumsum(a=bin_pixels[::-1]) / bin_pixels.sum()
    lower_edges_from_top: np.ndarray = bin_edges[:-1][::-1]
    # Find for each position the first bin from the top whose lower edge highlights at
    # least the position's share
    bins_reached: np.ndarray = np.searchsorted(a=shares_from_top, v=position_shares)
    return lower_edges_from_top[bins_reached], shares_from_top[bins_reached]


# NATURAL BREAKS
def get_break_positions(
    merged_pixels: np.ndarray, break_bins: np.ndarray
) -> np.ndarray:
    """Return the slider position of the break at each merged bin, in the order given, for the breaks within the slider's shares up to SLIDER_BREAK_MAX_SHARE."""
    # Calculate the share of the area at or above each break's bin
    break_shares: np.ndarray = (
        np.cumsum(a=merged_pixels[::-1])[::-1][break_bins] / merged_pixels.sum()
    )
    # Keep the breaks within the slider's shares, up to SLIDER_BREAK_MAX_SHARE, and give
    # each the position of its share on the slider's log scale
    is_kept: np.ndarray = (break_shares >= SLIDER_MIN_SHARE) & (
        break_shares <= SLIDER_BREAK_MAX_SHARE
    )
    return np.round(-np.log10(break_shares[is_kept]) * SLIDER_STEPS_PER_DECADE).astype(
        int
    )


def find_valley_breaks(bin_pixels: np.ndarray) -> np.ndarray:
    """Return the slider positions of the valleys in the search's similarities, where few pixels lie between more on both sides, deepest first."""
    # Merge the narrow bins into wider ones (SLIDER_BREAK_BINS)
    merged_pixels: np.ndarray = bin_pixels.reshape(SLIDER_BREAK_BINS, -1).sum(axis=1)
    # Count the pixels of each bin in factors of ten (plus one, so an empty bin is 0)
    # and smooth them
    smoothed_log_pixels: np.ndarray = gaussian_filter1d(
        input=np.log10(1 + merged_pixels), sigma=SLIDER_VALLEY_SMOOTHING_BINS
    )
    # Find the valleys at least SLIDER_VALLEY_MIN_DEPTH below the lower peak beside them,
    # as the peaks of the negated counts, and order them deepest first
    valley_bins, valley_properties = find_peaks(
        x=-smoothed_log_pixels, prominence=SLIDER_VALLEY_MIN_DEPTH
    )
    return get_break_positions(
        merged_pixels=merged_pixels,
        break_bins=valley_bins[np.argsort(-valley_properties["prominences"])],
    )


def find_bend_breaks(bin_pixels: np.ndarray) -> np.ndarray:
    """Return the slider positions where the search's pixels counted by similarity stop falling, as a small group of similar pixels stands out of the many less similar ones, sharpest bend first."""
    # Merge the narrow bins into wider ones (SLIDER_BREAK_BINS)
    merged_pixels: np.ndarray = bin_pixels.reshape(SLIDER_BREAK_BINS, -1).sum(axis=1)
    # Calculate the curvature of the pixel counts in factors of ten (plus one, so an empty
    # bin is 0), as the second derivative of the counts smoothed with a Gaussian (per bin²)
    curvature: np.ndarray = gaussian_filter1d(
        input=np.log10(1 + merged_pixels), sigma=SLIDER_BEND_SMOOTHING_BINS, order=2
    )
    # Find the upward bends of at least SLIDER_BEND_MIN_CURVATURE, as the peaks of the
    # curvature, and order them sharpest first
    bend_bins, bend_properties = find_peaks(
        x=curvature, height=SLIDER_BEND_MIN_CURVATURE
    )
    return get_break_positions(
        merged_pixels=merged_pixels,
        break_bins=bend_bins[np.argsort(-bend_properties["peak_heights"])],
    )


def space_slider_breaks(break_positions: np.ndarray) -> np.ndarray:
    """Return the breaks that lie at least SLIDER_BREAK_MIN_GAP positions from every break before them in the list, so marks on the slider don't overlap, from the least similar break up."""
    spaced_positions: list[int] = []
    for position in break_positions:
        # Keep a break only if no break kept before it lies too close
        if all(
            abs(position - kept) >= SLIDER_BREAK_MIN_GAP for kept in spaced_positions
        ):
            spaced_positions.append(int(position))
    return np.sort(np.array(object=spaced_positions, dtype=int))


def get_slider_breaks(bin_pixels: np.ndarray) -> np.ndarray:
    """Return the slider positions of the search's natural breaks, its valleys and its bends, at least SLIDER_BREAK_MIN_GAP positions apart, from the least similar break up."""
    # Put the valleys first, so a valley wins over a bend near it
    return space_slider_breaks(
        break_positions=np.concatenate(
            [
                find_valley_breaks(bin_pixels=bin_pixels),
                find_bend_breaks(bin_pixels=bin_pixels),
            ]
        )
    )


def get_combination_similarities(
    combinations: PixelCounts, stage1_scores: np.ndarray, stage2_scores: np.ndarray
) -> np.ndarray:
    """Return how similar the pixels of each combination of codes and inverse length are to the query."""
    # Add the scores of the two codes and multiply by the inverse length
    return (
        stage1_scores[combinations.stage1_codes]
        + stage2_scores[combinations.stage2_codes]
    ) * combinations.inverse_lengths

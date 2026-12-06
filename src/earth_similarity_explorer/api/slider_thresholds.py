"""Thresholds of the similarity slider and the natural breaks of a search.

The area's pixels are counted once per combination of codes and inverse length. For each
search, the similarities of these combinations give a histogram of the area's pixels by
similarity. This histogram gives the threshold at every slider position and the search's
natural breaks.

Terms:
    slider position: One step of the similarity slider. Position 0 stands for the whole
        area. Each higher position stands for a smaller share, down to SLIDER_MIN_SHARE
        in SLIDER_STEPS_PER_DECADE steps per factor of ten.
    share: Fraction of the area's pixels (0 to 1).
    bin: Narrow range of similarity in the histogram of a search. Arrays with one value
        per bin run from the least similar bin up.
    threshold: Similarity at or above which a pixel is highlighted.
    natural break: Slider position of a valley or a bend in the histogram of the area's
        pixels by similarity to the query. The slider marks each natural break.
    valley: Range of similarities with few pixels between more pixels on both sides. A
        valley lies at least SLIDER_VALLEY_MIN_DEPTH factors of ten below the lower peak
        beside it.
    bend: Similarity at which the number of pixels per bin stops falling towards the
        most similar pixels. Above a bend, a small group of similar pixels stands out
        from the many less similar pixels.

Terms of the release are defined in shared and those of the search in api.search.
"""

from dataclasses import dataclass

import numpy as np
from obstore.store import ObjectStore
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks

from earth_similarity_explorer.api.tiles import (
    decode_inverse_lengths,
    read_code_tile,
    split_code_ids,
)
from earth_similarity_explorer.settings import (
    NO_CODE_ID,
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
    """The area's pixels counted per combination of codes and inverse length.

    The combinations are sorted by packed ID and then by inverse length byte.

    Attributes:
        stage1_codes: Stage-1 code of each combination (uint32 array, combinations).
        stage2_codes: Stage-2 code of each combination (uint32 array, combinations).
        inverse_lengths: Inverse length of each combination (float64 array,
            combinations).
        pixel_counts: Number of the area's pixels in each combination (int64 array,
            combinations).
    """

    stage1_codes: np.ndarray
    stage2_codes: np.ndarray
    inverse_lengths: np.ndarray
    pixel_counts: np.ndarray


def choose_slider_level(metadata: ReleaseMetadata) -> int:
    """Return the finest pyramid level whose code tiles fit the slider's pixel budget.

    The budget counts all pixels of a level's tiles, including those outside the area.
    The tiles fit when they hold at most SLIDER_MAX_TILE_PIXELS pixels. If no level
    fits, the function returns the coarsest level.

    Args:
        metadata: Metadata of the release (ReleaseMetadata).

    Returns:
        Pyramid level at which to count the area's pixels.
    """
    for level, tiles in enumerate(metadata.tiles):
        # Count every pixel of the level's tiles, also those outside the area, since the
        # area's own pixels are known only once the tiles are read
        if len(tiles) * metadata.tile_size_px**2 <= SLIDER_MAX_TILE_PIXELS:
            return level
    # The coarsest level holds the whole raster in one tile, so it is within the budget
    # unless SLIDER_MAX_TILE_PIXELS is set below one tile's pixels
    return len(metadata.tiles) - 1


def count_code_combinations(
    release: ObjectStore, metadata: ReleaseMetadata, level: int
) -> PixelCounts:
    """Count the area's pixels in each combination of codes and inverse length.

    Args:
        release: Storage of the area's release folder (obstore ObjectStore).
        metadata: Metadata of the release (ReleaseMetadata).
        level: Pyramid level whose code tiles are read.

    Returns:
        The combinations and their pixel counts (PixelCounts).
    """
    tile_keys: list[np.ndarray] = []
    for col, row in metadata.tiles[level]:
        packed_ids, inverse_length_bytes = read_code_tile(
            release=release, level=level, col=col, row=row
        )
        # Keep the pixels of the area
        is_in_area: np.ndarray = packed_ids != NO_CODE_ID
        # Join each pixel's packed ID and inverse length byte (8 bits) into one key,
        # since counting single numbers is 30 times faster than counting pairs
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
    """Count the area's pixels in narrow bins of similarity to the query.

    The SLIDER_HISTOGRAM_BINS bins span the similarities from the smallest to the
    largest in equal steps.

    Args:
        similarities: Similarity of each combination's pixels to the query (float64
            array, combinations).
        pixel_counts: Number of pixels in each combination (int64 array, combinations).

    Returns:
        bin_pixels: Number of pixels in each bin (int64 array, bins).
        bin_edges: Similarity at the edges of the bins from low to high (float64 array,
            bins + 1).
    """
    # Count the pixels of each combination of codes and inverse length in its bin
    return np.histogram(
        a=similarities, bins=SLIDER_HISTOGRAM_BINS, weights=pixel_counts
    )


def get_slider_thresholds(
    bin_pixels: np.ndarray, bin_edges: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Return the threshold of each slider position and the share that it highlights.

    A position's threshold is the strictest bin edge that highlights at least the
    position's share of the area. The share that the threshold highlights can therefore
    be a little larger than the position's share.

    Args:
        bin_pixels: Number of pixels in each bin (int64 array, bins).
        bin_edges: Similarity at the edges of the bins from low to high (float64 array,
            bins + 1).

    Returns:
        thresholds: Threshold of each slider position from position 0 up (float64 array,
            positions).
        highlighted_shares: Share of the area that each threshold highlights (float64
            array, positions).
    """
    # The share each position stands for, from the whole area down to SLIDER_MIN_SHARE
    # in equal steps on a log scale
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
    """Return the slider position of each break that falls within the slider's range.

    The slider position of a break is the position for the share of the area that lies
    at or above the break's bin. Breaks with a share below SLIDER_MIN_SHARE or above
    SLIDER_BREAK_MAX_SHARE are left out.

    Args:
        merged_pixels: Number of pixels in each merged bin (int64 array,
            SLIDER_BREAK_BINS).
        break_bins: Merged bin of each break (int64 array, breaks).

    Returns:
        Slider position of each kept break in the order of break_bins (int64 array,
        breaks).
    """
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
    """Return the slider positions of the valleys in a search's similarities.

    The function merges the narrow bins into SLIDER_BREAK_BINS wider bins and smooths
    their pixel counts over SLIDER_VALLEY_SMOOTHING_BINS bins before it looks for
    valleys.

    Args:
        bin_pixels: Number of pixels in each bin (int64 array, bins).

    Returns:
        Slider positions of the valleys with the deepest valley first (int64 array,
        valleys).
    """
    # Merge the narrow bins into wider ones (SLIDER_BREAK_BINS)
    merged_pixels: np.ndarray = bin_pixels.reshape(SLIDER_BREAK_BINS, -1).sum(axis=1)
    # Count the pixels of each bin in factors of ten (plus one, so an empty bin is 0)
    # and smooth them
    smoothed_log_pixels: np.ndarray = gaussian_filter1d(
        input=np.log10(1 + merged_pixels), sigma=SLIDER_VALLEY_SMOOTHING_BINS
    )
    # Find the valleys at least SLIDER_VALLEY_MIN_DEPTH below the lower peak beside
    # them, as the peaks of the negated counts, and order them deepest first
    valley_bins, valley_properties = find_peaks(
        x=-smoothed_log_pixels, prominence=SLIDER_VALLEY_MIN_DEPTH
    )
    return get_break_positions(
        merged_pixels=merged_pixels,
        break_bins=valley_bins[np.argsort(-valley_properties["prominences"])],
    )


def find_bend_breaks(bin_pixels: np.ndarray) -> np.ndarray:
    """Return the slider positions of the bends in a search's similarities.

    The function merges the narrow bins into SLIDER_BREAK_BINS wider bins and smooths
    their pixel counts over SLIDER_BEND_SMOOTHING_BINS bins. A bend curves upward by at
    least SLIDER_BEND_MIN_CURVATURE factors of ten per bin squared.

    Args:
        bin_pixels: Number of pixels in each bin (int64 array, bins).

    Returns:
        Slider positions of the bends with the sharpest bend first (int64 array, bends).
    """
    # Merge the narrow bins into wider ones (SLIDER_BREAK_BINS)
    merged_pixels: np.ndarray = bin_pixels.reshape(SLIDER_BREAK_BINS, -1).sum(axis=1)
    # Calculate the curvature of the pixel counts in factors of ten (plus one, so an
    # empty bin is 0), as the second derivative of the counts smoothed with a Gaussian
    # (per bin²)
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
    """Keep the breaks that lie far enough from every break kept before them.

    A break is kept if it lies at least SLIDER_BREAK_MIN_GAP positions from every
    earlier kept break in the list. A break earlier in the list therefore wins over a
    later break near it.

    Args:
        break_positions: Slider positions of the breaks in order of priority (int64
            array, breaks).

    Returns:
        Slider positions of the kept breaks from the least similar break up (int64
        array, breaks).
    """
    spaced_positions: list[int] = []
    for position in break_positions:
        # Keep a break only if no break kept before it lies too close
        if all(
            abs(position - kept) >= SLIDER_BREAK_MIN_GAP for kept in spaced_positions
        ):
            spaced_positions.append(int(position))
    return np.sort(np.array(object=spaced_positions, dtype=int))


def get_slider_breaks(bin_pixels: np.ndarray) -> np.ndarray:
    """Return the slider positions of a search's natural breaks.

    The breaks are the search's valleys and bends at least SLIDER_BREAK_MIN_GAP
    positions apart. A valley wins over a bend near it.

    Args:
        bin_pixels: Number of pixels in each bin (int64 array, bins).

    Returns:
        Slider positions of the natural breaks from the least similar break up (int64
        array, breaks).
    """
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
    """Return the similarity of each combination's pixels to the query.

    Args:
        combinations: The area's pixels counted per combination of codes and inverse
            length (PixelCounts).
        stage1_scores: Score of each stage-1 code (float64 array, K1).
        stage2_scores: Score of each stage-2 code (float64 array, K2).

    Returns:
        Similarity of each combination's pixels to the query (float64 array,
        combinations).
    """
    # Add the scores of the two codes and multiply by the inverse length
    return (
        stage1_scores[combinations.stage1_codes]
        + stage2_scores[combinations.stage2_codes]
    ) * combinations.inverse_lengths


def find_highlighted_combinations(
    combinations: PixelCounts, similarities: np.ndarray, threshold: float
) -> PixelCounts:
    """Return the combinations whose pixels a threshold highlights.

    Args:
        combinations: The area's pixels counted per combination of codes and inverse
            length (PixelCounts).
        similarities: Similarity of each combination's pixels to the query (float64
            array, combinations).
        threshold: Similarity at or above which a pixel is highlighted.

    Returns:
        The highlighted pixels counted per combination (PixelCounts).
    """
    # Keep the combinations whose similarity lies at or above the threshold
    is_highlighted: np.ndarray = similarities >= threshold
    return PixelCounts(
        stage1_codes=combinations.stage1_codes[is_highlighted],
        stage2_codes=combinations.stage2_codes[is_highlighted],
        inverse_lengths=combinations.inverse_lengths[is_highlighted],
        pixel_counts=combinations.pixel_counts[is_highlighted],
    )


def get_combination_code_weights(
    combinations: PixelCounts, stage1_count: int, stage2_count: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the weight of every code in pixels that are counted per combination.

    The weight of a code is the sum of the inverse lengths of all pixels that use this
    code, as in a selection.

    Args:
        combinations: Pixels counted per combination of codes and inverse length
            (PixelCounts).
        stage1_count: Number of stage-1 codes (K1).
        stage2_count: Number of stage-2 codes (K2).

    Returns:
        stage1_weights: Weight of each stage-1 code (float64 array, K1).
        stage2_weights: Weight of each stage-2 code (float64 array, K2).
    """
    # Weigh each combination by its inverse length times its number of pixels
    combination_weights: np.ndarray = (
        combinations.inverse_lengths * combinations.pixel_counts
    )
    # Sum the weights per code of each stage (K1 and K2)
    return (
        np.bincount(
            combinations.stage1_codes,
            weights=combination_weights,
            minlength=stage1_count,
        ),
        np.bincount(
            combinations.stage2_codes,
            weights=combination_weights,
            minlength=stage2_count,
        ),
    )

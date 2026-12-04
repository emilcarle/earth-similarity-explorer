"""Compute the share of an area that a similarity threshold highlights."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np

from earth_similarity_explorer.api.tiles import (
    decode_inverse_lengths,
    read_code_tile,
    split_code_ids,
)
from earth_similarity_explorer.settings import (
    NO_SEGMENT_ID,
    SLIDER_HISTOGRAM_BINS,
    SLIDER_MAX_TILE_PIXELS,
    SLIDER_MIN_SHARE,
    SLIDER_STEPS_PER_DECADE,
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


def get_slider_thresholds(
    similarities: np.ndarray, pixel_counts: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Return for each slider position the strictest similarity threshold that highlights at least the position's share of the area."""
    # The share each position stands for, from the whole area down to SLIDER_MIN_SHARE in
    # equal steps on a log scale (401 positions)
    step_count: int = round(-np.log10(SLIDER_MIN_SHARE) * SLIDER_STEPS_PER_DECADE)
    position_shares: np.ndarray = np.logspace(
        start=0, stop=np.log10(SLIDER_MIN_SHARE), num=step_count + 1
    )
    # Count the area's pixels in narrow bins of similarity (weighted by the pixels of each
    # combination of codes and inverse length)
    bin_pixels, bin_edges = np.histogram(
        a=similarities, bins=SLIDER_HISTOGRAM_BINS, weights=pixel_counts
    )
    # Calculate the share of the area at or above each bin's lower edge, from the most
    # similar bin down, so the shares grow
    shares_from_top: np.ndarray = np.cumsum(a=bin_pixels[::-1]) / pixel_counts.sum()
    lower_edges_from_top: np.ndarray = bin_edges[:-1][::-1]
    # Find for each position the first bin from the top whose lower edge highlights at
    # least the position's share
    bins_reached: np.ndarray = np.searchsorted(a=shares_from_top, v=position_shares)
    return lower_edges_from_top[bins_reached], shares_from_top[bins_reached]


def get_combination_similarities(
    combinations: PixelCounts, stage1_scores: np.ndarray, stage2_scores: np.ndarray
) -> np.ndarray:
    """Return how similar the pixels of each combination of codes and inverse length are to the query."""
    # Add the scores of the two codes and multiply by the inverse length
    return (
        stage1_scores[combinations.stage1_codes]
        + stage2_scores[combinations.stage2_codes]
    ) * combinations.inverse_lengths

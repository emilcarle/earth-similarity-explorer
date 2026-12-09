"""Tests of the slider thresholds and natural breaks (api.slider_thresholds)."""

from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest
from obstore.store import LocalStore

from earth_similarity_explorer.api import slider_thresholds as slider_thresholds_module
from earth_similarity_explorer.api.slider_thresholds import (
    PixelCounts,
    choose_slider_level,
    count_code_combinations,
    find_bend_breaks,
    find_highlighted_combinations,
    find_valley_breaks,
    get_combination_code_weights,
    get_combination_similarities,
    get_similarity_histogram,
    get_slider_thresholds,
    space_slider_breaks,
)
from earth_similarity_explorer.pipeline.stages.release import (
    encode_code_tile,
    pack_code_ids,
)
from earth_similarity_explorer.settings import CODE_TILES_DIR, CODES_NODATA
from earth_similarity_explorer.shared import ReleaseMetadata


# HELPER FUNCTIONS
def build_metadata(tiles: list[list[tuple[int, int]]]) -> ReleaseMetadata:
    """Return the metadata of a raster of 4 × 4 pixels of 10 m in tiles of 2 × 2 pixels.

    The raster has its top-left corner at (0, 20 m) and 3 stage-1 and 2 stage-2 codes.
    Its inverse lengths run from 0.9 to 1.155 so that each inverse length byte adds
    0.001.

    Args:
        tiles: Column and row of each tile that holds pixels of the area for each
            pyramid level from full resolution up (lists of (column, row) tuples).

    Returns:
        The raster's release metadata (ReleaseMetadata).
    """
    return ReleaseMetadata(
        epsg=32632,
        west=0.0,
        north=20.0,
        pixel_size_m=10.0,
        width=4,
        height=4,
        stage1_codes=3,
        stage2_codes=2,
        stage2_bits=1,
        tile_size_px=2,
        tiles=tiles,
        inverse_length_min=0.9,
        inverse_length_max=1.155,
        stage1_score_bound=1.0,
        stage2_score_bound=0.1,
        signature_alpha=0.003,
        size_bytes=1,
    )


# TESTS
@pytest.mark.parametrize(
    argnames=("max_tile_pixels", "expected_level"),
    argvalues=[
        # The full-resolution tiles fit exactly
        (16, 0),
        (15, 1),
        (8, 1),
        (7, 2),
        # Below the coarsest level's single tile the coarsest level is still read
        (3, 2),
    ],
)
def test_slider_level_is_the_finest_whose_tiles_fit_the_budget(
    max_tile_pixels: int, expected_level: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The finest level whose tiles fit the budget is read or else the coarsest."""
    # 4, 2 and 1 tiles of 2 × 2 pixels hold 16, 8 and 4 pixels
    metadata: ReleaseMetadata = build_metadata(
        tiles=[[(0, 0), (1, 0), (0, 1), (1, 1)], [(0, 0), (1, 0)], [(0, 0)]]
    )
    monkeypatch.setattr(
        target=slider_thresholds_module,
        name="SLIDER_MAX_TILE_PIXELS",
        value=max_tile_pixels,
    )

    assert choose_slider_level(metadata=metadata) == expected_level


def test_combinations_count_the_area_pixels_with_each_codes_and_inverse_length(
    tmp_path: Path,
) -> None:
    """Area pixels are counted per stage-1 code, stage-2 code and inverse length."""
    # Codes (2 bands × 2 × 2) and inverse length bytes of two tiles side by side, each
    # with one pixel outside the area. The pair (0, 1) occurs with the bytes 10 and 255,
    # the pair (2, 0) with the byte 10.
    tiles: dict[int, tuple[list[list[list[int]]], list[list[int]]]] = {
        0: ([[[0, 0], [CODES_NODATA, 2]], [[1, 1], [0, 0]]], [[10, 10], [0, 10]]),
        1: ([[[0, 0], [2, CODES_NODATA]], [[1, 1], [0, 0]]], [[10, 255], [10, 0]]),
    }
    level_dir: Path = tmp_path / CODE_TILES_DIR / "0"
    level_dir.mkdir(parents=True)
    for col, (codes, inverse_length_bytes) in tiles.items():
        (level_dir / f"{col}_0.png").write_bytes(
            data=encode_code_tile(
                packed_ids=pack_code_ids(
                    codes=np.array(object=codes, dtype=np.uint16), stage2_bits=1
                ),
                inverse_length_bytes=np.array(
                    object=inverse_length_bytes, dtype=np.uint8
                ),
            )
        )

    combinations: PixelCounts = count_code_combinations(
        release=LocalStore(prefix=tmp_path),
        metadata=build_metadata(tiles=[[(0, 0), (1, 0)]]),
        level=0,
    )

    # (0, 1, 0.91) on 3 pixels, (0, 1, 1.155) on 1 and (2, 0, 0.91) on 2
    np.testing.assert_array_equal(actual=combinations.stage1_codes, desired=[0, 0, 2])
    np.testing.assert_array_equal(actual=combinations.stage2_codes, desired=[1, 1, 0])
    np.testing.assert_allclose(
        actual=combinations.inverse_lengths, desired=[0.91, 1.155, 0.91]
    )
    np.testing.assert_array_equal(actual=combinations.pixel_counts, desired=[3, 1, 2])


def test_slider_thresholds_highlight_the_smallest_share_at_least_each_positions() -> (
    None
):
    """Each threshold highlights the smallest share at or above the position's share."""
    # Four similarities on 5, 195, 1,800 and 8,000 of 10,000 pixels, so 0.05 %, 2 %,
    # 20 % and 100 % of the area lie at or above them
    similarities: np.ndarray = np.array(object=[0.9, 0.5, 0.1, -0.3])
    pixel_counts: np.ndarray = np.array(object=[5, 195, 1_800, 8_000])

    bin_pixels, bin_edges = get_similarity_histogram(
        similarities=similarities, pixel_counts=pixel_counts
    )
    thresholds, highlighted_shares = get_slider_thresholds(
        bin_pixels=bin_pixels, bin_edges=bin_edges
    )

    # Positions 0, 100, 200 and 400 stand for 100 %, 10 %, 1 % and 0.01 %. The 5 most
    # similar pixels share one similarity, so 0.01 % highlights all of them (0.05 %).
    assert len(thresholds) == 401
    np.testing.assert_allclose(
        actual=highlighted_shares[[0, 100, 200, 400]],
        desired=[1.0, 0.2, 0.02, 0.0005],
    )
    # Every threshold highlights exactly the share reported for it
    np.testing.assert_allclose(
        actual=[
            pixel_counts[similarities >= threshold].sum() / pixel_counts.sum()
            for threshold in thresholds
        ],
        desired=highlighted_shares,
    )


@pytest.mark.parametrize(
    argnames=("bulk_pixels", "gap_pixels", "top_pixels", "expected_positions"),
    argvalues=[
        # An empty gap below the top 10 % of the area is a break at position 100
        (12, 0, 4, [100]),
        # A gap with a quarter fewer pixels than the top lies 0.12 factors of ten below
        # it, too shallow for a break
        (12, 3, 4, []),
        # A top below the slider's smallest share (0.001 %) gives no position, and one
        # above the largest share of a break (57 %) is left out
        (40_000, 0, 1, []),
        (1, 0, 4, []),
    ],
)
def test_valley_breaks_are_deep_valleys_within_the_shares_a_break_may_have(
    bulk_pixels: int, gap_pixels: int, top_pixels: int, expected_positions: list[int]
) -> None:
    """A deep valley in the allowed shares is a break at the share above the valley."""
    # 100,000 similarities from 0 to 1 in even steps, the bulk below 0.6, a gap up to
    # 0.8 and the top above, each with its own pixels per similarity
    similarities: np.ndarray = np.linspace(start=0, stop=1, num=100_000, endpoint=False)
    pixel_counts: np.ndarray = np.select(
        condlist=[similarities < 0.6, similarities < 0.8],
        choicelist=[bulk_pixels, gap_pixels],
        default=top_pixels,
    )

    bin_pixels, _ = get_similarity_histogram(
        similarities=similarities, pixel_counts=pixel_counts
    )

    np.testing.assert_array_equal(
        actual=find_valley_breaks(bin_pixels=bin_pixels), desired=expected_positions
    )


@pytest.mark.parametrize(
    argnames=("pixel_counts_by_similarity", "expected_positions"),
    argvalues=[
        # 660 pixels per similarity below 0.6 and a plateau of 10 above, 1 % of the
        # area. The bend lies a few bins into the plateau, 2 positions past 1 %.
        (lambda similarities: np.where(similarities < 0.6, 660, 10), [202]),
        # A straight fall by 4 factors of ten never stops falling
        (lambda similarities: np.round(10 ** (6 - 4 * similarities)), []),
    ],
)
def test_bend_breaks_are_where_the_pixels_stop_falling(
    pixel_counts_by_similarity: Callable[[np.ndarray], np.ndarray],
    expected_positions: list[int],
) -> None:
    """A break lies where the pixel counts stop falling, and a steady fall has none."""
    # 100,000 similarities from 0 to 1 in even steps
    similarities: np.ndarray = np.linspace(start=0, stop=1, num=100_000, endpoint=False)

    bin_pixels, _ = get_similarity_histogram(
        similarities=similarities,
        pixel_counts=pixel_counts_by_similarity(similarities),
    )

    np.testing.assert_array_equal(
        actual=find_bend_breaks(bin_pixels=bin_pixels), desired=expected_positions
    )


def test_breaks_too_close_to_a_stronger_one_are_left_out() -> None:
    """A break within the minimum gap of an earlier listed break is left out."""
    # 105 lies 5 positions from 100 and 92 lies 8 from it, while 130 lies exactly
    # SLIDER_BREAK_MIN_GAP positions from 120
    spaced_positions: np.ndarray = space_slider_breaks(
        break_positions=np.array(object=[100, 105, 120, 92, 130])
    )

    np.testing.assert_array_equal(actual=spaced_positions, desired=[100, 120, 130])


def test_combination_similarity_is_its_two_scores_times_its_inverse_length() -> None:
    """A combination's similarity is its score sum times its inverse length."""
    # The combinations (1, 0, 1.1) and (0, 1, 0.9)
    combinations: PixelCounts = PixelCounts(
        stage1_codes=np.array(object=[1, 0]),
        stage2_codes=np.array(object=[0, 1]),
        inverse_lengths=np.array(object=[1.1, 0.9]),
        pixel_counts=np.array(object=[4, 2]),
    )

    similarities: np.ndarray = get_combination_similarities(
        combinations=combinations,
        stage1_scores=np.array(object=[0.5, 0.9]),
        stage2_scores=np.array(object=[0.01, -0.02]),
    )

    # (0.9 + 0.01) · 1.1 and (0.5 − 0.02) · 0.9
    np.testing.assert_allclose(actual=similarities, desired=[1.001, 0.432])


def test_a_threshold_highlights_the_combinations_at_or_above_it() -> None:
    """A threshold keeps the combinations whose similarity is at least the threshold."""
    combinations: PixelCounts = PixelCounts(
        stage1_codes=np.array(object=[1, 0, 2]),
        stage2_codes=np.array(object=[0, 1, 0]),
        inverse_lengths=np.array(object=[1.1, 0.9, 1.0]),
        pixel_counts=np.array(object=[4, 2, 3]),
    )

    highlighted: PixelCounts = find_highlighted_combinations(
        combinations=combinations,
        similarities=np.array(object=[1.0, 0.4, 0.2]),
        threshold=0.4,
    )

    assert highlighted.stage1_codes.tolist() == [1, 0]
    assert highlighted.pixel_counts.tolist() == [4, 2]


def test_code_weights_sum_the_inverse_lengths_of_the_counted_pixels() -> None:
    """Each code weighs the inverse lengths of all counted pixels that use it."""
    # 4 pixels of (1, 0, 1.1) and 2 pixels of (0, 1, 0.9)
    combinations: PixelCounts = PixelCounts(
        stage1_codes=np.array(object=[1, 0]),
        stage2_codes=np.array(object=[0, 1]),
        inverse_lengths=np.array(object=[1.1, 0.9]),
        pixel_counts=np.array(object=[4, 2]),
    )

    stage1_weights, stage2_weights = get_combination_code_weights(
        combinations=combinations, stage1_count=3, stage2_count=2
    )

    # 4 · 1.1 for codes (1, 0) and 2 · 0.9 for codes (0, 1), nothing for stage-1 code 2
    np.testing.assert_allclose(actual=stage1_weights, desired=[1.8, 4.4, 0.0])
    np.testing.assert_allclose(actual=stage2_weights, desired=[4.4, 1.8])

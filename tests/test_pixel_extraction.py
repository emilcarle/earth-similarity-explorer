"""Tests for extracting and drawing pixels."""

from pathlib import Path

import numpy as np

from earth_similarity_explorer.pixel_extraction import (
    decode_vectors,
    draw_held_out,
    draw_pools,
    extract_pixels,
    get_pixel_offsets,
)


# TESTS
def test_pixels_inside_are_numbered_across_tiles(two_tiles: list[Path]) -> None:
    """Pixels inside the area get consecutive IDs across tiles, no-data gets none."""
    offsets: np.ndarray = get_pixel_offsets(tile_dirs=two_tiles)

    np.testing.assert_array_equal(actual=offsets, desired=[0, 3, 5])


def test_extract_returns_stored_values_in_the_order_asked(
    two_tiles: list[Path],
) -> None:
    """Extracted pixels are their stored int8 values, in the order of the IDs."""
    # Pixel 4 is the second of tile b, pixel 0 the first of tile a, pixel 2 the
    # south-east one of tile a (its north-east neighbour is no-data)
    stored_values: np.ndarray = extract_pixels(
        pixel_ids=np.array(object=[4, 0, 2]),
        tile_dirs=two_tiles,
        offsets=get_pixel_offsets(tile_dirs=two_tiles),
    )

    assert stored_values.dtype == np.int8
    np.testing.assert_array_equal(
        actual=stored_values[:, :2], desired=[[127, -127], [127, 0], [-127, 0]]
    )
    np.testing.assert_array_equal(actual=stored_values[:, 2:], desired=0)


def test_stored_values_decode_to_unit_vectors() -> None:
    """Stored int8 values decode to unit vectors pointing the same way, one per pixel, whatever their order in memory."""
    stored: np.ndarray = np.array(
        object=[[127, -127], [127, 0], [-64, 0]], dtype=np.int8
    )

    vectors: np.ndarray = decode_vectors(stored=stored)

    half: float = np.sqrt(0.5)
    np.testing.assert_allclose(
        actual=vectors, desired=[[half, -half], [1, 0], [-1, 0]], atol=1e-6
    )
    # Values stored column by column, as a table returns them, decode bit for bit the same
    random_values: np.ndarray = np.random.default_rng(seed=0).integers(
        low=-127, high=128, size=(1000, 64), dtype=np.int8
    )
    np.testing.assert_array_equal(
        actual=decode_vectors(stored=np.asfortranarray(a=random_values)),
        desired=decode_vectors(stored=random_values),
    )


def test_evaluation_pixels_and_pilot_never_overlap() -> None:
    """The evaluation pixels and the pilot have their sizes and share no pixel."""
    evaluation, pilot = draw_held_out(
        total=100,
        evaluation_pixels=40,
        pilot_pixels=50,
        rng=np.random.default_rng(seed=0),
    )

    assert len(evaluation) == 40
    assert len(pilot) == 50
    assert len(np.intersect1d(ar1=evaluation, ar2=pilot)) == 0


def test_pools_exclude_held_out_pixels() -> None:
    """A pool never holds a held-out pixel, even when it takes almost all other pixels."""
    rarity: np.ndarray = np.random.default_rng(seed=0).random(
        size=1000, dtype=np.float32
    )
    held_out_ids: np.ndarray = np.arange(0, stop=1000, step=10)

    pools: dict[float, np.ndarray] = draw_pools(
        rarity=rarity,
        held_out_ids=held_out_ids,
        alphas=[0, 1],
        pool_size=890,
        rng=np.random.default_rng(seed=1),
    )

    for alpha in [0, 1]:
        assert len(np.unique(pools[alpha])) == 890
        assert len(np.intersect1d(ar1=pools[alpha], ar2=held_out_ids)) == 0

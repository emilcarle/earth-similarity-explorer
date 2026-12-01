"""Tests for reading, decoding and extracting the pixels of the embedding tiles."""

from pathlib import Path

import numpy as np

from earth_similarity_explorer.pipeline.embeddings import (
    decode_vectors,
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

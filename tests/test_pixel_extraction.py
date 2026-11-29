"""Tests for extracting and drawing pixels."""

from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.pixel_extraction import (
    draw_held_out,
    draw_pools,
    extract_pixels,
    get_pixel_offsets,
)
from earth_similarity_explorer.settings import EMBEDDING_BANDS, EXPORT_INT8_NODATA

NODATA: int = EXPORT_INT8_NODATA


# HELPER FUNCTIONS
def write_tile(
    tile_dir: Path, first_two_bands: list[list[list[int]]], west: int
) -> None:
    """Write an int8 tile whose first two bands hold the given values and the rest 0."""
    first: np.ndarray = np.array(object=first_two_bands, dtype=np.int8)
    stored: np.ndarray = np.zeros(
        shape=(len(EMBEDDING_BANDS), *first.shape[1:]), dtype=np.int8
    )
    stored[:2] = first
    # No-data marks a pixel outside the area in every band
    stored[:, first[0] == NODATA] = NODATA
    tile_dir.mkdir()
    with rasterio.open(
        fp=tile_dir / "tile.tif",
        mode="w",
        driver="GTiff",
        width=stored.shape[2],
        height=stored.shape[1],
        count=stored.shape[0],
        dtype="int8",
        crs="EPSG:32632",
        transform=from_origin(west=west, north=100, xsize=10, ysize=10),
        nodata=NODATA,
    ) as destination:
        destination.write(stored)


def write_two_tiles(directory: Path) -> list[Path]:
    """Write two tiles, the first with 3 pixels inside the area and the second with 2."""
    # Tile a is 2 × 2 pixels with no-data in its north-east corner
    write_tile(
        tile_dir=directory / "a",
        first_two_bands=[[[127, NODATA], [0, -127]], [[0, NODATA], [127, 0]]],
        west=0,
    )
    # Tile b is 1 × 2 pixels, east of tile a
    write_tile(
        tile_dir=directory / "b",
        first_two_bands=[[[127, 127]], [[127, -127]]],
        west=20,
    )
    return [directory / "a", directory / "b"]


# TESTS
def test_pixels_inside_are_numbered_across_tiles(tmp_path: Path) -> None:
    """Pixels inside the area get consecutive IDs across tiles, no-data gets none."""
    offsets: np.ndarray = get_pixel_offsets(
        tile_dirs=write_two_tiles(directory=tmp_path)
    )

    np.testing.assert_array_equal(actual=offsets, desired=[0, 3, 5])


def test_extract_returns_unit_vectors_in_the_order_asked(
    tmp_path: Path,
) -> None:
    """Extracted pixels are unit vectors, in the order of the IDs."""
    tile_dirs: list[Path] = write_two_tiles(directory=tmp_path)

    # Pixel 4 is the second of tile b, pixel 0 the first of tile a, pixel 2 the
    # south-east one of tile a (its north-east neighbour is no-data)
    vectors: np.ndarray = extract_pixels(
        pixel_ids=np.array(object=[4, 0, 2]),
        tile_dirs=tile_dirs,
        offsets=get_pixel_offsets(tile_dirs=tile_dirs),
    )

    half: float = np.sqrt(0.5)
    expected_vectors: Any = [[half, -half], [1, 0], [-1, 0]]
    np.testing.assert_allclose(
        actual=vectors[:, :2], desired=expected_vectors, atol=1e-6
    )
    np.testing.assert_array_equal(actual=vectors[:, 2:], desired=0)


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

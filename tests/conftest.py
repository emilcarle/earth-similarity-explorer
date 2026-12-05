"""Fixtures shared by the tests."""

from pathlib import Path

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.settings import EMBEDDING_BANDS, EXPORT_INT8_NODATA

NODATA: int = EXPORT_INT8_NODATA


# HELPER FUNCTIONS
def write_tile(
    tile_dir: Path, first_two_bands: list[list[list[int]]], west: int
) -> None:
    """Write an int8 export tile whose first two bands hold the given values.

    The tile has 10 m pixels in EPSG:32632 and its north edge at y 100 m. Its other
    bands hold 0. A pixel whose first band is no-data is no-data in every band.

    Args:
        tile_dir: Folder that is created for the tile and holds the file tile.tif.
        first_two_bands: Stored values of the first two bands (nested lists of int8
            values, 2 × rows × columns).
        west: West edge of the tile in metres.
    """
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


# FIXTURES
@pytest.fixture
def two_tiles(tmp_path: Path) -> list[Path]:
    """Write two small export tiles and return their folders.

    Both tiles have 10 m pixels. The pixel IDs, with · for no-data, are

                 x 0–10   10–20   20–30   30–40
        y 90–100    0       ·       3       4
        y 80–90     1       2
                 └─── tile a ───┘ └─── tile b ───┘

    Returns:
        Folders of tile a and tile b in pixel ID order (list of 2 Paths).
    """
    # Tile a is 2 × 2 pixels with no-data in its north-east corner
    write_tile(
        tile_dir=tmp_path / "a",
        first_two_bands=[[[127, NODATA], [0, -127]], [[0, NODATA], [127, 0]]],
        west=0,
    )
    # Tile b is 1 × 2 pixels, east of tile a
    write_tile(
        tile_dir=tmp_path / "b",
        first_two_bands=[[[127, 127]], [[127, -127]]],
        west=20,
    )
    return [tmp_path / "a", tmp_path / "b"]


@pytest.fixture
def three_clusters() -> np.ndarray:
    """Return 300 unit vectors in three tight clusters around the axes of 3D space.

    Returns:
        Unit vectors with 100 around each of the x, y and z axes in that order (float64
        array, 300 × 3).
    """
    rng: np.random.Generator = np.random.default_rng(seed=0)
    centres: np.ndarray = np.repeat(a=np.eye(N=3), repeats=100, axis=0)
    vectors: np.ndarray = centres + rng.normal(scale=0.01, size=centres.shape)
    return vectors / np.linalg.norm(x=vectors, axis=1, keepdims=True)

"""Shared test fixtures."""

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


# FIXTURES
@pytest.fixture
def two_tiles(tmp_path: Path) -> list[Path]:
    """Two tiles of 10 m pixels, the first with 3 pixels inside the area and the second with 2.

    Pixel IDs 0 to 4 have their centres at (5, 95), (5, 85), (15, 85), (25, 95) and (35, 95).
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
    """300 unit vectors in three tight clusters around the axes of 3D space."""
    rng: np.random.Generator = np.random.default_rng(seed=0)
    centres: np.ndarray = np.repeat(a=np.eye(N=3), repeats=100, axis=0)
    vectors: np.ndarray = centres + rng.normal(scale=0.01, size=centres.shape)
    return vectors / np.linalg.norm(x=vectors, axis=1, keepdims=True)

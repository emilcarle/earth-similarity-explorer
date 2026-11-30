"""Tests for the grid of mean embeddings built from the exported pixels, and its table."""

from typing import Any

import numpy as np
import pandas as pd
import pytest
from rasterio.transform import from_origin

from earth_similarity_explorer.grid import (
    build_vector_table,
    create_grid_segmentation,
    find_cells_inside,
    mosaic_tile_grids,
)
from earth_similarity_explorer.settings import EMBEDDING_BANDS


# HELPER FUNCTIONS
def make_table(
    first_two: list[tuple[float, float]], centres: list[tuple[float, float]]
) -> pd.DataFrame:
    """Build a table from segments whose mean has only A00 and A01 set."""
    means: np.ndarray = np.zeros(shape=(len(first_two), len(EMBEDDING_BANDS)))
    means[:, :2] = first_two
    xy: np.ndarray = np.array(object=centres)
    return build_vector_table(
        means=means,
        pixel_counts=np.arange(1, stop=len(first_two) + 1),
        x=xy[:, 0],
        y=xy[:, 1],
    )


# TESTS
def test_cells_average_and_count_only_the_pixels_inside_the_area() -> None:
    """Cells anchored at (0, 0) average their pixels, skip NaN and are NaN when empty."""
    # One band of 2 × 5 pixels of 10 m with its corner at (10, 30), so neither edge
    # lies on the 20 m cell grid. NaN marks pixels outside the area.
    nan: float = np.nan
    embeddings: np.ndarray = np.array(
        object=[[[1, 2, 3, nan, nan], [5, nan, 7, nan, nan]]], dtype=np.float32
    )

    grid, transform = create_grid_segmentation(
        embeddings=embeddings,
        transform=from_origin(west=10, north=30, xsize=10, ysize=10),
        cell_size_m=20,
    )

    # The corner snaps outward to (0, 40), so the first cell row and column hold one
    # row or column of pixels each. The third cell column lies outside the area.
    expected_transform: Any = from_origin(west=0, north=40, xsize=20, ysize=20)
    assert transform == expected_transform
    np.testing.assert_array_equal(actual=grid[0], desired=[[1, 2.5, nan], [5, 7, nan]])
    np.testing.assert_array_equal(actual=grid[1], desired=[[1, 2, nan], [1, 1, nan]])


def test_mosaic_places_each_tile_at_its_corner() -> None:
    """Tile grids land at the offset of their corners, and uncovered cells stay NaN."""
    # Two tiles of 2 × 2 cells of 10 m, one in the north-west and one in the south-east
    north_west: np.ndarray = np.full(shape=(1, 2, 2), fill_value=1, dtype=np.float32)
    south_east: np.ndarray = np.full(shape=(1, 2, 2), fill_value=2, dtype=np.float32)

    grid, transform = mosaic_tile_grids(
        tile_grids=[
            (south_east, from_origin(west=20, north=20, xsize=10, ysize=10)),
            (north_west, from_origin(west=0, north=40, xsize=10, ysize=10)),
        ],
        cell_size_m=10,
    )

    nan: float = np.nan
    expected_transform: Any = from_origin(west=0, north=40, xsize=10, ysize=10)
    assert transform == expected_transform
    np.testing.assert_array_equal(
        actual=grid[0],
        desired=[
            [1, 1, nan, nan],
            [1, 1, nan, nan],
            [nan, nan, 2, 2],
            [nan, nan, 2, 2],
        ],
    )


def test_cells_inside_come_with_their_means_counts_and_centres() -> None:
    """Cells with pixels come back row by row, with centres, means and counts."""
    # A 2 × 2 grid of 100 m cells with one band and the pixel count. The north-east cell
    # lies outside the area (NaN)
    grid: np.ndarray = np.array(
        object=[[[0.1, np.nan], [0.3, 0.4]], [[100, np.nan], [37, 100]]]
    )

    means, pixel_counts, x, y = find_cells_inside(
        grid=grid,
        transform=from_origin(west=670500, north=5283200, xsize=100, ysize=100),
    )

    assert pixel_counts.tolist() == [100, 37, 100]
    assert x.tolist() == [670550, 670550, 670650]
    assert y.tolist() == [5283150, 5283050, 5283050]
    assert means[:, 0].tolist() == pytest.approx(expected=[0.1, 0.3, 0.4])


def test_table_has_the_shared_columns_and_types() -> None:
    """The table has the agreed columns, in order, with compact types."""
    table: pd.DataFrame = make_table(first_two=[(0.6, 0.8)], centres=[(50.0, 50.0)])

    assert list(table.columns) == [
        "segment_id",
        "x",
        "y",
        "pixel_count",
        "homogeneity",
        *EMBEDDING_BANDS,
    ]
    assert table["segment_id"].dtype == np.int32
    assert table["pixel_count"].dtype == np.int32
    assert table["homogeneity"].dtype == np.float32
    assert (table[EMBEDDING_BANDS].dtypes == np.float32).all()


def test_mean_becomes_homogeneity_and_unit_vector() -> None:
    """A mean of length 0.9 gives homogeneity 0.9 and the unit vector [0.6, 0.8]."""
    table: pd.DataFrame = make_table(first_two=[(0.54, 0.72)], centres=[(50.0, 50.0)])
    row: pd.Series = table.iloc[0]

    assert row["homogeneity"] == np.float32(0.9)
    # [0.54, 0.72] divided by its length 0.9
    assert (row["A00"], row["A01"]) == (np.float32(0.6), np.float32(0.8))
    assert (row[EMBEDDING_BANDS[2:]] == 0).all()


def test_rows_run_north_to_south_then_west_to_east() -> None:
    """Rows are sorted by centre, and segment_id is the new row number."""
    # Given as south-east, north-west, north-east
    table: pd.DataFrame = make_table(
        first_two=[(1.0, 0.0)] * 3,
        centres=[(150.0, 50.0), (50.0, 150.0), (150.0, 150.0)],
    )

    assert table["segment_id"].tolist() == [0, 1, 2]
    assert table[["x", "y"]].values.tolist() == [
        [50.0, 150.0],
        [150.0, 150.0],
        [150.0, 50.0],
    ]
    # Pixel counts 1, 2, 3 came in input order and moved with their segments
    assert table["pixel_count"].tolist() == [2, 3, 1]

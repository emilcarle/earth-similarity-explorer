"""The 100 m grid of mean embeddings, which the API and the web page serve until they serve the codebook.

Every grid cell becomes one table row with its centre, pixel count, homogeneity and
renormalized mean vector.

Run from the project root with uv run python -m earth_similarity_explorer.grid <area id>
"""

import argparse
import math
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.config import load_area_from_command_line
from earth_similarity_explorer.earth_engine import decode_int8
from earth_similarity_explorer.params import load_params
from earth_similarity_explorer.pixel_extraction import list_tile_dirs, read_tile
from earth_similarity_explorer.settings import (
    EMBEDDING_BANDS,
    EMBEDDING_PIXEL_SIZE_M,
    GRID_TABLE_FILE,
    GRIDS_DIR,
)


def create_grid_segmentation(
    embeddings: np.ndarray, transform: Any, cell_size_m: int
) -> tuple[np.ndarray, Any]:
    """Return the mean embedding and pixel count of every grid cell, and the grid's transform."""
    cell_pixels: int = cell_size_m // EMBEDDING_PIXEL_SIZE_M
    # Snap the raster's north-west corner (transform.c, transform.f) outward to the cell grid
    west: int = math.floor(transform.c / cell_size_m) * cell_size_m
    north: int = math.ceil(transform.f / cell_size_m) * cell_size_m
    # Pad with NaN so the raster starts at a cell edge and holds whole cells only
    left: int = int(transform.c - west) // EMBEDDING_PIXEL_SIZE_M
    top: int = int(north - transform.f) // EMBEDDING_PIXEL_SIZE_M
    bands, rows, cols = embeddings.shape
    padded: np.ndarray = np.pad(
        array=embeddings,
        pad_width=(
            (0, 0),
            (top, -(rows + top) % cell_pixels),
            (left, -(cols + left) % cell_pixels),
        ),
        constant_values=np.nan,
    )
    # Reshape into blocks (bands × cell rows × pixels × cell cols × pixels)
    blocks: np.ndarray = padded.reshape(
        bands,
        padded.shape[1] // cell_pixels,
        cell_pixels,
        padded.shape[2] // cell_pixels,
        cell_pixels,
    )
    # Count the pixels inside the area per cell, with NaN for cells without any
    counts: np.ndarray = (~np.isnan(blocks[0])).sum(axis=(1, 3))
    counts_or_nan: np.ndarray = np.where(counts > 0, counts, np.nan)
    # Calculate the mean of each band per cell over the pixels inside (sums in float64)
    means: np.ndarray = (
        np.nansum(a=blocks, axis=(2, 4), dtype=np.float64) / counts_or_nan
    )
    grid: np.ndarray = np.concatenate([means, counts_or_nan[None]]).astype(
        dtype=np.float32
    )
    return grid, from_origin(
        west=west, north=north, xsize=cell_size_m, ysize=cell_size_m
    )


def mosaic_tile_grids(
    tile_grids: list[tuple[np.ndarray, Any]], cell_size_m: int
) -> tuple[np.ndarray, Any]:
    """Return one grid that holds the cells of all tile grids, and its transform.

    Each tile grid comes with its transform, as create_grid_segmentation returns it.
    Cells that no tile covers are NaN.
    """
    # Calculate the extent of all tiles together (UTM metres)
    west: float = min(transform.c for _, transform in tile_grids)
    north: float = max(transform.f for _, transform in tile_grids)
    east: float = max(
        transform.c + tile_grid.shape[2] * cell_size_m
        for tile_grid, transform in tile_grids
    )
    south: float = min(
        transform.f - tile_grid.shape[1] * cell_size_m
        for tile_grid, transform in tile_grids
    )
    # Create an empty grid over the extent with the tiles' bands
    grid: np.ndarray = np.full(
        shape=(
            tile_grids[0][0].shape[0],
            round((north - south) / cell_size_m),
            round((east - west) / cell_size_m),
        ),
        fill_value=np.nan,
        dtype=np.float32,
    )
    # Place each tile's cells by the offset of its north-west corner (in cells)
    for tile_grid, transform in tile_grids:
        row: int = round((north - transform.f) / cell_size_m)
        col: int = round((transform.c - west) / cell_size_m)
        grid[:, row : row + tile_grid.shape[1], col : col + tile_grid.shape[2]] = (
            tile_grid
        )
    return grid, from_origin(
        west=west, north=north, xsize=cell_size_m, ysize=cell_size_m
    )


def find_cells_inside(
    grid: np.ndarray, transform: Any
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Return the raw mean, pixel count and centre of every cell with pixels inside the area.

    The grid holds the 64 band means and then the pixel count, as create_grid_segmentation
    returns it. Cells come row by row, from the north-west corner.
    """
    # Cells inside the area have a pixel count that is not NaN
    inside: np.ndarray = ~np.isnan(grid[-1])
    # Keep the pixel counts and means of the cells inside the area
    pixel_counts: np.ndarray = grid[-1][inside]
    means: np.ndarray = grid[:-1, inside].T
    # Get the centre of each cell, from its row and column, in UTM metres
    rows, cols = np.nonzero(a=inside)
    x, y = rasterio.transform.xy(
        transform=transform, rows=rows, cols=cols, offset="center"
    )
    return means, pixel_counts, np.asarray(x), np.asarray(y)


def build_vector_table(
    means: np.ndarray, pixel_counts: np.ndarray, x: np.ndarray, y: np.ndarray
) -> pd.DataFrame:
    """Return one row per segment with its centre, pixel count, homogeneity and vector.

    means holds each segment's raw mean embedding (N × 64), and x and y its centroid in
    UTM metres.
    Rows are sorted north to south, then west to east.
    """
    # The length of the raw mean is 1 when all pixels are alike and lower when mixed.
    # keepdims returns it as a column (N × 1), so each row is divided by its own length
    homogeneity: np.ndarray = np.linalg.norm(x=means, axis=1, keepdims=True)
    # Set the vector to unit length, so a dot product of two vectors is their cosine similarity
    vectors: np.ndarray = (means / homogeneity).astype(dtype=np.float32)

    table: pd.DataFrame = pd.DataFrame(
        data={
            "x": x,
            "y": y,
            "pixel_count": pixel_counts.astype(dtype=np.int32),
            "homogeneity": homogeneity[:, 0].astype(dtype=np.float32),
            **{band: vectors[:, i] for i, band in enumerate(iterable=EMBEDDING_BANDS)},
        }
    )
    # North to south, then west to east. A stable sort keeps ties in order.
    table = table.sort_values(
        by=["y", "x"], ascending=[False, True], kind="stable", ignore_index=True
    )
    # Add segment_id column based on the order.
    table.insert(
        loc=0, column="segment_id", value=np.arange(len(table), dtype=np.int32)
    )
    return table


def main() -> None:
    """Write the grid table of the area named on the command line from its exported embeddings."""
    # Read the area config from the command line
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Build the grid table of mean embeddings for one area."
        )
    )
    area_id: str = config.id
    cell_size_m: int = load_params().grid.cell_size_m

    # Average every tile on its own, since whole cells fill a tile
    tile_grids: list[tuple[np.ndarray, Any]] = []
    for tile_dir in list_tile_dirs(area_id=area_id):
        stored, transform = read_tile(tile_dir=tile_dir)
        tile_grids.append(
            create_grid_segmentation(
                embeddings=decode_int8(stored=stored),
                transform=transform,
                cell_size_m=cell_size_m,
            )
        )

    # Join the tiles into one grid and turn each cell inside the area into one table row
    grid, grid_transform = mosaic_tile_grids(
        tile_grids=tile_grids, cell_size_m=cell_size_m
    )
    means, pixel_counts, x, y = find_cells_inside(grid=grid, transform=grid_transform)
    table: pd.DataFrame = build_vector_table(
        means=means, pixel_counts=pixel_counts, x=x, y=y
    )

    # Write the table as Parquet without pandas' index because segment_id numbers the rows
    path: Path = GRIDS_DIR / area_id / GRID_TABLE_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    table.to_parquet(path=path, index=False)
    print(f"Wrote {len(table)} cells to {path}", flush=True)


if __name__ == "__main__":
    main()

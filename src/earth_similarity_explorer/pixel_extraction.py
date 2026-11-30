"""Extraction of pixels from the embedding tiles of an area and random sample draws.

Every pixel inside the area has a global pixel ID. Tiles count in the order of their
folder names, and pixels count row by row inside each tile, skipping no-data.
A pixel's ID is its position in this count, starting at 0.
"""

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from rasterio.merge import merge

from earth_similarity_explorer.earth_engine import decode_int8
from earth_similarity_explorer.settings import (
    EMBEDDING_BANDS,
    EMBEDDINGS_DIR,
    EXPORT_INT8_NODATA,
    MIN_RARITY,
)


# READING THE TILES
def list_tile_dirs(area_id: str) -> list[Path]:
    """Return the folders of the area tiles, sorted by name."""
    # A .partial folder is a tile still downloading
    return sorted(
        path
        for path in (EMBEDDINGS_DIR / area_id).iterdir()
        if path.is_dir() and path.suffix != ".partial"
    )


def read_tile(
    tile_dir: Path, indexes: list[int] | None = None
) -> tuple[np.ndarray, Any]:
    """Return a tile's stored int8 values (bands × rows × columns) and its transform.

    Earth Engine may split a tile into several files, which are merged into one raster.
    """
    return merge(sources=sorted(tile_dir.glob(pattern="*.tif")), indexes=indexes)


def get_inside_mask(stored: np.ndarray) -> np.ndarray:
    """Return the mask of a tile's pixels inside the area from its stored values.

    Pixels outside the area hold the no-data value in every band, so stored values of
    the first band alone are enough.
    """
    return stored[0] != EXPORT_INT8_NODATA


def decode_vectors(stored: np.ndarray) -> np.ndarray:
    """Return the unit vectors (pixels × bands, float32) of pixels from their stored int8 values (pixels × bands)."""
    # Decode the values row by row in memory (a table's columns come column by column),
    # so that a pixel's length is summed in the same order wherever it comes from
    vectors: np.ndarray = decode_int8(stored=np.ascontiguousarray(a=stored))
    # Rescale to unit length, since decoding rounds each value to float32
    vectors /= np.linalg.norm(x=vectors, axis=1, keepdims=True)
    return vectors


def decode_tile(stored: np.ndarray) -> np.ndarray:
    """Return the unit vectors of a tile's pixels inside the area.

    The vectors (pixels × bands, float32) are in row-major order, the order of the
    global pixel IDs inside the tile.
    """
    return decode_vectors(stored=stored[:, get_inside_mask(stored=stored)].T)


def get_pixel_offsets(tile_dirs: list[Path]) -> np.ndarray:
    """Return the pixel ID of each tile's first pixel, followed by the total pixel count.

    Tile i holds the pixel IDs offsets[i] to offsets[i + 1] - 1.
    """
    # Count the pixels inside the area of every tile from its first band alone
    counts: list[int] = [
        int(get_inside_mask(stored=read_tile(tile_dir=tile_dir, indexes=[1])[0]).sum())
        for tile_dir in tile_dirs
    ]
    # Add up the counts from 0, so each tile starts where the one before ends
    # (counts [3, 2, 4] give [0, 3, 5, 9])
    return np.concatenate([[0], np.cumsum(a=counts)])


def extract_pixels(
    pixel_ids: np.ndarray, tile_dirs: list[Path], offsets: np.ndarray
) -> np.ndarray:
    """Return the stored int8 values (pixels × bands) of the pixels with these IDs, in the order of the IDs.

    Each tile is read once, and only if it holds one of the pixels.
    """
    stored_values: np.ndarray = np.empty(
        shape=(len(pixel_ids), len(EMBEDDING_BANDS)), dtype=np.int8
    )
    # Sort the IDs, so the pixels of each tile form one run
    order: np.ndarray = np.argsort(a=pixel_ids)
    sorted_ids: np.ndarray = pixel_ids[order]
    for tile, tile_dir in enumerate(tile_dirs):
        # Find the run of this tile's pixels and skip tiles without any
        start, stop = np.searchsorted(
            a=sorted_ids, v=[offsets[tile], offsets[tile + 1]]
        )
        if start == stop:
            continue
        # Keep the tile's pixels inside the area, one row per pixel in pixel ID order
        stored: np.ndarray = read_tile(tile_dir=tile_dir)[0]
        tile_values: np.ndarray = stored[:, get_inside_mask(stored=stored)].T
        # Subtract the tile's first ID to index its inside pixels
        local: np.ndarray = sorted_ids[start:stop] - offsets[tile]
        stored_values[order[start:stop]] = tile_values[local]
    return stored_values


def add_stored_values(
    tables: list[pd.DataFrame], tile_dirs: list[Path], offsets: np.ndarray
) -> list[pd.DataFrame]:
    """Return the tables with the stored int8 values of each row's pixel_id added as columns A00 to A63.

    The pixels of all tables are extracted together, in one pass over the tiles.
    decode_vectors turns the columns into unit vectors.
    """
    stored_values: np.ndarray = extract_pixels(
        pixel_ids=np.concatenate([table["pixel_id"].to_numpy() for table in tables]),
        tile_dirs=tile_dirs,
        offsets=offsets,
    )
    # Split the values into one block per table, in the order of the tables
    blocks: list[np.ndarray] = np.split(
        ary=stored_values,
        indices_or_sections=np.cumsum([len(table) for table in tables])[:-1],
    )
    return [
        table.reset_index(drop=True).join(
            other=pd.DataFrame(data=block, columns=EMBEDDING_BANDS)
        )
        for table, block in zip(tables, blocks, strict=True)
    ]


# DRAWING PIXELS FOR SAMPLING
def draw_held_out(
    total: int, evaluation_pixels: int, pilot_pixels: int, rng: np.random.Generator
) -> tuple[np.ndarray, np.ndarray]:
    """Return the sorted pixel IDs of the evaluation pixels and of the pilot."""
    # Draw both sets in one draw without replacement, so no pixel is in both
    drawn: np.ndarray = rng.choice(
        a=total, size=evaluation_pixels + pilot_pixels, replace=False
    )
    return np.sort(a=drawn[:evaluation_pixels]), np.sort(a=drawn[evaluation_pixels:])


def draw_pools(
    rarity: np.ndarray,
    held_out_ids: np.ndarray,
    alphas: list[float],
    pool_size: int,
    rng: np.random.Generator,
) -> dict[float, np.ndarray]:
    """Return for each alpha the IDs of pool_size pixels drawn by the weight rarity^alpha.

    Pixels are drawn one after another without replacement, so the first n pixels of a
    pool are a sample of n. The held-out pixels never enter a pool.
    """
    pools: dict[float, np.ndarray] = {}
    for alpha in alphas:
        # Calculate the sample weight rarity^alpha of every pixel (float64, so the weights sum precisely)
        # Dividing rarity by its median would scale all weights alike and change no draw
        weights: np.ndarray = np.maximum(rarity, MIN_RARITY).astype(np.float64) ** alpha
        # Exclude the held-out pixels by a weight of 0
        weights[held_out_ids] = 0
        # Draw pool_size pixels one after another by weight, without replacement
        pools[alpha] = rng.choice(
            a=len(rarity), size=pool_size, replace=False, p=weights / weights.sum()
        )
    return pools

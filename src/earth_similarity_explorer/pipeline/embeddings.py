"""Reading and decoding of the pixels in an area's exported embedding tiles.

read_tile reads the stored values of a tile. decode_tile turns the tile's pixels inside
the area into unit vectors. extract_pixels reads single pixels from all tiles by their
pixel IDs. find_polygon_ids finds the polygon over each pixel. get_tile_window finds
where a tile lies in a raster of the whole area.

Terms:
    export tile: A square of the area's embeddings that Earth Engine exports as one
        folder of GeoTIFFs. The folder's name holds the area's id and the tile's west
        and north edge in UTM metres.
    stored value: An embedding value that an export tile holds as an int8 integer q. The
        integer decodes to sign(q)·(q / EXPORT_INT8_SCALE)².
    no-data: The stored value EXPORT_INT8_NODATA that pixels outside the area hold in
        every band.
    unit vector: A pixel's 64 decoded embedding values scaled to length 1.
    pixel ID: A pixel's position in the count of the area's pixels, starting at 0. The
        count runs through the tiles in the order of their folder names and row by row
        inside each tile. Pixels outside the area are skipped. Arrays with one row per
        pixel of the area hold the pixels in pixel ID order.
"""

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from rasterio.features import rasterize
from rasterio.merge import merge
from rasterio.windows import Window
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.settings import (
    EMBEDDING_BANDS,
    EMBEDDING_PIXEL_SIZE_M,
    EMBEDDINGS_DIR,
    EXPORT_INT8_NODATA,
    EXPORT_INT8_SCALE,
)


# INT8 DECODING
def decode_int8(stored: np.ndarray) -> np.ndarray:
    """Decode stored values into AlphaEarth's embedding values.

    Args:
        stored: Stored values (int8 array of any shape).

    Returns:
        Embedding values with NaN for no-data (float32 array, same shape as stored).
    """
    # Decode by sign(q)·(q / EXPORT_INT8_SCALE)² in float64, which rounds to
    # AlphaEarth's float32 values
    values: np.ndarray = (np.sign(stored) * (stored / EXPORT_INT8_SCALE) ** 2).astype(
        dtype=np.float32
    )
    # Mark the pixels outside the area as NaN
    values[stored == EXPORT_INT8_NODATA] = np.nan
    return values


# READING THE TILES
def list_tile_dirs(area_id: str) -> list[Path]:
    """Return the folders of an area's export tiles in the order of their names.

    Folders of tiles that are still downloading end in .partial and are left out.

    Args:
        area_id: The area's id.

    Returns:
        Folders of the export tiles (list of Paths).
    """
    # A .partial folder is a tile still downloading
    return sorted(
        path
        for path in (EMBEDDINGS_DIR / area_id).iterdir()
        if path.is_dir() and path.suffix != ".partial"
    )


def read_tile(
    tile_dir: Path, indexes: list[int] | None = None
) -> tuple[np.ndarray, Any]:
    """Read the stored values of one export tile.

    Earth Engine may split a tile into several GeoTIFFs. They are merged into one
    raster.

    Args:
        tile_dir: Folder of the export tile.
        indexes: Bands to read counted from 1 as in rasterio, or None for all bands.

    Returns:
        stored: Stored values (int8 array, bands × rows × columns).
        transform: Transform from pixel column and row to UTM metres (rasterio Affine).
    """
    return merge(sources=sorted(tile_dir.glob(pattern="*.tif")), indexes=indexes)


def get_inside_mask(stored: np.ndarray) -> np.ndarray:
    """Return which pixels of a tile lie inside the area.

    Only the first band is checked because no-data fills every band of a pixel outside
    the area.

    Args:
        stored: Stored values of the tile (int8 array, bands × rows × columns).

    Returns:
        True for each pixel inside the area (bool array, rows × columns).
    """
    return stored[0] != EXPORT_INT8_NODATA


def decode_vectors(stored: np.ndarray) -> np.ndarray:
    """Decode the stored values of pixels into unit vectors.

    Args:
        stored: Stored values of the pixels (int8 array, pixels × 64).

    Returns:
        Unit vectors of the pixels (float32 array, pixels × 64).
    """
    # Decode the values row by row in memory (a table's columns come column by column),
    # so that a pixel's length is summed in the same order wherever it comes from
    vectors: np.ndarray = decode_int8(stored=np.ascontiguousarray(a=stored))
    # Rescale to unit length, since decoding rounds each value to float32
    vectors /= np.linalg.norm(x=vectors, axis=1, keepdims=True)
    return vectors


def decode_tile(stored: np.ndarray) -> np.ndarray:
    """Return the unit vectors of a tile's pixels inside the area.

    Args:
        stored: Stored values of the tile (int8 array, 64 × rows × columns).

    Returns:
        Unit vectors of the pixels inside the area (float32 array, pixels × 64).
    """
    return decode_vectors(stored=stored[:, get_inside_mask(stored=stored)].T)


def get_pixel_offsets(tile_dirs: list[Path]) -> np.ndarray:
    """Return the pixel ID of each tile's first pixel and the area's pixel count.

    Tile i holds the pixel IDs offsets[i] to offsets[i + 1] - 1.

    Args:
        tile_dirs: Folders of the area's export tiles in the order of list_tile_dirs.

    Returns:
        First pixel ID of each tile followed by the number of pixels in the area (int64
        array, tiles + 1).
    """
    # Count the pixels inside the area of every tile from its first band alone
    counts: list[int] = [
        int(get_inside_mask(stored=read_tile(tile_dir=tile_dir, indexes=[1])[0]).sum())
        for tile_dir in tile_dirs
    ]
    # Add up the counts from 0, so each tile starts where the one before ends
    # (counts [3, 2, 4] give [0, 3, 5, 9])
    return np.concatenate([[0], np.cumsum(a=counts)])


def get_tile_window(
    area_transform: Any, tile_transform: Any, tile_shape: tuple[int, int]
) -> Window:
    """Find the window of a raster of the whole area that an export tile covers.

    Args:
        area_transform: Transform of the raster of the whole area (rasterio Affine).
        tile_transform: Transform of the tile (rasterio Affine).
        tile_shape: Rows and columns of the tile.

    Returns:
        The tile's window in the raster of the whole area (rasterio Window).
    """
    # Offset of the tile's north-west corner from the raster's (in pixels)
    row: int = round((area_transform.f - tile_transform.f) / EMBEDDING_PIXEL_SIZE_M)
    col: int = round((tile_transform.c - area_transform.c) / EMBEDDING_PIXEL_SIZE_M)
    return Window.from_slices(
        rows=(row, row + tile_shape[0]), cols=(col, col + tile_shape[1])
    )


def find_polygon_ids(polygons: list[BaseGeometry], tile_dirs: list[Path]) -> np.ndarray:
    """Find the polygon that covers the centre of each pixel inside the area.

    A pixel outside every polygon gets -1. Where polygons overlap, the later polygon
    wins.

    Args:
        polygons: Polygons in the area's UTM zone (list of shapely geometries).
        tile_dirs: Folders of the area's export tiles from list_tile_dirs (list of
            Paths).

    Returns:
        Polygon ID of every pixel inside the area (int32 array, pixels).
    """
    # Pair each polygon with its ID
    shapes: list[tuple[BaseGeometry, int]] = [
        (polygon, polygon_id) for polygon_id, polygon in enumerate(polygons)
    ]
    tile_polygon_ids: list[np.ndarray] = []
    for tile_dir in tile_dirs:
        # Read the first band alone, which is enough to find the pixels inside the area
        stored, transform = read_tile(tile_dir=tile_dir, indexes=[1])
        # Burn each polygon's ID into the pixels whose centre it covers, -1 elsewhere
        burned: np.ndarray = rasterize(
            shapes=shapes,
            out_shape=stored.shape[1:],
            transform=transform,
            fill=-1,
            dtype="int32",
        )
        # Keep the pixels inside the area, read row by row as the pixel IDs count
        tile_polygon_ids.append(burned[get_inside_mask(stored=stored)])
    return np.concatenate(tile_polygon_ids)


def extract_pixels(
    pixel_ids: np.ndarray, tile_dirs: list[Path], offsets: np.ndarray
) -> np.ndarray:
    """Return the stored values of the pixels with the given IDs.

    Each tile is read once and only if it holds one of the pixels.

    Args:
        pixel_ids: IDs of the pixels to read in any order (int64 array, pixels).
        tile_dirs: Folders of the area's export tiles in the order of list_tile_dirs.
        offsets: First pixel ID of each tile and the area's pixel count from
            get_pixel_offsets (int64 array, tiles + 1).

    Returns:
        Stored values of the pixels in the order of pixel_ids (int8 array, pixels × 64).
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
    """Add the stored values of each row's pixel to the tables.

    The pixels of all tables are extracted together in one pass over the tiles.

    Args:
        tables: Tables with one row per pixel and a pixel_id column (int64).
        tile_dirs: Folders of the area's export tiles in the order of list_tile_dirs.
        offsets: First pixel ID of each tile and the area's pixel count from
            get_pixel_offsets (int64 array, tiles + 1).

    Returns:
        The tables in the same order with a reset index and one int8 column added per
        band of EMBEDDING_BANDS.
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

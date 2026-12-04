"""Selections of pixels by polygons read from an area's code tiles."""

from functools import cached_property
from io import BytesIO
from pathlib import Path
from typing import Self

import numpy as np
import shapely
from geojson_pydantic import MultiPolygon
from PIL import Image
from pydantic import ConfigDict, model_validator
from rasterio.features import geometry_mask
from rasterio.transform import from_origin
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.settings import (
    CODE_TILES_DIR,
    INVERSE_LENGTH_BYTE_MAX,
    NO_SEGMENT_ID,
    SELECTION_MAX_PIXELS,
    SELECTION_MAX_POLYGONS,
    SELECTION_MAX_TILES,
    SELECTION_MAX_VERTICES,
)
from earth_similarity_explorer.shared import ReleaseMetadata


# SELECTION MODEL
class Selection(MultiPolygon):
    """Polygons that select pixels, as a GeoJSON MultiPolygon in the area's UTM metres."""

    # Reject NaN and infinite coordinates, which JSON parsing in Python lets through
    model_config = ConfigDict(allow_inf_nan=False)

    @model_validator(mode="after")
    def check_size(self) -> Self:
        """Reject a selection with more polygons or vertices than the API masks."""
        # Count the polygons and the positions of all their rings (outer rings and holes)
        vertex_count: int = sum(
            len(ring) for polygon in self.coordinates for ring in polygon
        )
        if len(self.coordinates) > SELECTION_MAX_POLYGONS:
            raise ValueError(f"At most {SELECTION_MAX_POLYGONS} polygons")
        if vertex_count > SELECTION_MAX_VERTICES:
            raise ValueError(f"At most {SELECTION_MAX_VERTICES} vertices")
        return self

    @cached_property
    def geometry(self) -> BaseGeometry:
        """The ground the selection covers as one valid shapely geometry, with overlapping polygons merged and self-crossing rings repaired, built once on first use."""
        # The structure method merges overlapping polygons, splits a ring that crosses
        # itself (a lasso drawn as a figure eight) into the parts it encloses and drops
        # rings that enclose nothing
        return shapely.make_valid(
            geometry=shape(context=self), method="structure", keep_collapsed=False
        )


# LEVEL CHOICE
def get_tile_boxes(metadata: ReleaseMetadata, level: int) -> np.ndarray:
    """Return the square each tile of a pyramid level covers in UTM metres, in the order of the level's tile list."""
    # A tile at level L spans 500 · 2^L raster pixels in each direction, counted from the
    # raster's top-left corner
    span_m: float = metadata.tile_size_px * 2**level * metadata.pixel_size_m
    cols, rows = np.array(object=metadata.tiles[level]).T
    return shapely.box(
        xmin=metadata.west + cols * span_m,
        ymin=metadata.north - (rows + 1) * span_m,
        xmax=metadata.west + (cols + 1) * span_m,
        ymax=metadata.north - rows * span_m,
    )


def find_touched_tiles(
    metadata: ReleaseMetadata, geometry: BaseGeometry, level: int
) -> list[tuple[int, int]]:
    """Return the column and row of every tile of a pyramid level that the selection reaches into."""
    tile_boxes: np.ndarray = get_tile_boxes(metadata=metadata, level=level)
    # Count a tile when the selection reaches into it, not when it only meets its edge
    is_touched: np.ndarray = shapely.intersects(
        a=geometry, b=tile_boxes
    ) & ~shapely.touches(a=geometry, b=tile_boxes)
    return [
        tile
        for tile, tile_is_touched in zip(metadata.tiles[level], is_touched, strict=True)
        if tile_is_touched
    ]


def choose_selection_level(metadata: ReleaseMetadata, geometry: BaseGeometry) -> int:
    """Return the finest pyramid level at which the selection holds at most SELECTION_MAX_PIXELS pixels and reaches into at most SELECTION_MAX_TILES tiles."""
    # Measure the selection's ground inside the full-resolution tiles (in m²), since
    # squares of the raster without a pixel of the area have no tile
    selected_area_m2: float = shapely.area(
        geometry=shapely.intersection(
            a=geometry, b=get_tile_boxes(metadata=metadata, level=0)
        )
    ).sum()
    for level in range(len(metadata.tiles)):
        # Estimate the pixels from that ground, since a pixel at level L covers
        # 2^L × 2^L full-resolution pixels
        pixel_count: float = selected_area_m2 / (metadata.pixel_size_m * 2**level) ** 2
        tile_count: int = len(
            find_touched_tiles(metadata=metadata, geometry=geometry, level=level)
        )
        if pixel_count <= SELECTION_MAX_PIXELS and tile_count <= SELECTION_MAX_TILES:
            return level
    # The coarsest level holds the whole raster in one tile, so it is within both budgets
    # unless SELECTION_MAX_PIXELS is set below one tile's pixels
    return len(metadata.tiles) - 1


# SELECTED PIXELS
def find_selected_pixels(
    release_dir: Path, metadata: ReleaseMetadata, geometry: BaseGeometry, level: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return the stage-1 code, the stage-2 code and the inverse length of every pixel of the area whose centre lies inside the selection, read from the code tiles of one pyramid level."""
    # A pixel at level L is 2^L full-resolution pixels wide, and a tile 500 such pixels
    pixel_size_m: float = metadata.pixel_size_m * 2**level
    span_m: float = metadata.tile_size_px * pixel_size_m
    # Start from an empty array, so a selection outside every tile gives no pixels
    selected_ids: list[np.ndarray] = [np.empty(shape=0, dtype=np.uint32)]
    selected_bytes: list[np.ndarray] = [np.empty(shape=0, dtype=np.uint8)]
    for col, row in find_touched_tiles(
        metadata=metadata, geometry=geometry, level=level
    ):
        packed_ids, inverse_length_bytes = decode_code_tile(
            png=(
                release_dir / CODE_TILES_DIR / str(level) / f"{col}_{row}.png"
            ).read_bytes()
        )
        # Mark the tile pixels whose centres lie inside the selection, on the tile's own
        # grid from its top-left corner
        is_inside: np.ndarray = geometry_mask(
            geometries=[geometry],
            out_shape=packed_ids.shape,
            transform=from_origin(
                west=metadata.west + col * span_m,
                north=metadata.north - row * span_m,
                xsize=pixel_size_m,
                ysize=pixel_size_m,
            ),
            invert=True,
        )
        # Keep the marked pixels that belong to the area
        is_selected: np.ndarray = is_inside & (packed_ids != NO_SEGMENT_ID)
        selected_ids.append(packed_ids[is_selected])
        selected_bytes.append(inverse_length_bytes[is_selected])
    stage1_codes, stage2_codes = split_code_ids(
        packed_ids=np.concatenate(selected_ids), stage2_bits=metadata.stage2_bits
    )
    return (
        stage1_codes,
        stage2_codes,
        decode_inverse_lengths(
            inverse_length_bytes=np.concatenate(selected_bytes), metadata=metadata
        ),
    )


def get_code_weights(
    codes: np.ndarray, inverse_lengths: np.ndarray, code_count: int
) -> np.ndarray:
    """Return the sum of the inverse lengths of the selected pixels with each code of one stage, one weight per code in ID order."""
    return np.bincount(codes, weights=inverse_lengths, minlength=code_count)


# CODE TILES
def decode_code_tile(png: bytes) -> tuple[np.ndarray, np.ndarray]:
    """Return the packed ID and the inverse length byte of every pixel of a code tile's PNG."""
    # Read the RGBA pixels (height × width × 4). Pillow keeps the alpha byte apart from
    # the colour, so R, G and B come back exactly as written.
    rgba: np.ndarray = np.asarray(a=Image.open(fp=BytesIO(initial_bytes=png)))
    # Join R, G and B (high byte first) to the packed 24-bit ID
    packed_ids: np.ndarray = (
        rgba[..., 0].astype(dtype=np.uint32) << 16
        | rgba[..., 1].astype(dtype=np.uint32) << 8
        | rgba[..., 2]
    )
    return packed_ids, rgba[..., 3]


def decode_inverse_lengths(
    inverse_length_bytes: np.ndarray, metadata: ReleaseMetadata
) -> np.ndarray:
    """Return the inverse length that each pixel's inverse length byte stands for."""
    # Map the bytes 0 to 255 linearly back onto the release's range of inverse lengths
    byte_shares: np.ndarray = inverse_length_bytes / INVERSE_LENGTH_BYTE_MAX
    return metadata.inverse_length_min + byte_shares * (
        metadata.inverse_length_max - metadata.inverse_length_min
    )


def split_code_ids(
    packed_ids: np.ndarray, stage2_bits: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the stage-1 code (the upper bits) and the stage-2 code (the lowest stage2_bits bits) of each packed ID."""
    return packed_ids >> stage2_bits, packed_ids & (2**stage2_bits - 1)

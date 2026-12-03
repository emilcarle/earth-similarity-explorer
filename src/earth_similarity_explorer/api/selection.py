"""Selections of pixels by polygons read from an area's code tiles."""

from io import BytesIO
from typing import Self

import numpy as np
from geojson_pydantic import MultiPolygon
from PIL import Image
from pydantic import ConfigDict, model_validator

from earth_similarity_explorer.settings import (
    SELECTION_MAX_POLYGONS,
    SELECTION_MAX_VERTICES,
)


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


def split_code_ids(
    packed_ids: np.ndarray, stage2_bits: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the stage-1 code (the upper bits) and the stage-2 code (the lowest stage2_bits bits) of each packed ID."""
    return packed_ids >> stage2_bits, packed_ids & (2**stage2_bits - 1)

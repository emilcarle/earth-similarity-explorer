"""Code that the pipeline and the API share."""

from pathlib import Path

import numpy as np
from pydantic import (
    BaseModel,
    ConfigDict,
    NonNegativeInt,
    PositiveFloat,
    PositiveInt,
)

from earth_similarity_explorer.settings import CODEBOOK_DTYPE, EMBEDDING_BANDS


class ReleaseMetadata(BaseModel):
    """Contains metadata about a release."""

    # Rejecting unknown fields, so a typo in a field name fails instead of being dropped
    model_config = ConfigDict(frozen=True, extra="forbid")

    # The area's UTM zone as an EPSG code, e.g. 32632 for zone 32N
    epsg: PositiveInt
    # Top-left corner of the code raster in UTM metres
    west: float
    north: float
    pixel_size_m: PositiveFloat
    # Size of the code raster in pixels
    width: PositiveInt
    height: PositiveInt
    # Codes in each stage of the codebook (K1 and K2)
    stage1_codes: PositiveInt
    stage2_codes: PositiveInt
    # A pixel's packed ID holds its stage-2 code in this many lowest bits and its
    # stage-1 code in the bits above them
    stage2_bits: PositiveInt
    # Side of the square code tiles in pixels, and per pyramid level (from full resolution
    # up, each level half as fine as the one before) the column and row of every tile that
    # holds pixels of the area, counted from the code raster's top-left corner
    tile_size_px: PositiveInt
    tiles: list[list[tuple[NonNegativeInt, NonNegativeInt]]]
    # The inverse lengths that a code tile's alpha byte stands for at 0 and at 255
    inverse_length_min: PositiveFloat
    inverse_length_max: PositiveFloat
    # A search's stage-1 and stage-2 scores lie between minus and plus these bounds (the
    # length of the longest code in each stage), so the API and the page map them onto
    # 16-bit integers on the same ranges
    stage1_score_bound: PositiveFloat
    stage2_score_bound: PositiveFloat


def load_codebook(
    path: Path, stage1_codes: int, stage2_codes: int
) -> tuple[np.ndarray, np.ndarray]:
    """Read a release's codebook file into its stage-1 means and its stage-2 codes."""
    # Read the float32 values as one code per row ((K1 + K2) × 64)
    # The reshape fails if the file doesn't hold exactly K1 + K2 codes
    codebook: np.ndarray = np.reshape(
        np.fromfile(file=path, dtype=CODEBOOK_DTYPE),
        shape=(stage1_codes + stage2_codes, len(EMBEDDING_BANDS)),
    )
    # Split the stage-1 means (first K1 rows) from the stage-2 codes (the rest)
    return codebook[:stage1_codes], codebook[stage1_codes:]

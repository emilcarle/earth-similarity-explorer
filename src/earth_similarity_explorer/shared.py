"""Metadata of a release that the pipeline writes and the API reads.

A release holds the files that the search API and the web page serve for one area. These
are the metadata as a JSON file, the codebook as a binary file and the code tiles as PNG
files.

Terms:
    code raster: Raster of the area's pixels in its UTM zone. Every pixel of the raster
        holds its stage-1 code and its stage-2 code.
    packed ID: A pixel's two codes joined into one integer of CODE_ID_BITS bits. The
        stage-2 code fills the lowest stage2_bits bits and the stage-1 code fills the
        bits above them. Pixels outside the area hold NO_CODE_ID.
    inverse length: 1 over the length of a pixel's stage-1 mean plus its stage-2 code.
        Multiplying this sum by the inverse length gives the pixel's approximation.
    inverse length byte: A pixel's inverse length stored as one byte. The lowest byte
        stands for the release's smallest inverse length and INVERSE_LENGTH_BYTE_MAX
        for its largest.
    code tile: Square RGBA PNG that covers a block of the code raster. R, G and B hold
        each pixel's packed ID with the high byte first, and A holds its inverse length
        byte. The release stores each tile in CODE_TILES_DIR as
        <level>/<column>_<row>.png.
    pyramid level: Resolution of the code tiles. Level 0 has the code raster's full
        resolution and each higher level is half as fine as the level below. At level
        L one tile pixel stands for a block of 2^L × 2^L pixels of the code raster.
    score bound: Length of a stage's longest code, where a stage-1 code counts by its
        mean. No search can score a code of that stage beyond plus or minus the bound.

Terms of the codebook are defined in pipeline.codebook.
"""

from pydantic import (
    BaseModel,
    ConfigDict,
    NonNegativeInt,
    PositiveFloat,
    PositiveInt,
)


class ReleaseMetadata(BaseModel):
    """Metadata of an area's release as its metadata file holds it.

    Attributes:
        epsg: EPSG code of the area's UTM zone.
        west: West edge of the code raster in UTM metres.
        north: North edge of the code raster in UTM metres.
        pixel_size_m: Side of a code raster pixel in metres.
        width: Width of the code raster in pixels.
        height: Height of the code raster in pixels.
        stage1_codes: Number of stage-1 codes (K1).
        stage2_codes: Number of stage-2 codes (K2).
        stage2_bits: Number of lowest bits of a packed ID that hold the stage-2 code.
        tile_size_px: Side of a code tile in pixels.
        tiles: Code tiles that hold pixels of the area, as one list per pyramid level
            from level 0 up (list of lists of (column, row) pairs). Columns and rows
            count from the code raster's top-left corner.
        inverse_length_min: Inverse length that the lowest inverse length byte stands
            for.
        inverse_length_max: Inverse length that the highest inverse length byte stands
            for.
        stage1_score_bound: Score bound of the stage-1 codes.
        stage2_score_bound: Score bound of the stage-2 codes.
        size_bytes: Total size in bytes of the codebook file and the code tiles.
    """

    # Rejecting unknown fields, so a typo in a field name fails instead of being dropped
    model_config = ConfigDict(frozen=True, extra="forbid")

    epsg: PositiveInt
    west: float
    north: float
    pixel_size_m: PositiveFloat
    width: PositiveInt
    height: PositiveInt
    stage1_codes: PositiveInt
    stage2_codes: PositiveInt
    stage2_bits: PositiveInt
    tile_size_px: PositiveInt
    tiles: list[list[tuple[NonNegativeInt, NonNegativeInt]]]
    inverse_length_min: PositiveFloat
    inverse_length_max: PositiveFloat
    stage1_score_bound: PositiveFloat
    stage2_score_bound: PositiveFloat
    size_bytes: PositiveInt

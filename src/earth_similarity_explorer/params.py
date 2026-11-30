"""Pipeline parameters from params.yaml, and their validation."""

from itertools import pairwise
from pathlib import Path
from typing import Annotated, Any, Self

import yaml
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from earth_similarity_explorer.config import ParamOverrides
from earth_similarity_explorer.settings import (
    CODE_ID_BITS,
    CODES_NODATA,
    EMBEDDING_PIXEL_SIZE_M,
    PARAMS_PATH,
)


# HELPER FUNCTIONS
def check_increasing[T: float](values: list[T]) -> list[T]:
    """Check that a list strictly increases, so it is sorted and has no duplicates."""
    if any(a >= b for a, b in pairwise(values)):
        raise ValueError("values must strictly increase")
    return values


# TYPES
type PositiveInt = Annotated[int, Field(strict=True, gt=0)]
# The share of its error that a k-means iteration must remove for training to go on
type Tolerance = Annotated[float, Field(gt=0, lt=1)]
# A non-empty, sorted list without duplicates, whose items have the type T
type IncreasingList[T] = Annotated[
    list[T], Field(min_length=1), AfterValidator(check_increasing)
]


# PARAMETER SECTIONS
class ExportParams(BaseModel):
    """The export of the embeddings from Earth Engine in square tiles."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    # Whole pixels only, so every tile edge lies on the embedding pixel grid
    tile_size_m: int = Field(strict=True, gt=0, multiple_of=EMBEDDING_PIXEL_SIZE_M)


class GridParams(BaseModel):
    """The grid baseline of square cells with mean embeddings."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    # Whole pixels only, so every cell edge lies on the embedding pixel grid
    cell_size_m: int = Field(strict=True, gt=0, multiple_of=EMBEDDING_PIXEL_SIZE_M)


class ScanParams(BaseModel):
    """The held-out evaluation pixels, the pilot and the rarity scan on the pilot."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    evaluation_pixels: PositiveInt
    pilot_pixels: PositiveInt
    codes: PositiveInt
    tolerance: Tolerance
    max_iterations: PositiveInt


class SampleParams(BaseModel):
    """The training sample, drawn with the weight rarity to the power of alpha."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    points_per_code: PositiveInt
    # 0 draws a uniform sample, and larger values lean towards rare pixels
    alphas: IncreasingList[Annotated[float, Field(ge=0)]]


class SweepParams(BaseModel):
    """The two-stage codebooks to train, one per count of stage-1 bits and alpha."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    # Bits of a pixel's ID, at most what the ID tiles hold. The fixture uses fewer, since
    # its samples are too small for the many stage-2 codes of 24 bits
    id_bits: int = Field(strict=True, ge=2, le=CODE_ID_BITS)
    # Stage 2 gets the remaining bits of the pixel ID
    stage1_bits: IncreasingList[Annotated[int, Field(strict=True, ge=1)]]
    tolerance: Tolerance
    max_iterations: PositiveInt

    @model_validator(mode="after")
    def check_stage2_keeps_a_bit(self) -> Self:
        """Check that every split leaves stage 2 at least one bit of the pixel ID."""
        if max(self.stage1_bits) >= self.id_bits:
            raise ValueError("stage1_bits must be smaller than id_bits")
        return self

    @model_validator(mode="after")
    def check_codes_fit_the_code_raster(self) -> Self:
        """Check that every code ID of every split stays below the code raster's no-data value."""
        # The largest stage-1 ID stays free for pixels outside the area
        largest_stage1_id: int = 2 ** max(self.stage1_bits) - 2
        largest_stage2_id: int = 2 ** (self.id_bits - min(self.stage1_bits)) - 1
        if max(largest_stage1_id, largest_stage2_id) >= CODES_NODATA:
            raise ValueError("every code ID must be smaller than 65,535")
        return self


class EvaluationParams(BaseModel):
    """The class queries, the rarity bands and the fidelity score."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    max_queries_per_class: PositiveInt
    max_queries_per_polygon: PositiveInt
    band_percentiles: IncreasingList[float]
    queries_per_band: PositiveInt
    shares_percent: IncreasingList[Annotated[float, Field(gt=0, le=100)]]
    score_bins: PositiveInt
    bootstrap_resamples: PositiveInt
    confidence: float = Field(gt=0, lt=1)

    @field_validator("band_percentiles")
    @classmethod
    def check_bands_cover_all_pixels(cls, value: list[float]) -> list[float]:
        """Check that the band edges start at 0 and end at 100, so every pixel has a band."""
        if value[0] != 0 or value[-1] != 100:
            raise ValueError("band_percentiles must start at 0 and end at 100")
        return value

    @model_validator(mode="after")
    def check_queries_per_polygon(self) -> Self:
        """Check that one polygon cannot take more queries than its whole class."""
        if self.max_queries_per_polygon > self.max_queries_per_class:
            raise ValueError(
                "max_queries_per_polygon must not exceed max_queries_per_class"
            )
        return self


class Params(BaseModel):
    """All tuned parameters, one section per pipeline stage."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    areas: list[str] = Field(min_length=1)
    export: ExportParams
    grid: GridParams
    scan: ScanParams
    sample: SampleParams
    sweep: SweepParams
    evaluation: EvaluationParams

    @model_validator(mode="after")
    def check_cells_fit_into_tiles(self) -> Self:
        """Check that whole grid cells fill a tile, so no cell crosses a tile edge."""
        if self.export.tile_size_m % self.grid.cell_size_m != 0:
            raise ValueError(
                "export.tile_size_m must be a multiple of grid.cell_size_m"
            )
        return self


def load_params(
    params_yaml_path: Path = PARAMS_PATH, overrides: ParamOverrides | None = None
) -> Params:
    """Read and validate params.yaml (by default the one in the project root).

    With an area's overrides, their values replace those of params.yaml before
    validation, so an override that breaks a rule fails like an invalid params.yaml.
    """
    data: Any = yaml.safe_load(stream=params_yaml_path.read_text(encoding="utf-8"))
    # Replace only the overridden keys and keep the rest of each section
    if overrides is not None:
        for section, values in overrides.model_dump().items():
            data[section] = data[section] | values
    return Params.model_validate(obj=data)

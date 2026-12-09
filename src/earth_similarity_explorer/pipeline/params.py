"""Pipeline parameters, read from params.yaml and validated.

Terms of the codebook are defined in pipeline.codebook, those of the scoring in
pipeline.scoring, those of the sampling in pipeline.stages.sampling and those of the
sweep in pipeline.stages.training.
"""

from itertools import pairwise
from pathlib import Path
from typing import Annotated, Any, Self

import yaml
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    PositiveFloat,
    field_validator,
    model_validator,
)

from earth_similarity_explorer.pipeline.config import ParamOverrides
from earth_similarity_explorer.settings import (
    CODE_ID_BITS,
    CODE_TILE_SIZE_PX,
    CODES_NODATA,
    EMBEDDING_PIXEL_SIZE_M,
    PARAMS_PATH,
)


# HELPER FUNCTIONS
def check_increasing[T: float](values: list[T]) -> list[T]:
    """Check that a list strictly increases.

    Args:
        values: The list to check (list of numbers).

    Returns:
        The unchanged list.

    Raises:
        ValueError: An item is not larger than the item before it.
    """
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
    """Parameters of the export of the embeddings from Earth Engine.

    Attributes:
        tile_size_m: Side of the square export tiles in metres. The side must span a
            whole number of code tiles.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    tile_size_m: int = Field(
        strict=True, gt=0, multiple_of=CODE_TILE_SIZE_PX * EMBEDDING_PIXEL_SIZE_M
    )


class ScanParams(BaseModel):
    """Parameters of the held-out pixels and the scan codebook trained on the pilot.

    Attributes:
        evaluation_pixels: Number of random pixels held out of all training for the
            evaluation.
        pilot_pixels: Number of other random pixels that the scan codebook is trained
            on.
        codes: Number of codes of the scan codebook.
        tolerance: Smallest share of the error that one k-means iteration of the scan
            codebook must remove for the training to go on (0 to 1).
        max_iterations: Most k-means iterations of the scan codebook.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    evaluation_pixels: PositiveInt
    pilot_pixels: PositiveInt
    codes: PositiveInt
    tolerance: Tolerance
    max_iterations: PositiveInt


class SampleParams(BaseModel):
    """Parameters of the training samples drawn with the weight rarity^alpha.

    Attributes:
        points_per_code: Number of sample pixels per stage-1 code. A sample holds
            points_per_code times K1 pixels.
        alphas: Exponents of the draw weight rarity^alpha with one sample pool each
            (list of floats of at least 0, increasing).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    points_per_code: PositiveInt
    alphas: IncreasingList[Annotated[float, Field(ge=0)]]


class SweepParams(BaseModel):
    """Parameters of the two-stage codebooks to train for every split and alpha.

    A split with b stage-1 bits has 2^b - 1 stage-1 codes and 2^(id_bits - b) stage-2
    codes.

    Attributes:
        id_bits: Number of bits that a pixel's two codes share between them (2 to
            CODE_ID_BITS).
        stage1_bits: Number of stage-1 bits of each split (list of ints of at least 1,
            increasing).
        tolerance: Smallest share of the error that one k-means iteration of either
            stage must remove for the training to go on (0 to 1).
        max_iterations: Most k-means iterations of each stage.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    id_bits: int = Field(strict=True, ge=2, le=CODE_ID_BITS)
    stage1_bits: IncreasingList[Annotated[int, Field(strict=True, ge=1)]]
    tolerance: Tolerance
    max_iterations: PositiveInt

    @model_validator(mode="after")
    def check_stage2_keeps_a_bit(self) -> Self:
        """Check that every split leaves stage 2 at least one bit of the pixel ID.

        Returns:
            The unchanged parameters (SweepParams).

        Raises:
            ValueError: A split has at least id_bits stage-1 bits.
        """
        if max(self.stage1_bits) >= self.id_bits:
            raise ValueError("stage1_bits must be smaller than id_bits")
        return self

    @model_validator(mode="after")
    def check_codes_fit_the_code_raster(self) -> Self:
        """Check that every split's code IDs stay below the code raster's no-data.

        The largest stage-1 ID of a split is 2^b - 2 because the ID 2^b - 1 marks pixels
        outside the area.

        Returns:
            The unchanged parameters (SweepParams).

        Raises:
            ValueError: A stage-1 or stage-2 code ID reaches CODES_NODATA.
        """
        # The largest stage-1 ID stays free for pixels outside the area
        largest_stage1_id: int = 2 ** max(self.stage1_bits) - 2
        largest_stage2_id: int = 2 ** (self.id_bits - min(self.stage1_bits)) - 1
        if max(largest_stage1_id, largest_stage2_id) >= CODES_NODATA:
            raise ValueError("every code ID must be smaller than 65,535")
        return self


class EvaluationParams(BaseModel):
    """Parameters of the evaluation.

    Attributes:
        band_percentiles: Edges of the rarity bands as percentiles of the evaluation
            pixels' rarity (list of floats from 0 to 100, increasing).
        signature_alphas: Alphas of the signature matrix that the class searches are
            compared at (list of floats of at least 0, increasing).
        bootstrap_resamples: Number of resamples of the classes for the confidence
            interval of C.
        confidence: Share of the resampled scores inside the confidence interval (0 to
            1).
        query_alphas: Alphas of the signature matrix that the pixel and patch queries
            are compared at (list of positive floats, increasing).
        queries_per_class: Number of pixel queries and of patch queries per class.
        scored_pixels: Number of evaluation pixels that the pixel and patch queries
            rank.
        patch_radius_px: Pixels between a patch query's pixel and each edge of its
            square window.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    band_percentiles: IncreasingList[float]
    signature_alphas: IncreasingList[Annotated[float, Field(ge=0)]]
    bootstrap_resamples: PositiveInt
    confidence: float = Field(gt=0, lt=1)
    query_alphas: IncreasingList[PositiveFloat]
    queries_per_class: PositiveInt
    scored_pixels: PositiveInt
    patch_radius_px: PositiveInt

    @field_validator("band_percentiles")
    @classmethod
    def check_bands_cover_all_pixels(cls, value: list[float]) -> list[float]:
        """Check that the band edges start at 0 and end at 100.

        Every pixel then lies in a band.

        Args:
            value: Edges of the rarity bands as percentiles (list of floats).

        Returns:
            The unchanged edges.

        Raises:
            ValueError: The edges don't start at 0 or don't end at 100.
        """
        if value[0] != 0 or value[-1] != 100:
            raise ValueError("band_percentiles must start at 0 and end at 100")
        return value


class SignatureParams(BaseModel):
    """Parameters of the signature that every search ranks the pixels by.

    An alpha is the share of the mean variance of the bands that is added to every
    band's variance before the covariance is inverted.

    Attributes:
        class_alpha: Alpha of a selection without clicked cells and drawn polygons,
            such as a class (positive).
        ground_alpha: Alpha of a selection of clicked cells and drawn polygons only
            (positive).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    class_alpha: PositiveFloat
    ground_alpha: PositiveFloat


class Params(BaseModel):
    """All tuned parameters with one attribute per section of params.yaml.

    Attributes:
        areas: Ids of the areas that the pipeline builds (list of str).
        export: Parameters of the export (ExportParams).
        scan: Parameters of the held-out pixels and the scan codebook (ScanParams).
        sample: Parameters of the training samples (SampleParams).
        sweep: Parameters of the codebooks to train (SweepParams).
        evaluation: Parameters of the evaluation (EvaluationParams).
        signature: Parameters of the signature (SignatureParams).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    areas: list[str] = Field(min_length=1)
    export: ExportParams
    scan: ScanParams
    sample: SampleParams
    sweep: SweepParams
    evaluation: EvaluationParams
    signature: SignatureParams


def load_params(
    params_yaml_path: Path = PARAMS_PATH, overrides: ParamOverrides | None = None
) -> Params:
    """Read the pipeline parameters from params.yaml and validate them.

    An area's overrides replace single keys of a section before the validation. An
    override that breaks a rule therefore fails like an invalid params.yaml.

    Args:
        params_yaml_path: YAML file with the sections areas, export, scan, sample,
            sweep, evaluation and signature.
        overrides: Values of params.yaml that differ for one area (ParamOverrides) or
            None.

    Returns:
        The validated parameters (Params).

    Raises:
        pydantic.ValidationError: A value is missing, unknown or breaks a rule.
    """
    data: Any = yaml.safe_load(stream=params_yaml_path.read_text(encoding="utf-8"))
    # Replace only the overridden keys and keep the rest of each section
    if overrides is not None:
        for section, values in overrides.model_dump().items():
            data[section] = data[section] | values
    return Params.model_validate(obj=data)

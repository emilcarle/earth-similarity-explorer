"""Study area configuration and validation."""

import argparse
from pathlib import Path
from typing import Annotated, Any

import yaml
from pydantic import BaseModel, ConfigDict, Field

from earth_similarity_explorer.settings import (
    AREA_NAME_MAX_LENGTH,
    AREAS_DIR,
    FIRST_EMBEDDING_YEAR,
    LAST_EMBEDDING_YEAR,
)


class ParamOverrides(BaseModel):
    """Values of params.yaml that differ for one area, by section and key.

    Only the codebook sections can differ, so every area shares one export tile grid
    and one grid baseline. The values are validated after merging, by load_params.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    scan: dict[str, Any] = {}
    sample: dict[str, Any] = {}
    sweep: dict[str, Any] = {}
    evaluation: dict[str, Any] = {}


class AreaConfig(BaseModel):
    """The definition of a study area with id, name, year, boundary and evaluation classes.

    The paths of the boundary and the class polygons are relative to the repository
    root and not checked here.
    """

    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)

    # Lowercase letters and digits joined by single hyphens, since the id becomes
    # part of folder and storage paths
    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=1, max_length=AREA_NAME_MAX_LENGTH)
    year: int = Field(strict=True, ge=FIRST_EMBEDDING_YEAR, le=LAST_EMBEDDING_YEAR)
    boundary: Path
    # The GeoJSON file of each class's polygons. Class names are lowercase words, since
    # they become labels in reports and metrics files
    evaluation_classes: dict[
        Annotated[str, Field(pattern=r"^[a-z]+( [a-z]+)*$")], Path
    ] = Field(min_length=1)
    overrides: ParamOverrides = ParamOverrides()


def load_area_config(config_yaml_path: Path) -> AreaConfig:
    """Read an area config from a YAML file and validate it.

    The file must be named after the area's id, e.g. ``areas/schlehdorf.yaml`` for
    the id ``schlehdorf``.

    Raises:
        FileNotFoundError: the file does not exist.
        pydantic.ValidationError: a field is missing, unknown or invalid.
        ValueError: the file name does not match the id.
    """
    text: str = config_yaml_path.read_text(encoding="utf-8")
    data: Any = yaml.safe_load(stream=text)
    config: AreaConfig = AreaConfig.model_validate(obj=data)

    # A copied file with an unchanged id would overwrite another area's outputs
    if config.id != config_yaml_path.stem:
        raise ValueError(
            f"{config_yaml_path}: id {config.id!r} does not match the file name "
            f"{config_yaml_path.stem!r}"
        )

    return config


def load_area_from_command_line(
    parser: argparse.ArgumentParser,
) -> tuple[AreaConfig, argparse.Namespace]:
    """Return the config of the area named on the command line, and all parsed arguments.

    The parser comes from the stage, with its description and any options of its own.
    """
    parser.add_argument("area_id", help="id of an area config in areas/")
    args: argparse.Namespace = parser.parse_args()
    return load_area_config(config_yaml_path=AREAS_DIR / f"{args.area_id}.yaml"), args

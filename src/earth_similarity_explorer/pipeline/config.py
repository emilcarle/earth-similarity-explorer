"""Study area configs, read from YAML files and validated."""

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
    """Values of params.yaml that one area overrides in each section.

    The export section cannot differ between areas. load_params validates the values
    after merging them into params.yaml.

    Attributes:
        scan: Keys and values of the scan section for this area (dict from key to
            value).
        sample: Keys and values of the sample section for this area (dict from key to
            value).
        sweep: Keys and values of the sweep section for this area (dict from key to
            value).
        evaluation: Keys and values of the evaluation section for this area (dict from
            key to value).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    scan: dict[str, Any] = {}
    sample: dict[str, Any] = {}
    sweep: dict[str, Any] = {}
    evaluation: dict[str, Any] = {}


class AreaConfig(BaseModel):
    """The definition of a study area read from its YAML config.

    The paths of the boundary and the class files are relative to the project root. This
    class does not check whether the files exist.

    Attributes:
        id: The area's id in lowercase letters and digits joined by single hyphens.
        name: The area's name of 1 to AREA_NAME_MAX_LENGTH characters.
        year: Year of the embeddings from FIRST_EMBEDDING_YEAR to LAST_EMBEDDING_YEAR.
        boundary: GeoJSON file of the area's boundary.
        evaluation_classes: GeoJSON file of the OSM polygons of each evaluation class
            (dict from class name in lowercase words to Path, at least one class).
        overrides: Values of params.yaml that differ for this area (ParamOverrides).
    """

    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)

    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=1, max_length=AREA_NAME_MAX_LENGTH)
    year: int = Field(strict=True, ge=FIRST_EMBEDDING_YEAR, le=LAST_EMBEDDING_YEAR)
    boundary: Path
    evaluation_classes: dict[
        Annotated[str, Field(pattern=r"^[a-z]+( [a-z]+)*$")], Path
    ] = Field(min_length=1)
    overrides: ParamOverrides = ParamOverrides()


def load_area_config(config_yaml_path: Path) -> AreaConfig:
    """Read an area config from a YAML file and validate it.

    Args:
        config_yaml_path: YAML file of the config whose name is the area's id.

    Returns:
        The validated config (AreaConfig).

    Raises:
        FileNotFoundError: The file does not exist.
        pydantic.ValidationError: A field is missing, unknown or invalid.
        ValueError: The file name does not match the id.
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
    """Return the config of the area named on the command line and all parsed arguments.

    The function adds the area id as the first positional argument to the parser. It
    reads the config from the area's YAML file in AREAS_DIR.

    Args:
        parser: The stage's command line parser (argparse.ArgumentParser).

    Returns:
        config: The validated config of the named area (AreaConfig).
        args: All parsed arguments (argparse.Namespace).
    """
    parser.add_argument("area_id", help="id of an area config in inputs/areas/")
    args: argparse.Namespace = parser.parse_args()
    return load_area_config(config_yaml_path=AREAS_DIR / f"{args.area_id}.yaml"), args

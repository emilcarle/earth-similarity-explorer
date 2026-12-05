"""Tests of the area config (pipeline.config)."""

from pathlib import Path

import pytest
import yaml
from pydantic import ValidationError

from earth_similarity_explorer.pipeline.config import AreaConfig, load_area_config
from earth_similarity_explorer.settings import LAST_EMBEDDING_YEAR

VALID_CONFIG: dict[str, object] = {
    "id": "test-area",
    "name": "Test area",
    "year": 2024,
    "boundary": "inputs/boundaries/test-area/boundary.geojson",
    "evaluation_classes": {
        "solar parks": "inputs/evaluation_classes/test-area/solar-parks.geojson"
    },
}


# HELPER FUNCTIONS
def write_config(directory: Path, **changes: object) -> Path:
    """Write the valid test config with some keys changed as test-area.yaml.

    Args:
        directory: Folder that gets the file test-area.yaml.
        **changes: New values of the config keys to replace or add.

    Returns:
        Path of the written YAML file.
    """
    path: Path = directory / "test-area.yaml"
    path.write_text(data=yaml.safe_dump(data=VALID_CONFIG | changes), encoding="utf-8")
    return path


# TESTS
def test_valid_config_loads(tmp_path: Path) -> None:
    """A valid config loads with its values."""
    config: AreaConfig = load_area_config(
        config_yaml_path=write_config(directory=tmp_path)
    )

    assert config.id == "test-area"
    assert config.year == 2024
    assert config.boundary == Path("inputs/boundaries/test-area/boundary.geojson")


@pytest.mark.parametrize(
    argnames=("field", "value"),
    argvalues=[
        ("id", "Test_Area"),
        ("year", LAST_EMBEDDING_YEAR + 1),
        ("year", "2024"),
        ("yaer", 2024),
        ("evaluation_classes", {}),
        ("evaluation_classes", {"Solar_Parks": "solar-parks.geojson"}),
        # Every area shares one export tile grid
        ("overrides", {"export": {"tile_size_m": 10000}}),
    ],
    ids=[
        "id-format",
        "year-out-of-range",
        "year-as-string",
        "unknown-key",
        "no-classes",
        "class-name-format",
        "override-of-shared-section",
    ],
)
def test_invalid_config_fails(tmp_path: Path, field: str, value: object) -> None:
    """An invalid value fails with one ValidationError that names the invalid field."""
    with pytest.raises(expected_exception=ValidationError) as exc_info:
        load_area_config(
            config_yaml_path=write_config(directory=tmp_path, **{field: value})
        )
    # Check that there is exactly one error, on the changed field or inside it
    assert [error["loc"][0] for error in exc_info.value.errors()] == [field]


def test_file_name_must_match_id(tmp_path: Path) -> None:
    """A config whose file name differs from its id fails to load."""
    path: Path = write_config(directory=tmp_path).rename(
        target=tmp_path / "other-area.yaml"
    )

    with pytest.raises(
        expected_exception=ValueError, match="does not match the file name"
    ):
        load_area_config(config_yaml_path=path)

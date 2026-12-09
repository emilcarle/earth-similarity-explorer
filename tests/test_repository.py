"""Tests of params.yaml and the files in inputs/ (configs and boundaries)."""

from pathlib import Path

import pytest

from earth_similarity_explorer.pipeline.boundary import load_boundary
from earth_similarity_explorer.pipeline.config import AreaConfig, load_area_config
from earth_similarity_explorer.pipeline.params import load_params

REPOSITORY_ROOT: Path = Path(__file__).parents[1]
AREAS_DIR: Path = REPOSITORY_ROOT / "inputs" / "areas"


# TESTS
@pytest.mark.parametrize(
    argnames="config_path",
    argvalues=sorted(AREAS_DIR.glob(pattern="*.yaml")),
    ids=lambda p: p.stem,
)
def test_area_config_and_boundary_are_valid(config_path: Path) -> None:
    """Every area config in inputs/areas/ is valid and names a valid boundary file."""
    config: AreaConfig = load_area_config(config_yaml_path=config_path)

    load_boundary(path=REPOSITORY_ROOT / config.boundary)
    # dvc.yaml finds the boundary by this name, not by reading the config
    assert config.boundary == Path("inputs/boundaries") / config.id / "boundary.geojson"


def test_params_are_valid_and_list_existing_areas() -> None:
    """params.yaml is valid with each area's overrides, and each area has a config."""
    for area_id in load_params(params_yaml_path=REPOSITORY_ROOT / "params.yaml").areas:
        config_path: Path = AREAS_DIR / f"{area_id}.yaml"
        assert config_path.is_file(), f"no config for {area_id!r}"

        load_params(
            params_yaml_path=REPOSITORY_ROOT / "params.yaml",
            overrides=load_area_config(config_yaml_path=config_path).overrides,
        )

"""Tests of params.yaml and the files in inputs/ (configs, boundaries, label sets).

Label sets are tested where their files are present, which in CI is the fixture's.
"""

from pathlib import Path

import pytest

from earth_similarity_explorer.pipeline.boundary import load_boundary
from earth_similarity_explorer.pipeline.config import AreaConfig, load_area_config
from earth_similarity_explorer.pipeline.label_sets import LabelSet, load_label_set
from earth_similarity_explorer.pipeline.params import load_params

REPOSITORY_ROOT: Path = Path(__file__).parents[1]
AREAS_DIR: Path = REPOSITORY_ROOT / "inputs" / "areas"
LABELS_DIR: Path = REPOSITORY_ROOT / "inputs" / "labels"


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
    # dvc.yaml finds the label sets by their folder
    for path in config.labels:
        assert path.parent == Path("inputs/labels") / config.id


def test_params_are_valid_and_list_existing_areas() -> None:
    """params.yaml is valid with each area's overrides, and each area has a config."""
    for area_id in load_params(params_yaml_path=REPOSITORY_ROOT / "params.yaml").areas:
        config_path: Path = AREAS_DIR / f"{area_id}.yaml"
        assert config_path.is_file(), f"no config for {area_id!r}"

        load_params(
            params_yaml_path=REPOSITORY_ROOT / "params.yaml",
            overrides=load_area_config(config_yaml_path=config_path).overrides,
        )


@pytest.mark.parametrize(
    argnames="label_set_path",
    argvalues=sorted(LABELS_DIR.glob(pattern="*/*.yaml")),
    ids=lambda p: f"{p.parent.name}/{p.stem}",
)
def test_label_set_is_valid_and_names_its_map(label_set_path: Path) -> None:
    """Every label set in inputs/labels/ is valid and its map file exists."""
    label_set: LabelSet = load_label_set(path=label_set_path)

    assert (label_set_path.parent / label_set.file).is_file()

"""Checks on params.yaml, the area configs, the boundaries and the class polygons."""

import json
from pathlib import Path
from typing import Any

import pytest
import shapely
from shapely import MultiPolygon, Polygon
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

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
    """Every area config in inputs/areas/ is valid and points to a valid boundary file."""
    config: AreaConfig = load_area_config(config_yaml_path=config_path)

    load_boundary(path=REPOSITORY_ROOT / config.boundary)
    # dvc.yaml finds the boundary by this name, not by reading the config
    assert config.boundary == Path("inputs/boundaries") / config.id / "boundary.geojson"


@pytest.mark.parametrize(
    argnames=("config_path", "class_name"),
    argvalues=[
        (path, name)
        for path in sorted(AREAS_DIR.glob(pattern="*.yaml"))
        for name in load_area_config(config_yaml_path=path).evaluation_classes
    ],
    ids=lambda value: value.stem if isinstance(value, Path) else value,
)
def test_class_file_is_valid(config_path: Path, class_name: str) -> None:
    """Every evaluation class has a file of valid OSM polygons in its area's class folder."""
    config: AreaConfig = load_area_config(config_yaml_path=config_path)
    path: Path = config.evaluation_classes[class_name]

    # dvc.yaml lists the area's class folder as an input, so every file must lie in it
    assert path == (
        Path("inputs/evaluation_classes")
        / config.id
        / f"{class_name.replace(' ', '-')}.geojson"
    )
    collection: dict[str, Any] = json.loads(
        s=(REPOSITORY_ROOT / path).read_text(encoding="utf-8")
    )
    polygons: list[BaseGeometry] = [
        shape(context=feature["geometry"]) for feature in collection["features"]
    ]

    # The evaluation leaves out the clicked polygon, so a class needs at least two
    assert len(polygons) >= 2
    assert all(isinstance(p, Polygon | MultiPolygon) and p.is_valid for p in polygons)
    # Coordinates beyond ±180°/±90° are not degrees, e.g. UTM metres
    assert shapely.box(xmin=-180, ymin=-90, xmax=180, ymax=90).covers(
        shapely.union_all(geometries=polygons)
    )
    # OSM data may only be published with its ODbL attribution
    assert "OpenStreetMap" in collection["licence"]


def test_params_are_valid_and_list_existing_areas() -> None:
    """params.yaml is valid with every listed area's overrides, and every area has a config."""
    for area_id in load_params(params_yaml_path=REPOSITORY_ROOT / "params.yaml").areas:
        config_path: Path = AREAS_DIR / f"{area_id}.yaml"
        assert config_path.is_file(), f"no config for {area_id!r}"

        load_params(
            params_yaml_path=REPOSITORY_ROOT / "params.yaml",
            overrides=load_area_config(config_yaml_path=config_path).overrides,
        )

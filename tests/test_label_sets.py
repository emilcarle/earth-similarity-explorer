"""Tests of the label sets (pipeline.label_sets)."""

from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pytest
import rasterio
import shapely
from pydantic import ValidationError
from rasterio.transform import from_origin

from earth_similarity_explorer.pipeline.label_sets import (
    LabelClass,
    LabelSet,
    read_window_classes,
)
from earth_similarity_explorer.settings import NO_CLASS

# A window of 3 × 4 pixels of 10 m in UTM zone 32N
UTM_CRS: str = "EPSG:32632"
WEST: int = 660_000
NORTH: int = 5_280_030
WINDOW_TRANSFORM: Any = from_origin(west=WEST, north=NORTH, xsize=10, ysize=10)
WINDOW_SHAPE: tuple[int, int] = (3, 4)


# HELPER FUNCTIONS
def build_label_set(file: str, class_column: str, codes: list[int | str]) -> LabelSet:
    """Build a label set with one class per code.

    Args:
        file: Name of the map's file.
        class_column: Column of the polygons that holds their class code.
        codes: The class codes in the order of the class list.

    Returns:
        The label set (LabelSet).
    """
    return LabelSet(
        name="Test",
        source="Test map",
        producer="Test producer",
        reference_year=2024,
        url="https://example.org",
        license="CC BY 4.0",
        attribution="Test attribution",
        changes="None",
        source_crs=UTM_CRS,
        file=file,
        class_column=class_column,
        classes=[LabelClass(code=code, name=f"Class {code}") for code in codes],
    )


# TESTS
def test_class_codes_must_be_unique() -> None:
    """A label set whose classes share a code fails to validate."""
    with pytest.raises(expected_exception=ValidationError):
        build_label_set(file="map.gpkg", class_column="code", codes=["B311", "B311"])


def test_polygons_give_their_class_to_the_pixels_whose_centre_they_hold(
    tmp_path: Path,
) -> None:
    """Polygons stored in WGS 84 classify the UTM pixels whose centre they hold."""
    # Polygon B311 touches column 2 but doesn't hold its centres. Polygon B512 covers
    # column 3
    polygons: gpd.GeoDataFrame = gpd.GeoDataFrame.from_dict(
        data={
            "code": ["B311", "B512"],
            "geometry": [
                shapely.box(xmin=WEST, ymin=NORTH - 20, xmax=WEST + 22, ymax=NORTH),
                shapely.box(
                    xmin=WEST + 30, ymin=NORTH - 30, xmax=WEST + 40, ymax=NORTH
                ),
            ],
        },
        geometry="geometry",
        crs=UTM_CRS,
    ).to_crs(crs="EPSG:4326")
    polygons.to_file(filename=tmp_path / "map.gpkg", driver="GPKG")

    classes: np.ndarray = read_window_classes(
        path=tmp_path / "map.yaml",
        label_set=build_label_set(
            file="map.gpkg", class_column="code", codes=["B311", "B512"]
        ),
        crs=UTM_CRS,
        transform=WINDOW_TRANSFORM,
        shape=WINDOW_SHAPE,
    )

    no: int = NO_CLASS
    np.testing.assert_array_equal(
        actual=classes, desired=[[0, 0, no, 1], [0, 0, no, 1], [no, no, no, 1]]
    )


def test_raster_codes_become_class_indices(tmp_path: Path) -> None:
    """Raster codes become class indices, and unknown codes and no-data get none."""
    # The raster starts one column west of the window. 9999 is not a class and 0 is
    # no-data
    raster_codes: np.ndarray = np.array(
        object=[[0, 200, 1300, 9999, 200], [0, 200, 200, 1300, 0], [0, 0, 0, 0, 0]],
        dtype=np.uint16,
    )
    with rasterio.open(
        fp=tmp_path / "map.tif",
        mode="w",
        driver="GTiff",
        width=5,
        height=3,
        count=1,
        dtype="uint16",
        crs=UTM_CRS,
        transform=from_origin(west=WEST - 10, north=NORTH, xsize=10, ysize=10),
        nodata=0,
    ) as destination:
        destination.write(raster_codes, 1)

    classes: np.ndarray = read_window_classes(
        path=tmp_path / "map.yaml",
        label_set=build_label_set(
            file="map.tif", class_column="band 1", codes=[200, 1300]
        ),
        crs=UTM_CRS,
        transform=WINDOW_TRANSFORM,
        shape=WINDOW_SHAPE,
    )

    no: int = NO_CLASS
    np.testing.assert_array_equal(
        actual=classes, desired=[[0, 1, no, 0], [0, 0, 1, no], [no, no, no, no]]
    )

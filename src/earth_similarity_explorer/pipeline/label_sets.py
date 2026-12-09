"""Label sets, the maps of land cover and crop types that an area's classes come from.

A label set is a map with a YAML file of the same name beside it. The map is either a
GeoPackage of polygons or a GeoTIFF, in any CRS. The YAML file names the map's source,
license and classes. load_label_set reads the YAML file, and read_window_classes finds
the class of every pixel of a raster window in the map.

Terms:
    label set: One map of classes with its YAML file. Its id is the YAML file's name
        without the extension.
    class index: Position of a class in its label set's list of classes. A pixel that no
        class covers has the class index NO_CLASS.
"""

from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator
from rasterio.features import rasterize
from rasterio.transform import array_bounds
from rasterio.warp import Resampling, reproject, transform_bounds

from earth_similarity_explorer.settings import NO_CLASS


class LabelClass(BaseModel):
    """One class of a label set.

    Attributes:
        code: The class's code in the map (int in a raster, str in polygons).
        name: The class's English name.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    code: int | str
    name: str = Field(min_length=1)


class LabelSet(BaseModel):
    """The description of a label set read from its YAML file.

    Every label set has the same fields, so the release can describe each one alike.

    Attributes:
        name: Short name that the web page shows beside the label set's classes.
        source: Title of the map.
        producer: Who made the map.
        reference_year: Year that the map shows.
        url: Web page of the map.
        license: License of the map.
        attribution: Text that the license asks every user of the map to show.
        changes: What was changed in the map when the label set was prepared.
        source_crs: CRS of the map as its producer publishes it.
        file: Name of the map's file in the folder of the YAML file.
        class_column: Column of the polygons that holds their class code, or the band
            of the raster.
        classes: The map's classes (list of LabelClass).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    name: str = Field(min_length=1)
    source: str
    producer: str
    reference_year: int
    url: str
    license: str
    attribution: str
    changes: str
    source_crs: str
    file: str
    class_column: str
    classes: list[LabelClass] = Field(min_length=1)

    @field_validator("classes")
    @classmethod
    def check_unique_codes(cls, classes: list[LabelClass]) -> list[LabelClass]:
        """Check that no two classes share a code.

        Args:
            classes: The map's classes.

        Returns:
            The classes unchanged.

        Raises:
            ValueError: Two classes share a code.
        """
        codes: list[int | str] = [label_class.code for label_class in classes]
        if len(set(codes)) != len(codes):
            raise ValueError("class codes must be unique")
        return classes


def load_label_set(path: Path) -> LabelSet:
    """Read a label set's YAML file and validate it.

    Args:
        path: YAML file of the label set.

    Returns:
        The validated label set (LabelSet).

    Raises:
        FileNotFoundError: The file does not exist.
        pydantic.ValidationError: A field is missing, unknown or invalid.
    """
    data: Any = yaml.safe_load(stream=path.read_text(encoding="utf-8"))
    return LabelSet.model_validate(obj=data)


def read_window_classes(
    path: Path, label_set: LabelSet, crs: str, transform: Any, shape: tuple[int, int]
) -> np.ndarray:
    """Find the class of every pixel of a raster window in a label set's map.

    The map is reprojected to the window's CRS. A pixel takes the class of the polygon
    that holds the pixel's centre. A raster map is resampled onto the window by nearest
    neighbour.

    Args:
        path: YAML file of the label set.
        label_set: The label set read from that file (LabelSet).
        crs: The window's CRS as an EPSG code.
        transform: Transform from the window's pixel column and row to its CRS (rasterio
            Affine).
        shape: Rows and columns of the window.

    Returns:
        Class index of each pixel (int16 array, rows × columns).
    """
    map_path: Path = path.parent / label_set.file
    class_codes: pd.Index = pd.Index(data=[c.code for c in label_set.classes])
    # Polygon maps
    if map_path.suffix == ".gpkg":
        # Read the polygons that overlap the window, whose bounds are reprojected to the
        # map's CRS with extra points along each edge
        west, south, east, north = array_bounds(
            height=shape[0], width=shape[1], transform=transform
        )
        map_bounds: tuple[float, float, float, float] = transform_bounds(
            src_crs=crs,
            dst_crs=pyogrio.read_info(map_path)["crs"],
            left=west,
            bottom=south,
            right=east,
            top=north,
        )
        polygons: gpd.GeoDataFrame = gpd.read_file(filename=map_path, bbox=map_bounds)
        # rasterize refuses an empty list of polygons
        if polygons.empty:
            return np.full(shape=shape, fill_value=NO_CLASS, dtype=np.int16)
        # Burn each polygon's class index into the pixels whose centre it holds, after
        # reprojecting the polygons to the window's CRS
        return rasterize(
            shapes=zip(
                polygons.to_crs(crs=crs).geometry,
                class_codes.get_indexer(
                    target=pd.Index(data=polygons[label_set.class_column])
                ),
                strict=True,
            ),
            out_shape=shape,
            transform=transform,
            fill=NO_CLASS,
            all_touched=False,
            dtype=np.int16,
        )
    # Raster maps
    # Resample the map's class codes onto the window by nearest neighbour. Pixels that
    # the map leaves empty keep the map's no-data value, which no class has as its code
    with rasterio.open(fp=map_path) as source:
        codes: np.ndarray = np.full(
            shape=shape, fill_value=source.nodata, dtype=source.dtypes[0]
        )
        reproject(
            source=rasterio.band(ds=source, bidx=1),
            destination=codes,
            dst_transform=transform,
            dst_crs=crs,
            resampling=Resampling.nearest,
        )
    # Look up each pixel's code in the class list
    return (
        class_codes.get_indexer(target=pd.Index(data=codes.ravel()))
        .reshape(shape)
        .astype(dtype=np.int16)
    )

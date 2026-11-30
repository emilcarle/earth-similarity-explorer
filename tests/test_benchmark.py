"""Tests for the benchmark that codebooks are scored on."""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import shapely
from rasterio.warp import transform_geom
from shapely.geometry import mapping
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.benchmark import (
    draw_class_queries,
    draw_halves,
    find_polygon_ids,
    find_raw_top,
    get_rarity_bands,
    load_class_polygons,
)
from earth_similarity_explorer.settings import EMBEDDING_BANDS

CRS: str = "EPSG:32632"


# TESTS
def test_class_polygons_are_projected(tmp_path: Path) -> None:
    """Polygons saved in longitude/latitude come back in UTM metres, in file order."""
    # A 100 m square and a 20 m wide strip in UTM, saved in longitude/latitude
    square: BaseGeometry = shapely.box(
        xmin=650_000, ymin=5_280_000, xmax=650_100, ymax=5_280_100
    )
    strip: BaseGeometry = shapely.box(
        xmin=650_200, ymin=5_280_000, xmax=650_220, ymax=5_280_100
    )
    path: Path = tmp_path / "class.geojson"
    path.write_text(
        data=json.dumps(
            obj={
                "type": "FeatureCollection",
                "features": [
                    {"type": "Feature", "properties": {}, "geometry": geometry}
                    for geometry in transform_geom(
                        src_crs=CRS,
                        dst_crs="EPSG:4326",
                        geom=[mapping(ob=square), mapping(ob=strip)],
                    )
                ],
            }
        ),
        encoding="utf-8",
    )

    polygons: list[BaseGeometry] = load_class_polygons(path=path, crs=CRS)

    # The round trip through longitude/latitude keeps the shapes to well under a millimetre
    assert polygons[0].area == pytest.approx(expected=100 * 100, rel=1e-6)
    assert polygons[1].area == pytest.approx(expected=20 * 100, rel=1e-6)


def test_polygon_ids_follow_pixel_centres_and_skip_no_data(
    two_tiles: list[Path],
) -> None:
    """Every pixel gets the ID of the polygon covering its centre or -1, and no-data pixels get no value."""
    # Polygon 0 covers pixel 0 and the no-data pixel, polygon 1 pixel 4 and polygon 2
    # pixel 3
    polygons: list[BaseGeometry] = [
        shapely.box(xmin=0, ymin=90, xmax=20, ymax=100),
        shapely.box(xmin=28, ymin=90, xmax=40, ymax=100),
        shapely.box(xmin=20, ymin=90, xmax=30, ymax=100),
    ]

    polygon_ids: np.ndarray = find_polygon_ids(polygons=polygons, tile_dirs=two_tiles)

    # One value per pixel ID 0 to 4, so the no-data pixel has none
    np.testing.assert_array_equal(actual=polygon_ids, desired=[0, -1, -1, 2, 1])


def test_class_queries_keep_both_limits() -> None:
    """At most 3 queries come from one polygon and at most the class limit from all of them."""
    # Polygons 0 and 1 have 10 pixels each, polygon 2 only 2
    class_pixels: pd.DataFrame = pd.DataFrame(
        data={"pixel_id": range(22), "polygon_id": [0] * 10 + [1] * 10 + [2] * 2}
    )

    limited: pd.DataFrame = draw_class_queries(
        class_pixels=class_pixels,
        max_queries_per_polygon=3,
        max_queries_per_class=5,
        rng=np.random.default_rng(seed=0),
    )
    unlimited: pd.DataFrame = draw_class_queries(
        class_pixels=class_pixels,
        max_queries_per_polygon=3,
        max_queries_per_class=100,
        rng=np.random.default_rng(seed=0),
    )

    assert len(limited) == 5
    assert limited["polygon_id"].value_counts().max() <= 3
    # Without the class limit every polygon gives 3 queries, or all its pixels if fewer
    assert unlimited["polygon_id"].value_counts().sort_index().tolist() == [3, 3, 2]


def test_rarity_bands_split_at_percentiles() -> None:
    """Bands at the 50th and 90th percentile hold half, two fifths and a tenth of the pixels."""
    rarity: np.ndarray = np.arange(100) / 100

    bands: np.ndarray = get_rarity_bands(
        rarity=rarity, band_percentiles=[0, 50, 90, 100]
    )

    names, counts = np.unique(ar=bands, return_counts=True)
    assert names.tolist() == ["0-50", "50-90", "90-100"]
    assert counts.tolist() == [50, 40, 10]


def test_halves_split_every_group() -> None:
    """Every class or band puts half its queries into the selection half and half into the report half."""
    groups: pd.Series = pd.Series(data=["bogs"] * 4 + ["0-50"] * 6)

    halves: np.ndarray = draw_halves(groups=groups, rng=np.random.default_rng(seed=0))

    counts: pd.Series = pd.Series(data=halves).groupby(by=groups).value_counts()
    assert counts.tolist() == [3, 3, 2, 2]


def test_raw_top_lists_the_most_similar_pixels_first() -> None:
    """The raw search returns the IDs of the evaluation pixels most similar to the query, best first."""
    # Three evaluation pixels at angles 0°, 90° and 53° from the query in the first two bands
    evaluation_vectors: np.ndarray = np.zeros(shape=(3, len(EMBEDDING_BANDS)))
    evaluation_vectors[:, :2] = [[1, 0], [0, 1], [0.6, 0.8]]
    query: pd.DataFrame = pd.DataFrame(
        data=np.eye(N=1, M=len(EMBEDDING_BANDS)), columns=EMBEDDING_BANDS
    )

    top: pd.Series = find_raw_top(
        queries=query,
        evaluation_vectors=evaluation_vectors,
        evaluation_ids=np.array(object=[10, 11, 12]),
        largest_highlight_size=2,
    )

    # Similarities 1, 0 and 0.6 put pixel 10 first and 12 second
    np.testing.assert_array_equal(actual=top.iloc[0], desired=[10, 12])

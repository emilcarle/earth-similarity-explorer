"""Tests of reading and decoding the pixels of export tiles (pipeline.embeddings)."""

from pathlib import Path

import numpy as np
import pandas as pd
import shapely
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.pipeline.embeddings import (
    add_stored_values,
    decode_vectors,
    extract_pixels,
    find_polygon_ids,
    get_pixel_offsets,
)
from earth_similarity_explorer.settings import EMBEDDING_BANDS


# TESTS
def test_pixels_inside_are_numbered_across_tiles(two_tiles: list[Path]) -> None:
    """Only pixels inside the area get IDs, and the IDs run on across tiles."""
    offsets: np.ndarray = get_pixel_offsets(tile_dirs=two_tiles)

    np.testing.assert_array_equal(actual=offsets, desired=[0, 3, 5])


def test_extract_returns_stored_values_in_the_order_asked(
    two_tiles: list[Path],
) -> None:
    """Extracted pixels hold their stored int8 values in the order of the IDs."""
    # Pixel 4 is the second of tile b, pixel 0 the first of tile a, pixel 2 the
    # south-east one of tile a (its north-east neighbour is no-data)
    stored_values: np.ndarray = extract_pixels(
        pixel_ids=np.array(object=[4, 0, 2]),
        tile_dirs=two_tiles,
        offsets=get_pixel_offsets(tile_dirs=two_tiles),
    )

    assert stored_values.dtype == np.int8
    np.testing.assert_array_equal(
        actual=stored_values[:, :2], desired=[[127, -127], [127, 0], [-127, 0]]
    )
    np.testing.assert_array_equal(actual=stored_values[:, 2:], desired=0)


def test_stored_values_decode_to_unit_vectors() -> None:
    """Stored int8 values decode to the same unit vectors in any memory order."""
    stored: np.ndarray = np.array(
        object=[[127, -127], [127, 0], [-64, 0]], dtype=np.int8
    )

    vectors: np.ndarray = decode_vectors(stored=stored)

    half: float = np.sqrt(0.5)
    np.testing.assert_allclose(
        actual=vectors, desired=[[half, -half], [1, 0], [-1, 0]], atol=1e-6
    )
    # Values stored column by column, as a table returns them, decode bit for bit the
    # same
    random_values: np.ndarray = np.random.default_rng(seed=0).integers(
        low=-127, high=128, size=(1000, 64), dtype=np.int8
    )
    np.testing.assert_array_equal(
        actual=decode_vectors(stored=np.asfortranarray(a=random_values)),
        desired=decode_vectors(stored=random_values),
    )


def test_each_table_gets_the_stored_values_of_its_own_pixels(
    two_tiles: list[Path],
) -> None:
    """Each table gets its own pixels' stored values whatever the table's index is."""
    # The first table has an index that is not 0, 1, … as after filtering a larger table
    tables: list[pd.DataFrame] = [
        pd.DataFrame(data={"pixel_id": [4, 0], "rarity": [0.2, 0.1]}, index=[7, 3]),
        pd.DataFrame(data={"pixel_id": [2], "rarity": [0.3]}),
    ]

    with_values: list[pd.DataFrame] = add_stored_values(
        tables=tables,
        tile_dirs=two_tiles,
        offsets=get_pixel_offsets(tile_dirs=two_tiles),
    )

    assert with_values[0]["rarity"].tolist() == [0.2, 0.1]
    assert with_values[0][EMBEDDING_BANDS[:2]].to_numpy().tolist() == [
        [127, -127],
        [127, 0],
    ]
    assert with_values[1][EMBEDDING_BANDS[:2]].to_numpy().tolist() == [[-127, 0]]


def test_polygon_ids_follow_pixel_centres_and_skip_no_data(
    two_tiles: list[Path],
) -> None:
    """Pixels inside the area get the ID of the polygon over their centre or -1."""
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

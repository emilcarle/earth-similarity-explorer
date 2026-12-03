"""Tests for selections, which read the codes of the pixels inside polygons from an area's code tiles."""

import math
from pathlib import Path

import numpy as np
import pytest
import shapely
from pydantic import ValidationError
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.api.selection import (
    Selection,
    choose_selection_level,
    decode_code_tile,
    find_selected_pixels,
    get_code_weights,
    split_code_ids,
)
from earth_similarity_explorer.pipeline.stages.release import (
    encode_code_tile,
    pack_code_ids,
)
from earth_similarity_explorer.settings import (
    CODE_TILES_DIR,
    CODES_NODATA,
    NO_SEGMENT_ID,
    SELECTION_MAX_POLYGONS,
    SELECTION_MAX_VERTICES,
)
from earth_similarity_explorer.shared import ReleaseMetadata


# HELPER FUNCTIONS
def build_polygons(
    polygon_count: int, vertices_per_polygon: int, x: float = 0.0
) -> list[list[list[list[float]]]]:
    """Return the coordinates of a MultiPolygon with this many closed rings of this many vertices each, the second vertex at x."""
    # A ring that starts and ends at 0, 0, with its other vertices along y = 10
    ring: list[list[float]] = [
        [0.0, 0.0],
        [x, 10.0],
        *[[float(step), 10.0] for step in range(1, vertices_per_polygon - 2)],
        [0.0, 0.0],
    ]
    return [[ring] for _ in range(polygon_count)]


def build_metadata() -> ReleaseMetadata:
    """Return the metadata of a 40 km raster of 10 m pixels in 8 × 8 tiles of 5 km, whose bottom row of tiles holds no pixel of the area.

    The raster's top-left corner lies at 0, 40,000 m, so tile row r spans y from
    40,000 − 5,000 (r + 1) to 40,000 − 5,000 r.
    """
    # Tiles at full resolution in rows 0 to 6, and at each coarser level the tiles that
    # hold them (4 × 4, then 2 × 2, then one)
    tiles: list[list[tuple[int, int]]] = [
        [(col, row) for row in range(7) for col in range(8)],
        [(col, row) for row in range(4) for col in range(4)],
        [(col, row) for row in range(2) for col in range(2)],
        [(0, 0)],
    ]
    return ReleaseMetadata(
        epsg=32632,
        west=0.0,
        north=40_000.0,
        pixel_size_m=10.0,
        width=4_000,
        height=4_000,
        stage1_codes=3,
        stage2_codes=2,
        stage2_bits=1,
        tile_size_px=500,
        tiles=tiles,
        inverse_length_min=0.9,
        inverse_length_max=1.1,
        stage1_score_bound=1.0,
        stage2_score_bound=0.1,
    )


# TESTS
@pytest.mark.parametrize(
    argnames=("coordinates", "expected_error"),
    argvalues=[
        # Exactly at both caps
        (
            build_polygons(
                polygon_count=SELECTION_MAX_POLYGONS,
                vertices_per_polygon=SELECTION_MAX_VERTICES // SELECTION_MAX_POLYGONS,
            ),
            None,
        ),
        # One polygon too many
        (
            build_polygons(
                polygon_count=SELECTION_MAX_POLYGONS + 1, vertices_per_polygon=4
            ),
            f"At most {SELECTION_MAX_POLYGONS} polygons",
        ),
        # One vertex too many
        (
            build_polygons(
                polygon_count=1, vertices_per_polygon=SELECTION_MAX_VERTICES + 1
            ),
            f"At most {SELECTION_MAX_VERTICES} vertices",
        ),
        # Coordinates that aren't finite numbers
        (
            build_polygons(polygon_count=1, vertices_per_polygon=4, x=math.nan),
            "finite number",
        ),
        (
            build_polygons(polygon_count=1, vertices_per_polygon=4, x=math.inf),
            "finite number",
        ),
    ],
)
def test_selection_accepts_only_polygons_within_the_caps_and_with_finite_coordinates(
    coordinates: list[list[list[list[float]]]], expected_error: str | None
) -> None:
    """A selection with at most the capped number of polygons and vertices is accepted, one beyond either cap or with a NaN or infinite coordinate is rejected."""
    selection: dict[str, object] = {"type": "MultiPolygon", "coordinates": coordinates}

    if expected_error is None:
        Selection.model_validate(obj=selection)
    else:
        with pytest.raises(expected_exception=ValidationError, match=expected_error):
            Selection.model_validate(obj=selection)


@pytest.mark.parametrize(
    argnames=("geometry", "expected_level"),
    argvalues=[
        # A 3 km² field (30,000 pixels in one tile) at full resolution
        (shapely.box(xmin=1_000, ymin=31_000, xmax=4_000, ymax=32_000), 0),
        # A 15 km square (2.25 M pixels at 10 m) at 20 m (562,500 pixels in 4 tiles)
        (shapely.box(xmin=2_500, ymin=22_500, xmax=17_500, ymax=37_500), 1),
        # 100 m squares in 31 different tiles of rows 0 to 3 (3,100 pixels), where the
        # tile budget moves to 20 m (8 tiles)
        (
            shapely.MultiPolygon(
                polygons=[
                    shapely.box(
                        xmin=col * 5_000 + 1_000,
                        ymin=35_000 - row * 5_000 + 1_000,
                        xmax=col * 5_000 + 1_100,
                        ymax=35_000 - row * 5_000 + 1_100,
                    )
                    for row in range(4)
                    for col in range(8)
                ][:31]
            ),
            1,
        ),
        # 470,400 pixels in two tiles of row 6 and 1.9 M pixels in the empty row 7, which
        # count nothing, at full resolution
        (
            shapely.MultiPolygon(
                polygons=[
                    shapely.box(xmin=100, ymin=5_100, xmax=9_900, ymax=9_900),
                    shapely.box(xmin=100, ymin=100, xmax=39_900, ymax=4_900),
                ]
            ),
            0,
        ),
        # The whole raster (14 M pixels in the 56 tiles with area) at 40 m (875,000 pixels)
        (shapely.box(xmin=0, ymin=0, xmax=40_000, ymax=40_000), 2),
    ],
)
def test_selection_level_is_the_finest_within_the_pixel_and_tile_budgets(
    geometry: BaseGeometry, expected_level: int
) -> None:
    """A selection is read at the finest level where it holds at most 1 M pixels, counted only in tiles with pixels of the area, and reaches into at most 30 tiles."""
    level: int = choose_selection_level(metadata=build_metadata(), geometry=geometry)

    assert level == expected_level


def test_golden_polygon_weighs_each_code_by_the_inverse_lengths_of_its_pixels(
    tmp_path: Path,
) -> None:
    """The pixels of the area whose centres lie inside the polygons, across tiles, add their inverse lengths to the weights of their stage-1 and stage-2 codes."""
    # A raster of 4 × 2 pixels of 10 m in two tiles of 2 × 2, with its top-left corner at
    # 0, 20 m, 10 stage-1 and 8 stage-2 codes (3 bits), and inverse lengths whose bytes
    # are steps of 0.001 from 0.9
    metadata: ReleaseMetadata = ReleaseMetadata(
        epsg=32632,
        west=0.0,
        north=20.0,
        pixel_size_m=10.0,
        width=4,
        height=2,
        stage1_codes=10,
        stage2_codes=8,
        stage2_bits=3,
        tile_size_px=2,
        tiles=[[(0, 0), (1, 0)], [(0, 0)]],
        inverse_length_min=0.9,
        inverse_length_max=1.155,
        stage1_score_bound=1.0,
        stage2_score_bound=0.1,
    )
    # Codes (2 bands × 2 × 2) and inverse length bytes of each tile. The selected pixels
    # are (c1, c2, inverse length) = (5, 2, 1.01), (5, 7, 0.99) and an outside pixel in
    # the left tile and (9, 2, 1.02) in the right one, and the others are (1, 1) and (3, 3).
    tiles: dict[int, tuple[list[list[list[int]]], list[list[int]]]] = {
        0: (
            [[[5, 5], [CODES_NODATA, 1]], [[2, 7], [CODES_NODATA, 1]]],
            [[110, 90], [0, 100]],
        ),
        1: ([[[9, 3], [3, 3]], [[2, 3], [3, 3]]], [[120, 100], [100, 100]]),
    }
    level_dir: Path = tmp_path / CODE_TILES_DIR / "0"
    level_dir.mkdir(parents=True)
    for col, (codes, inverse_length_bytes) in tiles.items():
        (level_dir / f"{col}_0.png").write_bytes(
            data=encode_code_tile(
                packed_ids=pack_code_ids(
                    codes=np.array(object=codes, dtype=np.uint16), stage2_bits=3
                ),
                inverse_length_bytes=np.array(
                    object=inverse_length_bytes, dtype=np.uint8
                ),
            )
        )
    # The top row of the left tile and of the right tile's first column (y 10 to 20 m,
    # x 0 to 30 m), and the left tile's bottom-left pixel
    selection: Selection = Selection.model_validate(
        obj={
            "type": "MultiPolygon",
            "coordinates": [
                [[[0, 10], [30, 10], [30, 20], [0, 20], [0, 10]]],
                [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
            ],
        }
    )

    stage1_codes, stage2_codes, inverse_lengths = find_selected_pixels(
        release_dir=tmp_path, metadata=metadata, geometry=selection.geometry, level=0
    )
    stage1_weights: np.ndarray = get_code_weights(
        codes=stage1_codes, inverse_lengths=inverse_lengths, code_count=10
    )
    stage2_weights: np.ndarray = get_code_weights(
        codes=stage2_codes, inverse_lengths=inverse_lengths, code_count=8
    )

    # W1[5] = 1.01 + 0.99, W1[9] = 1.02, W2[2] = 1.01 + 1.02 and W2[7] = 0.99
    np.testing.assert_allclose(
        actual=stage1_weights, desired=[0, 0, 0, 0, 0, 2.00, 0, 0, 0, 1.02]
    )
    np.testing.assert_allclose(
        actual=stage2_weights, desired=[0, 0, 2.03, 0, 0, 0, 0, 0.99]
    )


def test_code_tile_decodes_to_every_id_and_byte_the_release_stage_wrote() -> None:
    """A code tile written by the release stage decodes in the API to exactly its packed IDs and inverse length bytes, also where the byte is 0."""
    # A 2 × 3 tile with IDs across the 24 bits, the outside value and bytes from 0 to 255
    packed_ids: np.ndarray = np.array(
        object=[[0, 1, 2**16 + 2**8 + 1], [2**24 - 2, 12_345_678, NO_SEGMENT_ID]],
        dtype=np.uint32,
    )
    inverse_length_bytes: np.ndarray = np.array(
        object=[[0, 255, 128], [1, 0, 0]], dtype=np.uint8
    )

    decoded_ids, decoded_bytes = decode_code_tile(
        png=encode_code_tile(
            packed_ids=packed_ids, inverse_length_bytes=inverse_length_bytes
        )
    )

    np.testing.assert_array_equal(actual=decoded_ids, desired=packed_ids)
    np.testing.assert_array_equal(actual=decoded_bytes, desired=inverse_length_bytes)


def test_split_gives_back_the_codes_the_release_stage_packed() -> None:
    """Splitting a packed ID gives back the stage-1 and stage-2 code it was packed from, also the largest codes of each stage."""
    # Three pixels in one row (2 bands × 1 × 3) with 5 stage-2 bits, so stage-2 codes
    # reach 31, and the largest stage-1 code below the raster's no-data value
    codes: np.ndarray = np.array(
        object=[[[0, 5, CODES_NODATA - 1]], [[31, 3, 0]]], dtype=np.uint16
    )

    stage1_codes, stage2_codes = split_code_ids(
        packed_ids=pack_code_ids(codes=codes, stage2_bits=5), stage2_bits=5
    )

    np.testing.assert_array_equal(actual=stage1_codes, desired=codes[0])
    np.testing.assert_array_equal(actual=stage2_codes, desired=codes[1])

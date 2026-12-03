"""Tests for selections, which read the codes of the pixels inside polygons from an area's code tiles."""

import math

import numpy as np
import pytest
from pydantic import ValidationError

from earth_similarity_explorer.api.selection import (
    Selection,
    decode_code_tile,
    split_code_ids,
)
from earth_similarity_explorer.pipeline.stages.release import (
    encode_code_tile,
    pack_code_ids,
)
from earth_similarity_explorer.settings import (
    CODES_NODATA,
    NO_SEGMENT_ID,
    SELECTION_MAX_POLYGONS,
    SELECTION_MAX_VERTICES,
)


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

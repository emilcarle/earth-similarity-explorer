"""Tests for selections, which read the codes of the pixels inside polygons from an area's code tiles."""

import numpy as np

from earth_similarity_explorer.api.selection import decode_code_tile, split_code_ids
from earth_similarity_explorer.pipeline.stages.release import (
    encode_code_tile,
    pack_code_ids,
)
from earth_similarity_explorer.settings import CODES_NODATA, NO_SEGMENT_ID


# TESTS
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

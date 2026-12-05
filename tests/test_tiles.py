"""Tests of reading the code tiles that the release stage writes (api.tiles)."""

import numpy as np

from earth_similarity_explorer.api.tiles import decode_code_tile, split_code_ids
from earth_similarity_explorer.pipeline.stages.release import (
    encode_code_tile,
    pack_code_ids,
)
from earth_similarity_explorer.settings import CODES_NODATA, NO_CODE_ID


# TESTS
def test_code_tile_decodes_to_every_id_and_byte_the_release_stage_wrote() -> None:
    """A code tile decodes to exactly the packed IDs and bytes it was written with."""
    # A 2 × 3 tile with IDs across all CODE_ID_BITS bits, the outside value and bytes
    # from 0 to 255
    packed_ids: np.ndarray = np.array(
        object=[[0, 1, 2**16 + 2**8 + 1], [2**24 - 2, 12_345_678, NO_CODE_ID]],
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
    """A packed ID splits into the codes it was packed from."""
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

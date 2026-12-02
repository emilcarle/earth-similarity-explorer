"""Tests for the release stage, which writes the files that the API and the web page serve."""

from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

from earth_similarity_explorer.pipeline.stages.release import (
    encode_code_tile,
    get_inverse_length_bytes,
    get_inverse_lengths,
    get_score_bound,
    pack_code_ids,
    write_codebook,
)
from earth_similarity_explorer.settings import (
    CODEBOOK_DTYPE,
    CODES_NODATA,
    NO_SEGMENT_ID,
)


# TESTS
def test_codebook_file_holds_the_stage1_means_then_the_stage2_codes(
    tmp_path: Path,
) -> None:
    """Read back row by row, the codebook file gives the stage-1 means and then the stage-2 codes, each in ID order."""
    # Three stage-1 means and two stage-2 codes of 64 values
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_means: np.ndarray = rng.normal(size=(3, 64)).astype(dtype=np.float32)
    stage2_codes: np.ndarray = rng.normal(size=(2, 64)).astype(dtype=np.float32)
    path: Path = tmp_path / "codebook.bin"

    write_codebook(stage1_means=stage1_means, stage2_codes=stage2_codes, path=path)
    stored: np.ndarray = np.fromfile(file=path, dtype=CODEBOOK_DTYPE).reshape(-1, 64)

    np.testing.assert_array_equal(actual=stored[:3], desired=stage1_means)
    np.testing.assert_array_equal(actual=stored[3:], desired=stage2_codes)


def test_inverse_lengths_are_one_over_the_length_of_each_pair() -> None:
    """Every code pair gets one over the length of its stage-1 mean plus its stage-2 code."""
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_means: np.ndarray = rng.normal(size=(4, 64)).astype(dtype=np.float32)
    stage2_codes: np.ndarray = rng.normal(size=(3, 64)).astype(dtype=np.float32)

    inverse_lengths: np.ndarray = get_inverse_lengths(
        stage1_means=stage1_means, stage2_codes=stage2_codes
    )

    # The length of every sum, built pair by pair
    lengths: np.ndarray = np.linalg.norm(
        x=stage1_means[:, np.newaxis, :].astype(dtype=np.float64)
        + stage2_codes[np.newaxis, :, :],
        axis=2,
    )
    np.testing.assert_allclose(actual=inverse_lengths, desired=1 / lengths)


def test_packed_id_holds_both_codes_and_marks_pixels_outside() -> None:
    """A pixel's packed ID is its stage-1 code times 2^stage2_bits plus its stage-2 code, and pixels outside the area get NO_SEGMENT_ID."""
    # Three pixels in one row (2 bands × 1 × 3), the last one outside the area
    codes: np.ndarray = np.array(
        object=[[[5, 0, CODES_NODATA]], [[3, 31, CODES_NODATA]]], dtype=np.uint16
    )

    packed_ids: np.ndarray = pack_code_ids(codes=codes, stage2_bits=5)

    np.testing.assert_array_equal(
        actual=packed_ids, desired=[[5 * 32 + 3, 31, NO_SEGMENT_ID]]
    )


def test_inverse_length_bytes_span_the_release_range() -> None:
    """The smallest inverse length becomes byte 0, the largest byte 255, one in between its nearest byte, and pixels outside the area 0."""
    # Two stage-1 codes × one stage-2 code with inverse lengths 0.9 and 1.1, and the
    # code pair (1, 0) also used for a value in between
    inverse_lengths: np.ndarray = np.array(object=[[0.9], [1.1]])
    codes: np.ndarray = np.array(
        object=[[[0, 1, CODES_NODATA]], [[0, 0, CODES_NODATA]]], dtype=np.uint16
    )

    inverse_length_bytes: np.ndarray = get_inverse_length_bytes(
        codes=codes,
        inverse_lengths=inverse_lengths,
        inverse_length_min=0.9,
        inverse_length_max=1.2,
    )

    # (1.1 − 0.9) / (1.2 − 0.9) × 255 = 170
    np.testing.assert_array_equal(actual=inverse_length_bytes, desired=[[0, 170, 0]])


def test_code_tile_png_keeps_every_id_and_byte() -> None:
    """Decoded again, a code tile's PNG gives back every packed ID and inverse length byte exactly, also where the byte is 0."""
    # A 2 × 3 tile with IDs across the 24 bits, the outside value and bytes from 0 to 255
    packed_ids: np.ndarray = np.array(
        object=[[0, 1, 2**16 + 2**8 + 1], [2**24 - 2, 12_345_678, NO_SEGMENT_ID]],
        dtype=np.uint32,
    )
    inverse_length_bytes: np.ndarray = np.array(
        object=[[0, 255, 128], [1, 0, 0]], dtype=np.uint8
    )

    png: bytes = encode_code_tile(
        packed_ids=packed_ids, inverse_length_bytes=inverse_length_bytes
    )
    rgba: np.ndarray = np.asarray(a=Image.open(fp=BytesIO(initial_bytes=png)))

    # Join R, G and B (high byte first) to the ID again
    decoded_ids: np.ndarray = (
        rgba[..., 0].astype(dtype=np.uint32) << 16
        | rgba[..., 1].astype(dtype=np.uint32) << 8
        | rgba[..., 2]
    )
    np.testing.assert_array_equal(actual=decoded_ids, desired=packed_ids)
    np.testing.assert_array_equal(actual=rgba[..., 3], desired=inverse_length_bytes)


def test_score_bound_holds_every_score() -> None:
    """No query scaled to length 1 scores a code beyond the bound, and a query along the longest code reaches it."""
    # Codes of different lengths, and 1,000 random queries of length 1
    rng: np.random.Generator = np.random.default_rng(seed=0)
    codes: np.ndarray = rng.normal(size=(50, 64)) * rng.uniform(size=(50, 1))
    queries: np.ndarray = rng.normal(size=(1000, 64))
    queries /= np.linalg.norm(x=queries, axis=1, keepdims=True)

    bound: float = get_score_bound(codes=codes)

    assert np.abs(queries @ codes.T).max() <= bound
    longest: np.ndarray = codes[np.argmax(a=np.linalg.norm(x=codes, axis=1))]
    assert np.isclose(a=longest @ (longest / np.linalg.norm(x=longest)), b=bound)

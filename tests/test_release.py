"""Tests of the release stage (pipeline.stages.release)."""

from pathlib import Path

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.pipeline.stages.release import (
    get_inverse_length_bytes,
    get_inverse_lengths,
    get_level_count,
    get_release_size,
    get_score_bound,
    pack_code_ids,
    read_tile_codes,
    write_area_statistics,
    write_codebook,
)
from earth_similarity_explorer.settings import (
    AREA_STATISTICS_BIN_FILE,
    AREA_STATISTICS_DTYPE,
    CODE_TILE_SIZE_PX,
    CODE_TILES_DIR,
    CODEBOOK_BIN_FILE,
    CODEBOOK_DTYPE,
    CODES_NODATA,
    NO_CODE_ID,
)


# HELPER FUNCTIONS
def write_code_raster(path: Path, size: int) -> np.ndarray:
    """Write a square code raster whose pixels all have different pairs of codes.

    Each pixel's stage-1 code is its row and its stage-2 code is its column. The raster
    has 10 m pixels in EPSG:32632 and its top-left corner at (0, 0).

    Args:
        path: Path of the GeoTIFF to write (two uint16 bands with the stage-1 and the
            stage-2 codes).
        size: Width and height of the raster in pixels.

    Returns:
        The written codes (uint16 array, 2 × size × size).
    """
    # Stage-1 code from the row and stage-2 code from the column, so every pixel's pair
    # tells where it lies
    rows, cols = np.indices(dimensions=(size, size))
    codes: np.ndarray = np.stack(arrays=[rows, cols]).astype(dtype=np.uint16)
    with rasterio.open(
        fp=path,
        mode="w",
        driver="GTiff",
        width=size,
        height=size,
        count=2,
        dtype="uint16",
        crs="EPSG:32632",
        transform=from_origin(west=0, north=0, xsize=10, ysize=10),
        nodata=CODES_NODATA,
    ) as destination:
        destination.write(codes)
    return codes


# TESTS
def test_codebook_file_holds_the_stage1_means_then_the_stage2_codes(
    tmp_path: Path,
) -> None:
    """The codebook file holds the stage-1 means and then the stage-2 codes by ID."""
    # Three stage-1 means and two stage-2 codes of 64 values
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_means: np.ndarray = rng.normal(size=(3, 64)).astype(dtype=np.float32)
    stage2_codes: np.ndarray = rng.normal(size=(2, 64)).astype(dtype=np.float32)
    path: Path = tmp_path / "codebook.bin"

    write_codebook(stage1_means=stage1_means, stage2_codes=stage2_codes, path=path)
    stored: np.ndarray = np.fromfile(file=path, dtype=CODEBOOK_DTYPE).reshape(-1, 64)

    np.testing.assert_array_equal(actual=stored[:3], desired=stage1_means)
    np.testing.assert_array_equal(actual=stored[3:], desired=stage2_codes)


def test_release_size_adds_up_the_binary_files_and_every_code_tile(
    tmp_path: Path,
) -> None:
    """The release size is the two binary files plus the code tiles of every level."""
    (tmp_path / CODEBOOK_BIN_FILE).write_bytes(data=bytes(100))
    (tmp_path / AREA_STATISTICS_BIN_FILE).write_bytes(data=bytes(1000))
    for level, tile_bytes in [(0, 10), (1, 1)]:
        (tmp_path / CODE_TILES_DIR / str(level)).mkdir(parents=True)
        (tmp_path / CODE_TILES_DIR / str(level) / "0_0.png").write_bytes(
            data=bytes(tile_bytes)
        )

    assert get_release_size(release_dir=tmp_path) == 1111


def test_area_statistics_file_holds_the_mean_and_then_the_covariance(
    tmp_path: Path,
) -> None:
    """The area statistics file holds the mean and then the covariance row by row."""
    rng: np.random.Generator = np.random.default_rng(seed=0)
    area_mean: np.ndarray = rng.standard_normal(size=64)
    covariance: np.ndarray = rng.standard_normal(size=(64, 64))
    path: Path = tmp_path / AREA_STATISTICS_BIN_FILE

    write_area_statistics(area_mean=area_mean, covariance=covariance, path=path)
    stored: np.ndarray = np.fromfile(file=path, dtype=AREA_STATISTICS_DTYPE).reshape(
        -1, 64
    )

    np.testing.assert_array_equal(actual=stored[0], desired=area_mean)
    np.testing.assert_array_equal(actual=stored[1:], desired=covariance)


def test_inverse_lengths_are_one_over_the_length_of_each_pair() -> None:
    """Every code pair gets 1 over the length of its stage-1 mean plus stage-2 code."""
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
    """A packed ID holds both codes, and a pixel outside the area gets NO_CODE_ID."""
    # Three pixels in one row (2 bands × 1 × 3), the last one outside the area
    codes: np.ndarray = np.array(
        object=[[[5, 0, CODES_NODATA]], [[3, 31, CODES_NODATA]]], dtype=np.uint16
    )

    packed_ids: np.ndarray = pack_code_ids(codes=codes, stage2_bits=5)

    np.testing.assert_array_equal(
        actual=packed_ids, desired=[[5 * 32 + 3, 31, NO_CODE_ID]]
    )


def test_inverse_length_bytes_span_the_release_range() -> None:
    """Inverse lengths map linearly onto the bytes, and pixels outside get 0."""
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

    # (1.1 − 0.9) / (1.2 − 0.9) × INVERSE_LENGTH_BYTE_MAX = 170
    np.testing.assert_array_equal(actual=inverse_length_bytes, desired=[[0, 170, 0]])


def test_score_bound_holds_every_score() -> None:
    """No unit query scores past the bound, and the longest code reaches the bound."""
    # Codes of different lengths, and 1,000 random queries of length 1
    rng: np.random.Generator = np.random.default_rng(seed=0)
    codes: np.ndarray = rng.normal(size=(50, 64)) * rng.uniform(size=(50, 1))
    queries: np.ndarray = rng.normal(size=(1000, 64))
    queries /= np.linalg.norm(x=queries, axis=1, keepdims=True)

    bound: float = get_score_bound(codes=codes)

    assert np.abs(queries @ codes.T).max() <= bound
    longest: np.ndarray = codes[np.argmax(a=np.linalg.norm(x=codes, axis=1))]
    assert np.isclose(a=longest @ (longest / np.linalg.norm(x=longest)), b=bound)


@pytest.mark.parametrize(
    argnames=("width", "height", "level_count"),
    argvalues=[(500, 500, 1), (2000, 4000, 4), (20000, 20000, 7)],
)
def test_levels_halve_the_resolution_until_one_tile_holds_the_raster(
    width: int, height: int, level_count: int
) -> None:
    """The pyramid adds levels until a single code tile covers the whole raster."""
    assert get_level_count(width=width, height=height) == level_count


def test_coarse_tile_keeps_one_real_pixel_per_block(tmp_path: Path) -> None:
    """At level 1 a tile pixel keeps the pixel below and right of its block's centre."""
    codes: np.ndarray = write_code_raster(path=tmp_path / "codes.tif", size=1000)

    with rasterio.open(fp=tmp_path / "codes.tif") as source:
        tile: np.ndarray = read_tile_codes(source=source, level=1, col=0, row=0)

    np.testing.assert_array_equal(actual=tile, desired=codes[:, 1::2, 1::2])


def test_tile_beyond_the_raster_edge_is_outside_the_area(tmp_path: Path) -> None:
    """A tile holds no-data beyond the raster's edge and raster codes elsewhere."""
    codes: np.ndarray = write_code_raster(path=tmp_path / "codes.tif", size=700)

    with rasterio.open(fp=tmp_path / "codes.tif") as source:
        tile: np.ndarray = read_tile_codes(source=source, level=0, col=1, row=1)

    # The raster pixels beyond the first tile fill the tile's first rows and columns
    inside: int = 700 - CODE_TILE_SIZE_PX
    np.testing.assert_array_equal(
        actual=tile[:, :inside, :inside], desired=codes[:, 500:, 500:]
    )
    assert np.all(tile[:, inside:, :] == CODES_NODATA)
    assert np.all(tile[:, :, inside:] == CODES_NODATA)

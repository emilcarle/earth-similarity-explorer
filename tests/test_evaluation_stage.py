"""Tests of the evaluation stage (pipeline.stages.evaluation)."""

from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.pipeline.codebook import Codebook
from earth_similarity_explorer.pipeline.embeddings import get_pixel_offsets
from earth_similarity_explorer.pipeline.label_sets import LabelClass, LabelSet
from earth_similarity_explorer.pipeline.stages.evaluation import (
    find_pixel_positions,
    get_class_search_scores,
    read_patch_query,
    read_pixel_codes,
)
from earth_similarity_explorer.settings import CODES_NODATA, EMBEDDING_BANDS


# TESTS
def test_pixel_codes_come_from_where_each_pixel_lies_in_the_code_raster(
    two_tiles: list[Path], tmp_path: Path
) -> None:
    """A pixel's codes are read where the pixel lies in a code raster larger than it."""
    # A raster one pixel wider than the tiles on every side, from x -10 and y 110. Each
    # pixel's stage-1 code is its row and its stage-2 code its column
    rows, cols = np.indices(dimensions=(4, 6))
    with rasterio.open(
        fp=tmp_path / "codes.tif",
        mode="w",
        driver="GTiff",
        width=6,
        height=4,
        count=2,
        dtype="uint16",
        crs="EPSG:32632",
        transform=from_origin(west=-10, north=110, xsize=10, ysize=10),
        nodata=CODES_NODATA,
    ) as destination:
        destination.write(np.stack(arrays=[rows, cols]).astype(dtype=np.uint16))

    stage1_ids, stage2_ids = read_pixel_codes(
        pixel_ids=np.array(object=[4, 0, 2]),
        tile_dirs=two_tiles,
        offsets=get_pixel_offsets(tile_dirs=two_tiles),
        codes_path=tmp_path / "codes.tif",
    )

    # Pixel 4 lies in row 1 and column 4, pixel 0 in row 1 and column 1, and pixel 2 in
    # row 2 and column 2
    np.testing.assert_array_equal(actual=stage1_ids, desired=[1, 1, 2])
    np.testing.assert_array_equal(actual=stage2_ids, desired=[4, 1, 2])


def test_class_search_scores_cap_the_ratio_and_compare_at_each_best_threshold() -> None:
    """A ratio is capped at 1, and each search retrieves at its own best threshold."""
    # Pixels 0 and 1 belong to the class. The query scores each pixel by its first
    # value. The raw search ranks pixel 2 above pixel 1 and retrieves pixels 0 to 2 at
    # its best F1 of 0.8. The codebook search ranks the class first and retrieves
    # pixels 0 and 1 at its best F1 of 1
    vectors: np.ndarray = np.array(object=[[0.9, 0], [0.2, 0], [0.5, 0], [0.1, 0]])
    approximations: np.ndarray = np.array(
        object=[[0.9, 0], [0.6, 0], [0.5, 0], [0.1, 0]]
    )

    class_search_scores: pd.DataFrame = get_class_search_scores(
        queries=np.array(object=[[1.0, 0.0]]),
        vectors=vectors,
        approximations=approximations,
        class_masks=np.array(object=[[True, True, False, False]]),
    )

    assert class_search_scores.iloc[0].to_dict() == pytest.approx(
        expected={
            "raw_best_f1": 0.8,
            "codebook_best_f1": 1,
            "class_retrieval_ratio": 1,
            "same_share": 2 / 3,
            "raw_only_share": 1 / 3,
            "codebook_only_share": 0,
        }
    )


def test_pixel_positions_are_where_each_pixel_lies_in_the_code_raster(
    two_tiles: list[Path],
) -> None:
    """A pixel's position is its row and column in a code raster larger than it."""
    # The raster of the test above, one pixel wider than the tiles on every side
    rows, cols = find_pixel_positions(
        pixel_ids=np.array(object=[4, 0, 2]),
        tile_dirs=two_tiles,
        offsets=get_pixel_offsets(tile_dirs=two_tiles),
        area_transform=from_origin(west=-10, north=110, xsize=10, ysize=10),
    )

    np.testing.assert_array_equal(actual=rows, desired=[1, 1, 2])
    np.testing.assert_array_equal(actual=cols, desired=[4, 1, 2])


@pytest.mark.parametrize(
    argnames=("row", "col", "expected_query"),
    argvalues=[
        # East, north, west and north
        (1, 1, [0, 0.5]),
        # East, north and west, with the rest of the window beyond the raster's edges
        (0, 0, [0, 1 / 3]),
    ],
    ids=["centre", "corner"],
)
def test_patch_query_averages_the_class_pixels_inside_the_area_in_its_window(
    tmp_path: Path, row: int, col: int, expected_query: list[float]
) -> None:
    """A patch query is the mean of the class's pixels inside the area in its window."""
    # A 3 × 3 code raster whose stage-1 codes point east (0), north (1) or west (2),
    # with · outside the area. The label map gives each pixel the class code 1 or 2.
    # The window of radius 1 averages the class-1 pixels that lie inside the area.
    #
    #     stage-1 codes   class codes
    #       0  1  ·         1  1  1
    #       0  2  1         2  1  1
    #       ·  1  0         1  2  2
    nodata: int = CODES_NODATA
    stage1_ids: np.ndarray = np.array(
        object=[[0, 1, nodata], [0, 2, 1], [nodata, 1, 0]], dtype=np.uint16
    )
    # The code raster with its stage-2 codes of 0, and the label map with no-data 0
    for name, bands, dtype, raster_nodata in [
        (
            "codes.tif",
            np.stack(arrays=[stage1_ids, np.zeros_like(a=stage1_ids)]),
            "uint16",
            CODES_NODATA,
        ),
        ("map.tif", np.array(object=[[[1, 1, 1], [2, 1, 1], [1, 2, 2]]]), "uint8", 0),
    ]:
        with rasterio.open(
            fp=tmp_path / name,
            mode="w",
            driver="GTiff",
            width=3,
            height=3,
            count=len(bands),
            dtype=dtype,
            crs="EPSG:32632",
            transform=from_origin(west=0, north=30, xsize=10, ysize=10),
            nodata=raster_nodata,
        ) as destination:
            destination.write(bands.astype(dtype=dtype))
    # Stage-1 means that point east, north and west, and a stage-2 code of zeros
    stage1_means: np.ndarray = np.zeros(
        shape=(3, len(EMBEDDING_BANDS)), dtype=np.float32
    )
    stage1_means[:, :2] = [[1, 0], [0, 1], [-1, 0]]
    codebook: Codebook = Codebook(
        stage1_codes=stage1_means,
        stage1_means=stage1_means,
        stage2_codes=np.zeros(shape=(1, len(EMBEDDING_BANDS)), dtype=np.float32),
    )
    label_set: LabelSet = LabelSet(
        name="Test",
        source="Test map",
        producer="Tests",
        reference_year=2024,
        url="https://example.org",
        license="CC BY 4.0",
        attribution="Tests",
        changes="None",
        source_crs="EPSG:32632",
        file="map.tif",
        class_column="band 1",
        classes=[LabelClass(code=1, name="One"), LabelClass(code=2, name="Two")],
    )

    with rasterio.open(fp=tmp_path / "codes.tif") as source:
        query: np.ndarray = read_patch_query(
            source=source,
            label_set_path=tmp_path / "map.yaml",
            label_set=label_set,
            class_index=0,
            row=row,
            col=col,
            radius=1,
            codebook=codebook,
        )

    np.testing.assert_allclose(
        actual=query, desired=expected_query + [0.0] * 62, atol=1e-7
    )

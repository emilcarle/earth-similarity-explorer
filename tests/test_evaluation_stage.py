"""Tests of the evaluation stage (pipeline.stages.evaluation)."""

from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.pipeline.embeddings import get_pixel_offsets
from earth_similarity_explorer.pipeline.stages.evaluation import (
    get_class_search_scores,
    read_pixel_codes,
)
from earth_similarity_explorer.settings import CODES_NODATA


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

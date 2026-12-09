"""Tests of the evaluation stage (pipeline.stages.evaluation)."""

from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_origin

from earth_similarity_explorer.pipeline.embeddings import get_pixel_offsets
from earth_similarity_explorer.pipeline.stages.evaluation import read_pixel_codes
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

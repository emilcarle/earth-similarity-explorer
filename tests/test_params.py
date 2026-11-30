"""Tests for the pipeline parameters."""

from pathlib import Path
from typing import Any

import pytest
import yaml
from pydantic import ValidationError

from earth_similarity_explorer.config import ParamOverrides
from earth_similarity_explorer.params import Params, load_params

VALID_PARAMS: dict[str, Any] = {
    "areas": ["test-area"],
    "export": {"tile_size_m": 20000},
    "grid": {"cell_size_m": 100},
    "scan": {
        "evaluation_pixels": 1000,
        "pilot_pixels": 1000,
        "codes": 16,
        "tolerance": 0.001,
        "max_iterations": 20,
    },
    "sample": {"points_per_code": 50, "alphas": [0, 0.5, 1]},
    "sweep": {
        "id_bits": 24,
        "stage1_bits": [12, 16],
        "tolerance": 0.001,
        "max_iterations": 20,
    },
    "evaluation": {
        "max_queries_per_class": 30,
        "max_queries_per_polygon": 3,
        "band_percentiles": [0, 50, 90, 100],
        "queries_per_band": 20,
        "shares_percent": [0.1, 1, 5],
        "score_bins": 1024,
        "bootstrap_resamples": 100,
        "confidence": 0.95,
    },
}


# HELPER FUNCTIONS
def changed(section: str, **values: object) -> dict[str, Any]:
    """Return one section of the valid parameters with some values changed."""
    return {section: VALID_PARAMS[section] | values}


# TESTS
@pytest.mark.parametrize(
    argnames="changes",
    argvalues=[
        changed(section="grid", cell_size_m=105),
        changed(section="grid", cell_size_m="100"),
        changed(section="export", tile_size_m=20005),
        # 20 km is not a multiple of 300 m, so a cell would cross a tile edge
        changed(section="grid", cell_size_m=300),
        {"areas": []},
        {"segmentation": {}},
        # 24 stage-1 bits would leave no bit for stage 2
        changed(section="sweep", stage1_bits=[12, 24]),
        # 16 stage-1 bits fill a 14-bit ID
        changed(section="sweep", id_bits=14),
        # The ID tiles hold 24 bits
        changed(section="sweep", id_bits=25),
        changed(section="sweep", stage1_bits=[16, 12]),
        # 17 stage-1 bits give IDs beyond the uint16 code raster
        changed(section="sweep", stage1_bits=[12, 17]),
        # 8 stage-1 bits leave 16 for stage 2, whose last ID is the no-data value
        changed(section="sweep", stage1_bits=[8, 16]),
        # A tolerance of 1 would stop k-means after its second iteration, whatever it gained
        changed(section="sweep", tolerance=1),
        changed(section="sample", alphas=[0, 0.5, 0.5]),
        changed(section="sample", alphas=[]),
        changed(section="sample", alphas=[-0.5, 0]),
        # The top 1 % of pixels would fall into no band
        changed(section="evaluation", band_percentiles=[0, 50, 99]),
        changed(section="evaluation", shares_percent=[0, 1]),
        changed(section="evaluation", max_queries_per_polygon=31),
    ],
    ids=[
        "cell-cuts-pixels",
        "cell-size-as-string",
        "tile-cuts-pixels",
        "cell-crosses-tiles",
        "no-areas",
        "unknown-section",
        "no-stage2-bits",
        "stage1-bits-fill-the-id",
        "id-exceeds-tiles",
        "bits-not-sorted",
        "stage1-exceeds-code-raster",
        "stage2-exceeds-code-raster",
        "tolerance-not-a-share",
        "duplicate-alpha",
        "no-alphas",
        "negative-alpha",
        "bands-miss-pixels",
        "empty-share",
        "polygon-queries-exceed-class",
    ],
)
def test_invalid_params_fail(tmp_path: Path, changes: dict[str, object]) -> None:
    """Invalid parameters fail to load."""
    path: Path = tmp_path / "params.yaml"
    path.write_text(data=yaml.safe_dump(data=VALID_PARAMS | changes), encoding="utf-8")

    with pytest.raises(expected_exception=ValidationError):
        load_params(params_yaml_path=path)


def test_valid_params_load(tmp_path: Path) -> None:
    """The valid parameters load, so each invalid case fails only by its change."""
    path: Path = tmp_path / "params.yaml"
    path.write_text(data=yaml.safe_dump(data=VALID_PARAMS), encoding="utf-8")

    load_params(params_yaml_path=path)


def test_overrides_replace_only_their_keys(tmp_path: Path) -> None:
    """An override replaces its own key and keeps the other keys of the section."""
    path: Path = tmp_path / "params.yaml"
    path.write_text(data=yaml.safe_dump(data=VALID_PARAMS), encoding="utf-8")

    params: Params = load_params(
        params_yaml_path=path, overrides=ParamOverrides(scan={"codes": 8})
    )

    assert params.scan.codes == 8
    assert params.scan.pilot_pixels == VALID_PARAMS["scan"]["pilot_pixels"]

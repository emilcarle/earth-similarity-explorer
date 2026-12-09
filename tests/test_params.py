"""Tests of the pipeline parameters (pipeline.params)."""

from pathlib import Path
from typing import Any

import pytest
import yaml
from pydantic import ValidationError

from earth_similarity_explorer.pipeline.config import ParamOverrides
from earth_similarity_explorer.pipeline.params import Params, load_params

VALID_PARAMS: dict[str, Any] = {
    "areas": ["test-area"],
    "export": {"tile_size_m": 20000},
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
        "band_percentiles": [0, 50, 90, 100],
        "signature_alphas": [0, 0.003],
        "bootstrap_resamples": 1000,
        "confidence": 0.95,
        "query_alphas": [0.003, 3],
        "queries_per_class": 20,
        "scored_pixels": 1000,
        "patch_radius_px": 15,
    },
    "signature": {"class_alpha": 0.003, "ground_alpha": 3},
}


# HELPER FUNCTIONS
def changed(section: str, **values: object) -> dict[str, Any]:
    """Return one section of the valid parameters with some of its values changed.

    Args:
        section: Name of the section in params.yaml.
        **values: New values of the section's keys to replace or add.

    Returns:
        The changed section under its name (dict with one key).
    """
    return {section: VALID_PARAMS[section] | values}


# TESTS
@pytest.mark.parametrize(
    argnames="changes",
    argvalues=[
        # Whole pixels, but not whole code tiles of 5 km
        changed(section="export", tile_size_m=20010),
        changed(section="export", tile_size_m="20000"),
        {"areas": []},
        {"segmentation": {}},
        # 24 stage-1 bits would leave no bit for stage 2
        changed(section="sweep", stage1_bits=[12, 24]),
        # 16 stage-1 bits fill a 14-bit ID
        changed(section="sweep", id_bits=14),
        # The ID tiles hold CODE_ID_BITS bits
        changed(section="sweep", id_bits=25),
        changed(section="sweep", stage1_bits=[16, 12]),
        # 17 stage-1 bits give IDs beyond the uint16 code raster
        changed(section="sweep", stage1_bits=[12, 17]),
        # 8 stage-1 bits leave 16 for stage 2, whose last ID is the no-data value
        changed(section="sweep", stage1_bits=[8, 16]),
        # A tolerance of 1 would stop k-means after its second iteration, whatever it
        # gained
        changed(section="sweep", tolerance=1),
        changed(section="sample", alphas=[0, 0.5, 0.5]),
        changed(section="sample", alphas=[]),
        changed(section="sample", alphas=[-0.5, 0]),
        # The top 1 % of pixels would fall into no band
        changed(section="evaluation", band_percentiles=[0, 50, 99]),
        changed(section="evaluation", confidence=1),
        # A mixed selection's alpha moves on a log scale, which has no 0
        changed(section="signature", class_alpha=0),
    ],
    ids=[
        "tile-cuts-pixels",
        "tile-size-as-string",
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
        "confidence-not-a-share",
        "zero-signature-alpha",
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

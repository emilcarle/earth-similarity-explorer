"""Tests for the search API."""

from collections.abc import Iterator
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from httpx import Response

from earth_similarity_explorer.api import app as app_module
from earth_similarity_explorer.settings import (
    CODEBOOK_BIN_FILE,
    CODEBOOK_DTYPE,
    EMBEDDING_BANDS,
    RELEASE_METADATA_FILE,
    SCORE_DTYPE,
)
from earth_similarity_explorer.shared import ReleaseMetadata


# FIXTURES
@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """Start the API on one tiny area named test with 3 stage-1 means and 2 stage-2 codes."""
    # Stage-1 means that point east, north and west, and two short stage-2 codes that
    # point east and north
    codebook: np.ndarray = np.zeros(shape=(5, len(EMBEDDING_BANDS)), dtype=np.float32)
    codebook[:, :2] = [[1, 0], [0, 1], [-1, 0], [0.1, 0], [0, 0.1]]
    metadata: ReleaseMetadata = ReleaseMetadata(
        epsg=32632,
        west=0.0,
        north=100.0,
        pixel_size_m=10.0,
        width=10,
        height=10,
        stage1_codes=3,
        stage2_codes=2,
        stage2_bits=1,
        tile_size_px=500,
        tiles=[[(0, 0)]],
        inverse_length_min=0.9,
        inverse_length_max=1.1,
        stage1_score_bound=1.0,
        stage2_score_bound=0.1,
    )
    release_dir: Path = tmp_path / "test"
    release_dir.mkdir()
    (release_dir / CODEBOOK_BIN_FILE).write_bytes(
        data=codebook.astype(dtype=CODEBOOK_DTYPE).tobytes()
    )
    (release_dir / RELEASE_METADATA_FILE).write_text(
        data=metadata.model_dump_json(), encoding="utf-8"
    )

    # The lifespan loads the releases from tmp_path instead of data/release
    monkeypatch.setattr(target=app_module, name="RELEASE_DIR", value=tmp_path)
    # Entering the with block runs the lifespan, leaving it shuts the API down
    with TestClient(app=app_module.app) as test_client:
        yield test_client


# TESTS
def test_health_lists_each_loaded_area_with_its_codebook_size(
    client: TestClient,
) -> None:
    """Health reports ok and the number of codes per stage of every area found in the release folder."""
    response: Response = client.get(url="/health")

    assert response.json() == {
        "status": "ok",
        "areas": {"test": {"stage1_codes": 3, "stage2_codes": 2}},
    }


def test_similar_returns_the_stage1_then_the_stage2_scores_as_16_bit_integers(
    client: TestClient,
) -> None:
    """A click returns one uint16 per stage-1 code and then one per stage-2 code, each on its stage's score bound."""
    # The clicked pair (west plus a short east) points west, so the stage-1 means score
    # −1, 0 and 1 (bound 1) and the stage-2 codes −0.1 and 0 (bound 0.1)
    response: Response = client.get(
        url="/areas/test/similar", params={"stage1_code": 2, "stage2_code": 0}
    )

    assert response.headers["content-type"] == "application/octet-stream"
    levels: np.ndarray = np.frombuffer(buffer=response.content, dtype=SCORE_DTYPE)
    assert levels.tolist() == [0, 32768, 65535, 0, 32768]


@pytest.mark.parametrize(
    argnames=("url", "status_code"),
    argvalues=[
        # An area without a release
        ("/areas/nowhere/similar?stage1_code=0&stage2_code=0", 404),
        # One past the last stage-1 code and one past the last stage-2 code
        ("/areas/test/similar?stage1_code=3&stage2_code=0", 404),
        ("/areas/test/similar?stage1_code=0&stage2_code=2", 404),
        # Negative codes are rejected before the endpoint runs
        ("/areas/test/similar?stage1_code=-1&stage2_code=0", 422),
    ],
)
def test_similar_rejects_code_pairs_outside_the_codebook(
    client: TestClient, url: str, status_code: int
) -> None:
    """Searches in an unknown area or for codes the codebook doesn't have return an error status."""
    response: Response = client.get(url=url)

    assert response.status_code == status_code

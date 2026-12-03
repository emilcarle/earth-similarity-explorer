"""API for the Earth Similarity Explorer.

Run from the project root with uv run uvicorn earth_similarity_explorer.api.app:app
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Response, status
from pydantic import BaseModel

from earth_similarity_explorer.api.search import encode_scores, score_codes
from earth_similarity_explorer.settings import (
    CODEBOOK_BIN_FILE,
    CODEBOOK_DTYPE,
    EMBEDDING_BANDS,
    RELEASE_DIR,
    RELEASE_METADATA_FILE,
)
from earth_similarity_explorer.shared import ReleaseMetadata


# RESPONSE MODELS
class ReleaseSummary(BaseModel):
    """The loaded release of one area."""

    stage1_codes: int
    stage2_codes: int


class Health(BaseModel):
    """The API's status and the release it has loaded for each area."""

    status: str
    areas: dict[str, ReleaseSummary]


# LOADING
@dataclass(frozen=True)
class LoadedArea:
    """Everything the API keeps in memory for one area."""

    metadata: ReleaseMetadata
    # The codebook in ID order, the stage-1 means (K1 × 64) and the stage-2 codes (K2 × 64)
    stage1_means: np.ndarray
    stage2_codes: np.ndarray


def load_area(release_dir: Path) -> LoadedArea:
    """Read an area's release metadata and its codebook from the area's release folder."""
    # Read and check the metadata, which gives the number of codes in each stage
    metadata: ReleaseMetadata = ReleaseMetadata.model_validate_json(
        json_data=(release_dir / RELEASE_METADATA_FILE).read_text(encoding="utf-8")
    )
    # Read the codebook's float32 values as one code per row ((K1 + K2) × 64)
    # The reshape fails if the file doesn't hold exactly K1 + K2 codes
    codebook: np.ndarray = np.reshape(
        np.fromfile(file=release_dir / CODEBOOK_BIN_FILE, dtype=CODEBOOK_DTYPE),
        shape=(metadata.stage1_codes + metadata.stage2_codes, len(EMBEDDING_BANDS)),
    )
    # Split the stage-1 means (first K1 rows) from the stage-2 codes (the rest)
    return LoadedArea(
        metadata=metadata,
        stage1_means=codebook[: metadata.stage1_codes],
        stage2_codes=codebook[metadata.stage1_codes :],
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Load every area's release before the first request."""
    # One entry per area, keyed by the area id in the release folder's name
    areas: dict[str, LoadedArea] = {
        path.parent.name: load_area(release_dir=path.parent)
        for path in sorted(RELEASE_DIR.glob(pattern=f"*/{RELEASE_METADATA_FILE}"))
    }
    app.state.areas = areas
    # The API answers requests while the lifespan waits
    yield


app: FastAPI = FastAPI(title="Earth Similarity Explorer", lifespan=lifespan)


def get_area(area: str) -> LoadedArea:
    """Return a loaded area, or answer 404 when the API has no area of that name."""
    loaded: LoadedArea | None = app.state.areas.get(area)
    if loaded is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"Unknown area: {area}"
        )
    return loaded


# ENDPOINTS
@app.get(path="/health")
def health() -> Health:
    """Report that the API runs and which release it has loaded for each area."""
    return Health(
        status="ok",
        areas={
            area: ReleaseSummary(
                stage1_codes=loaded.metadata.stage1_codes,
                stage2_codes=loaded.metadata.stage2_codes,
            )
            for area, loaded in app.state.areas.items()
        },
    )


@app.get(path="/areas/{area}/similar")
def similar(
    area: str,
    stage1_code: Annotated[int, Query(ge=0)],
    stage2_code: Annotated[int, Query(ge=0)],
) -> Response:
    """Return the similarity of every stage-1 code and then every stage-2 code to the clicked code pair."""
    # Check that both codes exist in the area's codebook
    loaded: LoadedArea = get_area(area=area)
    if (
        stage1_code >= loaded.metadata.stage1_codes
        or stage2_code >= loaded.metadata.stage2_codes
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Area {area} has no code pair ({stage1_code}, {stage2_code})",
        )

    # Score every code and send the stage-1 scores, then the stage-2 scores, each on
    # its own bound
    stage1_scores, stage2_scores = score_codes(
        stage1_means=loaded.stage1_means,
        stage2_codes=loaded.stage2_codes,
        stage1_code=stage1_code,
        stage2_code=stage2_code,
    )
    return Response(
        content=encode_scores(
            scores=stage1_scores, score_bound=loaded.metadata.stage1_score_bound
        )
        + encode_scores(
            scores=stage2_scores, score_bound=loaded.metadata.stage2_score_bound
        ),
        media_type="application/octet-stream",
    )

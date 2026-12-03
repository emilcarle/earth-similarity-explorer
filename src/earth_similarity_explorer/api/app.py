"""API for the Earth Similarity Explorer.

Run from the project root with uv run uvicorn earth_similarity_explorer.api.app:app
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, status
from pydantic import BaseModel

from earth_similarity_explorer.settings import (
    CODEBOOK_BIN_FILE,
    RELEASE_DIR,
    RELEASE_METADATA_FILE,
)
from earth_similarity_explorer.shared import ReleaseMetadata, load_codebook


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
    stage1_means, stage2_codes = load_codebook(
        path=release_dir / CODEBOOK_BIN_FILE,
        stage1_codes=metadata.stage1_codes,
        stage2_codes=metadata.stage2_codes,
    )
    return LoadedArea(
        metadata=metadata, stage1_means=stage1_means, stage2_codes=stage2_codes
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

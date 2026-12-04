"""API for the Earth Similarity Explorer.

Run from the project root with uv run uvicorn earth_similarity_explorer.api.app:app
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

import numpy as np
import shapely
from fastapi import FastAPI, HTTPException, Query, Response, status
from pydantic import BaseModel

from earth_similarity_explorer.api.cloud import (
    PCA,
    CodePairs,
    count_code_pairs,
    fit_pca,
    get_cloud_positions,
)
from earth_similarity_explorer.api.search import (
    decode_scores,
    encode_scores,
    get_selection_query,
    score_codes,
)
from earth_similarity_explorer.api.selection import (
    Selection,
    choose_selection_level,
    find_selected_pixels,
    get_code_weights,
)
from earth_similarity_explorer.api.slider_thresholds import (
    PixelCounts,
    choose_slider_level,
    count_code_combinations,
    get_combination_similarities,
    get_similarity_histogram,
    get_slider_breaks,
    get_slider_thresholds,
)
from earth_similarity_explorer.settings import (
    CLOUD_EXPLAINED_VARIANCE_HEADER,
    CLOUD_MIN_PAIRS,
    CODEBOOK_BIN_FILE,
    CODEBOOK_DTYPE,
    EMBEDDING_BANDS,
    RELEASE_DIR,
    RELEASE_METADATA_FILE,
    SELECTION_LEVEL_HEADER,
    SELECTION_MAX_BODY_BYTES,
    SLIDER_BREAKS_HEADER,
    SLIDER_DTYPE,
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
    """Everything the API keeps in memory for one area, and where it reads the area's code tiles."""

    release_dir: Path
    metadata: ReleaseMetadata
    # The codebook in ID order, the stage-1 means (K1 × 64) and the stage-2 codes (K2 × 64)
    stage1_means: np.ndarray
    stage2_codes: np.ndarray
    # The area's pixels counted per combination of codes and inverse length, from which
    # the similarity slider's shares are calculated
    combinations: PixelCounts
    # The cloud axes of the whole area (3 × 64), which every cloud's axes point along
    global_axes: np.ndarray


def load_area(release_dir: Path) -> LoadedArea:
    """Read an area's release metadata and its codebook, count its pixels per combination of codes, and fit the cloud axes of the whole area, from the area's release folder."""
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
    stage1_means: np.ndarray = codebook[: metadata.stage1_codes]
    stage2_codes: np.ndarray = codebook[metadata.stage1_codes :]
    # Select the whole area as the rectangle of its raster and read it at the level the
    # selection budgets allow, like any other selection
    raster_box: shapely.Polygon = shapely.box(
        xmin=metadata.west,
        ymin=metadata.north - metadata.height * metadata.pixel_size_m,
        xmax=metadata.west + metadata.width * metadata.pixel_size_m,
        ymax=metadata.north,
    )
    area_stage1_codes, area_stage2_codes, _ = find_selected_pixels(
        release_dir=release_dir,
        metadata=metadata,
        geometry=raster_box,
        level=choose_selection_level(metadata=metadata, geometry=raster_box),
    )
    # Fit the global axes without reference axes, so each axis points along its
    # largest component
    global_pca: PCA = fit_pca(
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        pairs=count_code_pairs(
            stage1_codes=area_stage1_codes,
            stage2_codes=area_stage2_codes,
            stage2_count=metadata.stage2_codes,
        ),
    )
    # Count the area's pixels for the slider at the finest level within its budget
    return LoadedArea(
        release_dir=release_dir,
        metadata=metadata,
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        combinations=count_code_combinations(
            release_dir=release_dir,
            metadata=metadata,
            level=choose_slider_level(metadata=metadata),
        ),
        global_axes=global_pca.axes,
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


def read_selection(
    loaded: LoadedArea, selection: Selection
) -> tuple[int, np.ndarray, np.ndarray, np.ndarray]:
    """Return the pyramid level a selection is read at and the stage-1 code, stage-2 code and inverse length of each of its pixels, or answer 422 when it holds no pixel of the area."""
    # Read the selected pixels at the finest level within the budgets
    level: int = choose_selection_level(
        metadata=loaded.metadata, geometry=selection.geometry
    )
    stage1_codes, stage2_codes, inverse_lengths = find_selected_pixels(
        release_dir=loaded.release_dir,
        metadata=loaded.metadata,
        geometry=selection.geometry,
        level=level,
    )
    # Refuse a selection without a pixel of the area, which has neither a mean nor axes
    if len(inverse_lengths) == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The selection holds no pixel of the area",
        )
    return level, stage1_codes, stage2_codes, inverse_lengths


def build_score_response(loaded: LoadedArea, query_vector: np.ndarray) -> Response:
    """Return the similarity of every stage-1 code and then every stage-2 code to a query, followed by the similarity slider's threshold and highlighted share at every position, as a binary response with the slider positions of the search's natural breaks in a header."""
    # Score every code against the query and encode the stage-1 scores and the stage-2
    # scores, each on its own bound
    stage1_scores, stage2_scores = score_codes(
        stage1_means=loaded.stage1_means,
        stage2_codes=loaded.stage2_codes,
        query_vector=query_vector,
    )
    encoded_stage1_scores: bytes = encode_scores(
        scores=stage1_scores, score_bound=loaded.metadata.stage1_score_bound
    )
    encoded_stage2_scores: bytes = encode_scores(
        scores=stage2_scores, score_bound=loaded.metadata.stage2_score_bound
    )
    # Count the area's pixels by similarity from the scores as the page decodes them, so
    # each threshold highlights on the page the share it was found for
    bin_pixels, bin_edges = get_similarity_histogram(
        similarities=get_combination_similarities(
            combinations=loaded.combinations,
            stage1_scores=decode_scores(
                encoded_scores=encoded_stage1_scores,
                score_bound=loaded.metadata.stage1_score_bound,
            ),
            stage2_scores=decode_scores(
                encoded_scores=encoded_stage2_scores,
                score_bound=loaded.metadata.stage2_score_bound,
            ),
        ),
        pixel_counts=loaded.combinations.pixel_counts,
    )
    thresholds, highlighted_shares = get_slider_thresholds(
        bin_pixels=bin_pixels, bin_edges=bin_edges
    )
    # Send the scores, then the thresholds, then the shares, and the slider positions of
    # the natural breaks in a header
    return Response(
        content=encoded_stage1_scores
        + encoded_stage2_scores
        + thresholds.astype(dtype=SLIDER_DTYPE).tobytes()
        + highlighted_shares.astype(dtype=SLIDER_DTYPE).tobytes(),
        media_type="application/octet-stream",
        headers={
            SLIDER_BREAKS_HEADER: ",".join(
                str(position) for position in get_slider_breaks(bin_pixels=bin_pixels)
            )
        },
    )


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
def similar_to_pixel(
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

    # Score every code against the clicked pixel's approximation (its stage-1 mean plus
    # its stage-2 code)
    return build_score_response(
        loaded=loaded,
        query_vector=loaded.stage1_means[stage1_code]
        + loaded.stage2_codes[stage2_code],
    )


# Refuse larger bodies with 413 while they arrive, before they are parsed
@app.post(path="/areas/{area}/similar", max_body_size=SELECTION_MAX_BODY_BYTES)
def similar_to_selection(area: str, selection: Selection) -> Response:
    """Return the similarity of every stage-1 code and then every stage-2 code to the mean of the selected pixels, with the pyramid level read in a header."""
    loaded: LoadedArea = get_area(area=area)
    level, stage1_codes, stage2_codes, inverse_lengths = read_selection(
        loaded=loaded, selection=selection
    )
    # Score every code against the mean of the selected pixels' unit approximations,
    # summed per code from the inverse lengths of its pixels
    response: Response = build_score_response(
        loaded=loaded,
        query_vector=get_selection_query(
            stage1_means=loaded.stage1_means,
            stage2_codes=loaded.stage2_codes,
            stage1_weights=get_code_weights(
                codes=stage1_codes,
                inverse_lengths=inverse_lengths,
                code_count=loaded.metadata.stage1_codes,
            ),
            stage2_weights=get_code_weights(
                codes=stage2_codes,
                inverse_lengths=inverse_lengths,
                code_count=loaded.metadata.stage2_codes,
            ),
        ),
    )
    response.headers[SELECTION_LEVEL_HEADER] = str(level)
    return response


@app.post(path="/areas/{area}/cloud", max_body_size=SELECTION_MAX_BODY_BYTES)
def cloud(area: str, selection: Selection) -> Response:
    """Return the cloud position of every stage-1 code and then every stage-2 code from a PCA of the selected pixels, as 16-bit floats, with the explained variance of the three axes and the pyramid level read in headers."""
    loaded: LoadedArea = get_area(area=area)
    level, stage1_codes, stage2_codes, _ = read_selection(
        loaded=loaded, selection=selection
    )
    pairs: CodePairs = count_code_pairs(
        stage1_codes=stage1_codes,
        stage2_codes=stage2_codes,
        stage2_count=loaded.metadata.stage2_codes,
    )
    # Refuse a selection with too few different pairs, whose axes are degenerate
    if len(pairs.pixel_counts) < CLOUD_MIN_PAIRS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"The selection holds fewer than {CLOUD_MIN_PAIRS} different code pairs",
        )

    # Fit the selection's axes, pointing along the global axes so that the cloud of
    # the same selection always looks the same
    pca: PCA = fit_pca(
        stage1_means=loaded.stage1_means,
        stage2_codes=loaded.stage2_codes,
        pairs=pairs,
        reference_axes=loaded.global_axes,
    )
    return Response(
        content=get_cloud_positions(
            pca=pca,
            stage1_means=loaded.stage1_means,
            stage2_codes=loaded.stage2_codes,
            pairs=pairs,
        ).tobytes(),
        media_type="application/octet-stream",
        headers={
            SELECTION_LEVEL_HEADER: str(level),
            # Four decimals, a hundredth of a percent
            CLOUD_EXPLAINED_VARIANCE_HEADER: ",".join(
                f"{share:.4f}" for share in pca.explained_variance
            ),
        },
    )

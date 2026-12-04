"""Tests that the fixture area's release reproduces the embeddings of its pixels.

They run on the release the pipeline built from the fixture's export, and are skipped
where it hasn't been built.
"""

import json
from collections.abc import Iterator
from dataclasses import dataclass

import numpy as np
import pytest
import shapely
from fastapi.testclient import TestClient
from httpx import Response

from earth_similarity_explorer.api.app import LoadedArea, app, load_area
from earth_similarity_explorer.api.search import decode_scores
from earth_similarity_explorer.api.slider_thresholds import (
    PixelCounts,
    get_combination_similarities,
)
from earth_similarity_explorer.api.tiles import (
    decode_inverse_lengths,
    read_code_tile,
    split_code_ids,
)
from earth_similarity_explorer.pipeline.codebook import Codebook
from earth_similarity_explorer.pipeline.embeddings import (
    decode_tile,
    get_inside_mask,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.stages.assignment import get_pixel_errors
from earth_similarity_explorer.pipeline.stages.benchmark import find_polygon_ids
from earth_similarity_explorer.pipeline.stages.release import get_inverse_lengths
from earth_similarity_explorer.settings import (
    CODEBOOK_DIR,
    EMBEDDING_BANDS,
    INVERSE_LENGTH_BYTE_MAX,
    METRICS_FILE,
    NO_SEGMENT_ID,
    RELEASE_DIR,
    RELEASE_METADATA_FILE,
    SCORE_DTYPE,
)
from earth_similarity_explorer.shared import ReleaseMetadata

AREA_ID: str = "schlehdorf"

pytestmark = pytest.mark.skipif(
    condition=not (RELEASE_DIR / AREA_ID / RELEASE_METADATA_FILE).exists(),
    reason="the fixture's release has not been built",
)


@dataclass(frozen=True)
class AreaPixels:
    """Every pixel of the area in pixel ID order, as the release and the export hold it."""

    # Each pixel's two codes and inverse length from the code tiles, as combinations of
    # one pixel each
    codes: PixelCounts
    # Each pixel's unit vector from the export (pixels × 64)
    vectors: np.ndarray


# HELPER FUNCTIONS
def get_pixel_scores(
    response: Response, metadata: ReleaseMetadata, pixels: AreaPixels
) -> np.ndarray:
    """Return how similar every pixel is to the query of a search response, as the web page calculates it."""
    # The response starts with one score per stage-1 code, then one per stage-2 code
    stage2_start: int = metadata.stage1_codes * np.dtype(SCORE_DTYPE).itemsize
    stage2_end: int = (
        stage2_start + metadata.stage2_codes * np.dtype(SCORE_DTYPE).itemsize
    )
    return get_combination_similarities(
        combinations=pixels.codes,
        stage1_scores=decode_scores(
            encoded_scores=response.content[:stage2_start],
            score_bound=metadata.stage1_score_bound,
        ),
        stage2_scores=decode_scores(
            encoded_scores=response.content[stage2_start:stage2_end],
            score_bound=metadata.stage2_score_bound,
        ),
    )


def get_raw_scores(pixels: AreaPixels, query_vector: np.ndarray) -> np.ndarray:
    """Return the cosine similarity of every pixel's own vector to a query, the search without the codebook."""
    return pixels.vectors @ (query_vector / np.linalg.norm(x=query_vector))


# FIXTURES
@pytest.fixture(scope="module")
def client() -> Iterator[TestClient]:
    """Start the API on the releases in the release folder."""
    with TestClient(app=app) as test_client:
        yield test_client


@pytest.fixture(scope="module")
def loaded() -> LoadedArea:
    """Load the fixture's release as the API does."""
    return load_area(release_dir=RELEASE_DIR / AREA_ID)


@pytest.fixture(scope="module")
def pixels(loaded: LoadedArea) -> AreaPixels:
    """Read every pixel of the area, its codes from the release's code tiles and its vector from the export."""
    metadata: ReleaseMetadata = loaded.metadata
    # Assemble the full-resolution code tiles into the code raster, outside the area
    # where no tile was written
    packed_ids: np.ndarray = np.full(
        shape=(metadata.height, metadata.width),
        fill_value=NO_SEGMENT_ID,
        dtype=np.uint32,
    )
    inverse_length_bytes: np.ndarray = np.zeros_like(a=packed_ids, dtype=np.uint8)
    size: int = metadata.tile_size_px
    for col, row in metadata.tiles[0]:
        window: tuple[slice, slice] = np.s_[
            row * size : (row + 1) * size, col * size : (col + 1) * size
        ]
        packed_ids[window], inverse_length_bytes[window] = read_code_tile(
            release_dir=loaded.release_dir, level=0, col=col, row=row
        )

    tile_ids: list[np.ndarray] = []
    tile_bytes: list[np.ndarray] = []
    tile_vectors: list[np.ndarray] = []
    for tile_dir in list_tile_dirs(area_id=AREA_ID):
        stored, transform = read_tile(tile_dir=tile_dir)
        # Cut the export tile's window out of the code raster, from the tile's top-left
        # corner
        first_row: int = round((metadata.north - transform.f) / metadata.pixel_size_m)
        first_col: int = round((transform.c - metadata.west) / metadata.pixel_size_m)
        window = np.s_[
            first_row : first_row + stored.shape[1],
            first_col : first_col + stored.shape[2],
        ]
        # Keep the pixels inside the area, row by row as the pixel IDs count
        is_inside: np.ndarray = get_inside_mask(stored=stored)
        tile_ids.append(packed_ids[window][is_inside])
        tile_bytes.append(inverse_length_bytes[window][is_inside])
        tile_vectors.append(decode_tile(stored=stored))
    area_ids: np.ndarray = np.concatenate(tile_ids)
    # The code tiles mark exactly the export's pixels as inside the area
    assert not np.any(area_ids == NO_SEGMENT_ID)
    assert len(area_ids) == np.count_nonzero(packed_ids != NO_SEGMENT_ID)

    stage1_codes, stage2_codes = split_code_ids(
        packed_ids=area_ids, stage2_bits=metadata.stage2_bits
    )
    return AreaPixels(
        codes=PixelCounts(
            stage1_codes=stage1_codes,
            stage2_codes=stage2_codes,
            inverse_lengths=decode_inverse_lengths(
                inverse_length_bytes=np.concatenate(tile_bytes), metadata=metadata
            ),
            pixel_counts=np.ones_like(a=area_ids),
        ),
        vectors=np.concatenate(tile_vectors),
    )


@pytest.fixture(scope="module")
def approximation_errors(loaded: LoadedArea, pixels: AreaPixels) -> np.ndarray:
    """Calculate how far each pixel's approximation in the release lies from the pixel, as the assignment stage does."""
    return get_pixel_errors(
        vectors=pixels.vectors,
        stage1_ids=pixels.codes.stage1_codes,
        stage2_ids=pixels.codes.stage2_codes,
        # A release holds no stage-1 codes, and the error doesn't use them
        codebook=Codebook(
            stage1_codes=np.empty(shape=(0, len(EMBEDDING_BANDS))),
            stage1_means=loaded.stage1_means,
            stage2_codes=loaded.stage2_codes,
        ),
    )


# TESTS
def test_release_approximates_the_pixels(approximation_errors: np.ndarray) -> None:
    """The approximations in the release lie on average less than 0.02 from their pixels (1 minus the cosine similarity)."""
    assert approximation_errors.mean() <= 0.02


def test_release_holds_the_measured_codebook(approximation_errors: np.ndarray) -> None:
    """The release's approximations have the error that the assignment stage measured on all pixels."""
    metrics: dict[str, float] = json.loads(
        s=(CODEBOOK_DIR / AREA_ID / METRICS_FILE).read_text(encoding="utf-8")
    )

    assert approximation_errors.mean() == pytest.approx(
        expected=metrics["approximation_error_all_pixels"], abs=1e-4
    )


def test_inverse_length_byte_matches_the_approximation(
    loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """Each pixel's inverse length lies within half a byte step of 1 over the length of its approximation."""
    inverse_lengths: np.ndarray = get_inverse_lengths(
        stage1_means=loaded.stage1_means, stage2_codes=loaded.stage2_codes
    )[pixels.codes.stage1_codes, pixels.codes.stage2_codes]
    byte_step: float = (
        loaded.metadata.inverse_length_max - loaded.metadata.inverse_length_min
    ) / INVERSE_LENGTH_BYTE_MAX

    # A little more than half a step, for the float32 codebook
    differences: np.ndarray = np.abs(pixels.codes.inverse_lengths - inverse_lengths)
    assert differences.max() <= byte_step / 2 + 1e-6


def test_click_scores_follow_the_raw_similarity(
    client: TestClient, loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """Over clicks on ten random pixels, every pixel's score lies on average within 0.06 of its raw cosine similarity."""
    clicked: np.ndarray = np.random.default_rng(seed=0).choice(
        a=len(pixels.vectors), size=10, replace=False
    )

    mean_differences: list[float] = []
    for pixel in clicked:
        response: Response = client.get(
            url=f"/areas/{AREA_ID}/similar",
            params={
                "stage1_code": int(pixels.codes.stage1_codes[pixel]),
                "stage2_code": int(pixels.codes.stage2_codes[pixel]),
            },
        )
        api_scores: np.ndarray = get_pixel_scores(
            response=response, metadata=loaded.metadata, pixels=pixels
        )
        raw_scores: np.ndarray = get_raw_scores(
            pixels=pixels, query_vector=pixels.vectors[pixel]
        )
        mean_differences.append(float(np.mean(np.abs(api_scores - raw_scores))))

    # Averaged over the clicks, since a click on a poorly approximated pixel shifts all
    # of its scores
    assert np.mean(mean_differences) <= 0.06, mean_differences


def test_selection_scores_follow_the_raw_similarity(
    client: TestClient, loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """For a selected square kilometre, every pixel's score lies on average within 0.06 of its raw cosine similarity to the mean of the selected pixels."""
    # A square on the shore of Kochelsee in UTM metres, whose edges fall between pixel
    # centres
    square: shapely.Polygon = shapely.box(
        xmin=674000, ymin=5280000, xmax=675000, ymax=5281000
    )
    # Mark the pixels whose centres lie in the square, as the API selects them
    is_selected: np.ndarray = (
        find_polygon_ids(polygons=[square], tile_dirs=list_tile_dirs(area_id=AREA_ID))
        == 0
    )

    response: Response = client.post(
        url=f"/areas/{AREA_ID}/similar",
        json={
            "type": "MultiPolygon",
            "coordinates": [[list(square.exterior.coords)]],
        },
    )
    api_scores: np.ndarray = get_pixel_scores(
        response=response, metadata=loaded.metadata, pixels=pixels
    )
    raw_scores: np.ndarray = get_raw_scores(
        pixels=pixels, query_vector=pixels.vectors[is_selected].mean(axis=0)
    )

    assert np.mean(np.abs(api_scores - raw_scores)) <= 0.06

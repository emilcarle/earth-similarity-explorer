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
from earth_similarity_explorer.api.tiles import (
    decode_inverse_lengths,
    read_code_tile,
    split_code_ids,
)
from earth_similarity_explorer.pipeline.embeddings import (
    decode_tile,
    get_inside_mask,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.settings import (
    CODE_TILE_SIZE_PX,
    CODEBOOK_DIR,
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
    """The pixels inside the area in row-major order, as the release and the export hold them."""

    # Each pixel's row and column in the release's code raster
    rows: np.ndarray
    cols: np.ndarray
    # Each pixel's two codes and its inverse length, from the release's code tiles
    stage1_codes: np.ndarray
    stage2_codes: np.ndarray
    inverse_lengths: np.ndarray
    # Each pixel's unit vector (pixels × 64), from the export, in the same order
    vectors: np.ndarray


# HELPER FUNCTIONS
def read_release_pixels(
    loaded: LoadedArea,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Return the row, column, both codes and the inverse length of every pixel of the area in the full-resolution code tiles, in row-major order."""
    metadata: ReleaseMetadata = loaded.metadata
    tile_parts: list[tuple[np.ndarray, ...]] = []
    for col, row in metadata.tiles[0]:
        # Decode the tile and keep its pixels inside the area
        packed_ids, inverse_length_bytes = read_code_tile(
            release_dir=loaded.release_dir, level=0, col=col, row=row
        )
        tile_rows, tile_cols = np.nonzero(packed_ids != NO_SEGMENT_ID)
        tile_parts.append(
            (
                row * CODE_TILE_SIZE_PX + tile_rows,
                col * CODE_TILE_SIZE_PX + tile_cols,
                packed_ids[tile_rows, tile_cols],
                inverse_length_bytes[tile_rows, tile_cols],
            )
        )
    rows, cols, packed_ids, inverse_length_bytes = (
        np.concatenate(part) for part in zip(*tile_parts, strict=True)
    )
    # Sort the pixels row by row over the whole raster
    order: np.ndarray = np.lexsort(keys=(cols, rows))
    stage1_codes, stage2_codes = split_code_ids(
        packed_ids=packed_ids[order], stage2_bits=metadata.stage2_bits
    )
    inverse_lengths: np.ndarray = decode_inverse_lengths(
        inverse_length_bytes=inverse_length_bytes[order], metadata=metadata
    )
    return rows[order], cols[order], stage1_codes, stage2_codes, inverse_lengths


def read_export_pixels(
    metadata: ReleaseMetadata,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return the row and column in the code raster and the unit vector of every pixel of the area in the export, in row-major order."""
    tile_parts: list[tuple[np.ndarray, ...]] = []
    for tile_dir in list_tile_dirs(area_id=AREA_ID):
        stored, transform = read_tile(tile_dir=tile_dir)
        # Find the tile's first row and column in the code raster from its top-left corner
        first_row: int = round((metadata.north - transform.f) / metadata.pixel_size_m)
        first_col: int = round((transform.c - metadata.west) / metadata.pixel_size_m)
        tile_rows, tile_cols = np.nonzero(get_inside_mask(stored=stored))
        tile_parts.append(
            (
                first_row + tile_rows,
                first_col + tile_cols,
                decode_tile(stored=stored),
            )
        )
    rows, cols, vectors = (
        np.concatenate(part) for part in zip(*tile_parts, strict=True)
    )
    # Sort the pixels row by row over the whole raster
    order: np.ndarray = np.lexsort(keys=(cols, rows))
    return rows[order], cols[order], vectors[order]


def get_approximations(loaded: LoadedArea, pixels: AreaPixels) -> np.ndarray:
    """Return each pixel's approximation, its stage-1 mean plus its stage-2 code."""
    return (
        loaded.stage1_means[pixels.stage1_codes]
        + loaded.stage2_codes[pixels.stage2_codes]
    )


def get_approximation_errors(loaded: LoadedArea, pixels: AreaPixels) -> np.ndarray:
    """Return how far each pixel's approximation lies from the pixel (1 minus their cosine similarity)."""
    approximations: np.ndarray = get_approximations(loaded=loaded, pixels=pixels)
    return 1 - np.sum(a=pixels.vectors * approximations, axis=1) / np.linalg.norm(
        x=approximations, axis=1
    )


def get_pixel_scores(
    response: Response, metadata: ReleaseMetadata, pixels: AreaPixels
) -> np.ndarray:
    """Return how similar every pixel is to the query of a search response, as the web page calculates it."""
    # The response starts with one score per stage-1 code, then one per stage-2 code
    split: int = metadata.stage1_codes * np.dtype(SCORE_DTYPE).itemsize
    end: int = split + metadata.stage2_codes * np.dtype(SCORE_DTYPE).itemsize
    stage1_scores: np.ndarray = decode_scores(
        encoded_scores=response.content[:split],
        score_bound=metadata.stage1_score_bound,
    )
    stage2_scores: np.ndarray = decode_scores(
        encoded_scores=response.content[split:end],
        score_bound=metadata.stage2_score_bound,
    )
    # Add the pixel's two code scores and multiply by its inverse length
    return (
        stage1_scores[pixels.stage1_codes] + stage2_scores[pixels.stage2_codes]
    ) * pixels.inverse_lengths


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
    """Read the area's pixels from the release and from the export, checking that both hold the same pixels."""
    rows, cols, stage1_codes, stage2_codes, inverse_lengths = read_release_pixels(
        loaded=loaded
    )
    export_rows, export_cols, vectors = read_export_pixels(metadata=loaded.metadata)
    # The code tiles mark exactly the export's pixels as inside the area
    np.testing.assert_array_equal(actual=export_rows, desired=rows)
    np.testing.assert_array_equal(actual=export_cols, desired=cols)
    return AreaPixels(
        rows=rows,
        cols=cols,
        stage1_codes=stage1_codes,
        stage2_codes=stage2_codes,
        inverse_lengths=inverse_lengths,
        vectors=vectors,
    )


# TESTS
def test_release_approximates_the_pixels(
    loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """The approximations in the release lie on average less than 0.02 from their pixels (1 minus the cosine similarity)."""
    errors: np.ndarray = get_approximation_errors(loaded=loaded, pixels=pixels)

    assert errors.mean() <= 0.02


def test_release_holds_the_measured_codebook(
    loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """The release's approximations have the error that the assignment stage measured on all pixels."""
    errors: np.ndarray = get_approximation_errors(loaded=loaded, pixels=pixels)
    metrics: dict[str, float] = json.loads(
        s=(CODEBOOK_DIR / AREA_ID / METRICS_FILE).read_text(encoding="utf-8")
    )

    assert errors.mean() == pytest.approx(
        expected=metrics["approximation_error_all_pixels"], abs=1e-4
    )


def test_inverse_length_byte_matches_the_approximation(
    loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """Each pixel's inverse length lies within half a byte step of 1 over the length of its approximation."""
    approximations: np.ndarray = get_approximations(loaded=loaded, pixels=pixels)
    byte_step: float = (
        loaded.metadata.inverse_length_max - loaded.metadata.inverse_length_min
    ) / INVERSE_LENGTH_BYTE_MAX

    # A little more than half a step, for the float32 codebook
    differences: np.ndarray = np.abs(
        pixels.inverse_lengths - 1 / np.linalg.norm(x=approximations, axis=1)
    )
    assert differences.max() <= byte_step / 2 + 1e-6


def test_click_scores_follow_the_raw_similarity(
    client: TestClient, loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """For clicks on ten random pixels, every pixel's score lies on average within 0.06 of its raw cosine similarity."""
    clicked: np.ndarray = np.random.default_rng(seed=0).choice(
        a=len(pixels.vectors), size=10, replace=False
    )

    mean_differences: list[float] = []
    for pixel in clicked:
        response: Response = client.get(
            url=f"/areas/{AREA_ID}/similar",
            params={
                "stage1_code": int(pixels.stage1_codes[pixel]),
                "stage2_code": int(pixels.stage2_codes[pixel]),
            },
        )
        api_scores: np.ndarray = get_pixel_scores(
            response=response, metadata=loaded.metadata, pixels=pixels
        )
        raw_scores: np.ndarray = get_raw_scores(
            pixels=pixels, query_vector=pixels.vectors[pixel]
        )
        mean_differences.append(float(np.mean(np.abs(api_scores - raw_scores))))

    assert max(mean_differences) <= 0.06, mean_differences


def test_selection_scores_follow_the_raw_similarity(
    client: TestClient, loaded: LoadedArea, pixels: AreaPixels
) -> None:
    """For a selected square kilometre, every pixel's score lies on average within 0.06 of its raw cosine similarity to the mean of the selected pixels."""
    # A square on the shore of Kochelsee in UTM metres, whose edges fall between pixel
    # centres
    square: shapely.Polygon = shapely.box(
        xmin=674000, ymin=5280000, xmax=675000, ymax=5281000
    )
    # Find the pixels whose centres lie in the square
    pixel_size_m: float = loaded.metadata.pixel_size_m
    selected: np.ndarray = shapely.contains_xy(
        square,
        x=loaded.metadata.west + (pixels.cols + 0.5) * pixel_size_m,
        y=loaded.metadata.north - (pixels.rows + 0.5) * pixel_size_m,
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
        pixels=pixels, query_vector=pixels.vectors[selected].mean(axis=0)
    )

    assert np.mean(np.abs(api_scores - raw_scores)) <= 0.06

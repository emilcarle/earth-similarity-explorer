"""Tests for the assignment stage, which chooses the winning codebook and assigns the pixels."""

import numpy as np
import pandas as pd
import pytest

from earth_similarity_explorer.pipeline.codebook import Codebook, find_pixel_codes
from earth_similarity_explorer.pipeline.evaluation import get_class_retrieval
from earth_similarity_explorer.pipeline.stages.assignment import (
    build_code_tables,
    build_stage1_graph,
    find_tile_codes,
    get_best_f1_threshold,
    get_best_model,
    get_overlap_shares,
    get_pixel_errors,
)
from earth_similarity_explorer.settings import CODES_NODATA, EXPORT_INT8_NODATA


# TESTS
def test_winner_is_the_first_run_with_the_lowest_relative_error() -> None:
    """The run with the lowest relative approximation error wins, and of two tied runs the first listed."""
    runs: pd.DataFrame = pd.DataFrame(
        data={
            "run": ["bits8_alpha0", "bits9_alpha0", "bits9_alpha1"],
            "relative_approximation_error": [0.68, 0.53, 0.53],
        }
    )

    winner: pd.Series = get_best_model(runs=runs)

    assert winner["run"] == "bits9_alpha0"


def test_graph_search_finds_the_same_codes_as_exact_search() -> None:
    """The HNSW graph gives every pixel the same stage-1 and stage-2 codes as exact search."""
    # 1,000 unit stage-1 codes in 64 dimensions, and 5,000 pixels scattered around them
    rng: np.random.Generator = np.random.default_rng(seed=0)
    stage1_codes: np.ndarray = rng.normal(size=(1000, 64))
    stage1_codes /= np.linalg.norm(x=stage1_codes, axis=1, keepdims=True)
    vectors: np.ndarray = stage1_codes[rng.integers(low=0, high=1000, size=5000)]
    vectors = vectors + rng.normal(scale=0.05, size=vectors.shape)
    vectors /= np.linalg.norm(x=vectors, axis=1, keepdims=True)
    codebook: Codebook = Codebook(
        stage1_codes=stage1_codes,
        stage1_means=0.9 * stage1_codes,
        stage2_codes=rng.normal(scale=0.1, size=(16, 64)),
    )

    by_graph: tuple[np.ndarray, np.ndarray] = find_pixel_codes(
        vectors=vectors,
        codebook=codebook,
        stage1_graph=build_stage1_graph(stage1_codes=stage1_codes),
    )
    exact: tuple[np.ndarray, np.ndarray] = find_pixel_codes(
        vectors=vectors, codebook=codebook
    )

    np.testing.assert_array_equal(actual=by_graph[0], desired=exact[0])
    np.testing.assert_array_equal(actual=by_graph[1], desired=exact[1])


def test_tile_codes_follow_the_pixels_and_mark_pixels_outside() -> None:
    """Each pixel inside the area gets its codes at its own place, and pixels outside get no-data."""
    # A 2 × 2 tile. The pixels point along A00, along A01, nowhere (outside the area) and
    # against A00. The int8 value 127 decodes to about 1
    stored: np.ndarray = np.zeros(shape=(64, 2, 2), dtype=np.int8)
    stored[0, 0, 0] = 127
    stored[1, 0, 1] = 127
    stored[:, 1, 0] = EXPORT_INT8_NODATA
    stored[0, 1, 1] = -127
    # Stage-1 codes along A00, along A01 and against A00, each its own mean
    stage1_codes: np.ndarray = np.zeros(shape=(3, 64), dtype=np.float32)
    stage1_codes[[0, 1, 2], [0, 1, 0]] = [1, 1, -1]
    codebook: Codebook = Codebook(
        stage1_codes=stage1_codes,
        stage1_means=stage1_codes,
        stage2_codes=np.zeros(shape=(2, 64), dtype=np.float32),
    )

    codes: np.ndarray = find_tile_codes(
        stored=stored,
        codebook=codebook,
        stage1_graph=build_stage1_graph(stage1_codes=stage1_codes),
    )

    assert codes.dtype == np.uint16
    np.testing.assert_array_equal(actual=codes[0], desired=[[0, 1], [CODES_NODATA, 2]])
    np.testing.assert_array_equal(actual=codes[1], desired=[[0, 0], [CODES_NODATA, 0]])


def test_pixels_at_the_best_f1_threshold_reach_the_scored_best_f1() -> None:
    """Retrieving the pixels at or above the threshold gives the same best F1 as the class scoring."""
    # 2,000 pixels with random similarities, the 100 most similar of them mostly positive
    rng: np.random.Generator = np.random.default_rng(seed=0)
    similarities: np.ndarray = rng.uniform(low=-1, high=1, size=2000)
    is_positive: np.ndarray = (similarities > 0.9) & (rng.uniform(size=2000) < 0.8)
    is_positive |= rng.uniform(size=2000) < 0.02

    threshold: float = get_best_f1_threshold(
        similarities=similarities, is_positive=is_positive, score_bins=1024
    )

    retrieved: np.ndarray = similarities >= threshold
    true_positives: int = int((retrieved & is_positive).sum())
    f1: float = 2 * true_positives / (retrieved.sum() + is_positive.sum())
    scored: dict[str, float] = get_class_retrieval(
        similarities=similarities, is_positive=is_positive, score_bins=1024
    )
    # Equal up to rounding, since the scoring computes F1 from precision and recall
    assert f1 == pytest.approx(expected=scored["best_f1"], rel=1e-12)


def test_overlap_shares_split_the_pixels_retrieved_by_either_search() -> None:
    """Of the pixels either search retrieves, the shares retrieved by both, by raw search only and by the model only."""
    # Five pixels. Raw search retrieves the first three, the model the second to fifth
    raw_retrieved: np.ndarray = np.array(object=[True, True, True, False, False])
    model_retrieved: np.ndarray = np.array(object=[False, True, True, True, True])

    shares: dict[str, float] = get_overlap_shares(
        raw_retrieved=raw_retrieved, model_retrieved=model_retrieved
    )

    assert shares == {"same_share": 0.4, "raw_only_share": 0.2, "model_only_share": 0.4}


def test_code_tables_count_the_pixels_of_every_code() -> None:
    """Each code's row counts its pixels in the raster, codes without pixels count 0, and pixels outside are not counted."""
    # Three stage-1 codes whose means have the lengths 1, 0.5 and 1, and two stage-2 codes
    stage1_means: np.ndarray = np.zeros(shape=(3, 64), dtype=np.float32)
    stage1_means[[0, 1, 2], [0, 1, 2]] = [1, 0.5, 1]
    codebook: Codebook = Codebook(
        stage1_codes=stage1_means,
        stage1_means=stage1_means,
        stage2_codes=np.zeros(shape=(2, 64), dtype=np.float32),
    )
    # A 2 × 2 raster with one pixel outside the area. No pixel has stage-1 code 2
    codes: np.ndarray = np.array(
        object=[[[0, 1], [CODES_NODATA, 0]], [[1, 1], [CODES_NODATA, 0]]],
        dtype=np.uint16,
    )

    stage1_table, stage2_table = build_code_tables(codebook=codebook, codes=codes)

    assert stage1_table["pixel_count"].tolist() == [2, 1, 0]
    assert stage2_table["pixel_count"].tolist() == [1, 2]
    assert stage1_table["homogeneity"].tolist() == [1, 0.5, 1]
    assert stage1_table["A01"].tolist() == [0, 0.5, 0]


def test_pixel_error_is_one_minus_the_cosine_of_pixel_and_approximation() -> None:
    """A pixel's error is 1 minus the cosine similarity of the pixel and its approximation, whatever the approximation's length."""
    # One stage-1 mean of length 2 and two stage-2 codes, in two dimensions
    codebook: Codebook = Codebook(
        stage1_codes=np.array(object=[[1.0, 0.0]]),
        stage1_means=np.array(object=[[2.0, 0.0]]),
        stage2_codes=np.array(object=[[0.0, 0.0], [0.0, 2.0]]),
    )

    # The approximations are (2, 0), (2, 2) and (2, 0)
    errors: np.ndarray = get_pixel_errors(
        vectors=np.array(object=[[1.0, 0.0], [1.0, 0.0], [0.0, 1.0]]),
        stage1_ids=np.array(object=[0, 0, 0]),
        stage2_ids=np.array(object=[0, 1, 0]),
        codebook=codebook,
    )

    # Same direction, 45 degrees apart and at a right angle
    np.testing.assert_allclose(actual=errors, desired=[0, 1 - np.sqrt(0.5), 1])

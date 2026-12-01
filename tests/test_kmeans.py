"""Tests for k-means and the nearest-code search."""

import numpy as np

from earth_similarity_explorer.pipeline.kmeans import find_nearest_codes, train_codes


# TESTS
def test_spherical_kmeans_finds_the_clusters_with_a_fixed_seed(
    three_clusters: np.ndarray,
) -> None:
    """Spherical k-means puts one unit code on each cluster, the same for the same seed."""
    vectors: np.ndarray = three_clusters

    codes, _ = train_codes(
        vectors=vectors,
        code_count=3,
        tolerance=0.001,
        max_iterations=10,
        seed=0,
        metric="cosine",
    )
    again, _ = train_codes(
        vectors=vectors,
        code_count=3,
        tolerance=0.001,
        max_iterations=10,
        seed=0,
        metric="cosine",
    )

    # Each axis has one code within 0.01 of it, in any order
    closest: np.ndarray = (codes @ np.eye(N=3)).max(axis=0)
    np.testing.assert_allclose(actual=closest, desired=1, atol=0.01)
    np.testing.assert_allclose(
        actual=np.linalg.norm(x=codes, axis=1), desired=1, rtol=1e-6
    )
    np.testing.assert_array_equal(actual=codes, desired=again)


def test_kmeans_stops_at_the_first_iteration_below_the_tolerance() -> None:
    """k-means stops at the first iteration that lowers the error by less than the tolerance, or at the most iterations."""
    # 1,000 random directions in 3D space, which 20 codes fit only over many iterations
    rng: np.random.Generator = np.random.default_rng(seed=0)
    vectors: np.ndarray = rng.normal(size=(1000, 3))
    vectors /= np.linalg.norm(x=vectors, axis=1, keepdims=True)

    _, errors = train_codes(
        vectors=vectors,
        code_count=20,
        tolerance=0.01,
        max_iterations=100,
        seed=0,
        metric="cosine",
    )
    _, capped_errors = train_codes(
        vectors=vectors,
        code_count=20,
        tolerance=0.01,
        max_iterations=3,
        seed=0,
        metric="cosine",
    )

    # Share of its error that each iteration removed
    improvements: np.ndarray = 1 - errors[1:] / errors[:-1]
    assert (improvements[:-1] >= 0.01).all()
    assert improvements[-1] < 0.01
    assert len(capped_errors) == 3


def test_nearest_code_has_the_highest_inner_product() -> None:
    """Each vector gets the code with the highest inner product and that product."""
    codes: np.ndarray = np.array(object=[[1, 0], [0, 1], [-1, 0]], dtype=np.float32)
    # The second vector lies closer to code 2 than to code 1
    vectors: np.ndarray = np.array(object=[[0.6, 0.8], [-0.8, 0.6]], dtype=np.float32)

    ids, similarities = find_nearest_codes(
        vectors=vectors, codes=codes, metric="cosine"
    )

    np.testing.assert_array_equal(actual=ids, desired=[1, 2])
    np.testing.assert_allclose(actual=similarities, desired=[0.8, 0.8], rtol=1e-6)


def test_euclidean_metric_finds_the_closest_code_by_distance() -> None:
    """A small residual gets the small stage-2 code next to it, not the long one pointing the same way."""
    codes: np.ndarray = np.array(object=[[0.1, 0], [1, 0]], dtype=np.float32)
    residuals: np.ndarray = np.array(object=[[0.12, 0]], dtype=np.float32)

    ids, _ = find_nearest_codes(vectors=residuals, codes=codes, metric="euclidean")

    # By cosine similarity (inner product 0.012 against 0.12) the long code would win
    np.testing.assert_array_equal(actual=ids, desired=[0])

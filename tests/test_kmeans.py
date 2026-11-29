"""Tests for the k-means codebooks and the nearest-code search."""

import numpy as np

from earth_similarity_explorer.kmeans import find_nearest_codes, train_codes


# HELPER FUNCTIONS
def three_clusters() -> np.ndarray:
    """Return 300 unit vectors in three tight clusters around the axes of 3D space."""
    rng: np.random.Generator = np.random.default_rng(seed=0)
    centres: np.ndarray = np.repeat(a=np.eye(N=3), repeats=100, axis=0)
    vectors: np.ndarray = centres + rng.normal(scale=0.01, size=centres.shape)
    return vectors / np.linalg.norm(x=vectors, axis=1, keepdims=True)


# TESTS
def test_spherical_kmeans_finds_the_clusters_with_a_fixed_seed() -> None:
    """Spherical k-means puts one unit code on each cluster, the same for the same seed."""
    vectors: np.ndarray = three_clusters()

    codes: np.ndarray = train_codes(
        vectors=vectors, codes=3, iterations=10, seed=0, spherical=True
    )
    again: np.ndarray = train_codes(
        vectors=vectors, codes=3, iterations=10, seed=0, spherical=True
    )

    # Each axis has one code within 0.01 of it, in any order
    closest: np.ndarray = (codes @ np.eye(N=3)).max(axis=0)
    np.testing.assert_allclose(actual=closest, desired=1, atol=0.01)
    np.testing.assert_allclose(
        actual=np.linalg.norm(x=codes, axis=1), desired=1, rtol=1e-6
    )
    np.testing.assert_array_equal(actual=codes, desired=again)


def test_nearest_code_has_the_highest_inner_product() -> None:
    """Each vector gets the code with the highest inner product and that product."""
    codes: np.ndarray = np.array(object=[[1, 0], [0, 1], [-1, 0]], dtype=np.float32)
    # The second vector lies closer to code 2 than to code 1
    vectors: np.ndarray = np.array(object=[[0.6, 0.8], [-0.8, 0.6]], dtype=np.float32)

    similarities, ids = find_nearest_codes(vectors=vectors, codes=codes)

    np.testing.assert_array_equal(actual=ids, desired=[1, 2])
    np.testing.assert_allclose(actual=similarities, desired=[0.8, 0.8], rtol=1e-6)

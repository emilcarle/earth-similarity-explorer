"""Tests for k-means, the nearest-code search and the two-stage codebook."""

import numpy as np

from earth_similarity_explorer.codebook import (
    Codebook,
    approximate_pixels,
    find_nearest_codes,
    find_pixel_codes,
    get_code_means,
    train_codebook,
    train_codes,
)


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


def test_codebook_records_the_mean_error_of_every_iteration() -> None:
    """Training records each stage's error at every iteration as a mean per sample pixel."""
    sample: np.ndarray = three_clusters().astype(dtype=np.float32)

    _, errors = train_codebook(
        sample=sample,
        stage1_code_count=3,
        stage2_code_count=2,
        tolerance=0.001,
        max_iterations=10,
        seed=0,
    )

    assert set(errors["stage"]) == {1, 2}
    stage1: np.ndarray = errors.query("stage == 1")["error"].to_numpy()
    stage2: np.ndarray = errors.query("stage == 2")["error"].to_numpy()
    # A mean, not a sum over the 300 pixels, so a close fit ends near 0 in both stages
    # (1 minus the cosine in stage 1, the squared distance in stage 2)
    np.testing.assert_allclose(actual=stage1[-1], desired=0, atol=0.001)
    np.testing.assert_allclose(actual=stage2[-1], desired=0, atol=0.001)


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


def test_code_without_vectors_keeps_its_own_vector() -> None:
    """Each code's mean averages its vectors, and a code no vector chose keeps itself."""
    vectors: np.ndarray = np.array(object=[[1, 0], [3, 0]], dtype=np.float32)
    codes: np.ndarray = np.array(object=[[9, 9], [5, 5]], dtype=np.float32)

    means: np.ndarray = get_code_means(
        vectors=vectors, code_ids=np.array(object=[0, 0]), codes=codes
    )

    np.testing.assert_allclose(actual=means, desired=[[2, 0], [5, 5]])


def test_residuals_average_to_zero_for_every_stage1_code() -> None:
    """The stage-1 means are the plain means of their training pixels, so what they leave unexplained averages to zero."""
    # 300 unit vectors in three tight clusters around the axes of 3D space
    rng: np.random.Generator = np.random.default_rng(seed=0)
    centres: np.ndarray = np.repeat(a=np.eye(N=3), repeats=100, axis=0)
    sample: np.ndarray = (centres + rng.normal(scale=0.1, size=centres.shape)).astype(
        dtype=np.float32
    )
    sample /= np.linalg.norm(x=sample, axis=1, keepdims=True)

    codebook, _ = train_codebook(
        sample=sample,
        stage1_code_count=3,
        stage2_code_count=2,
        tolerance=0.001,
        max_iterations=10,
        seed=0,
    )

    stage1_ids, _ = find_pixel_codes(vectors=sample, codebook=codebook)
    residuals: np.ndarray = sample - codebook.stage1_means[stage1_ids]
    for code in range(3):
        np.testing.assert_allclose(
            actual=residuals[stage1_ids == code].mean(axis=0), desired=0, atol=1e-6
        )
    # Means of spread-out unit vectors are shorter than 1, since they aren't renormalized
    assert (np.linalg.norm(x=codebook.stage1_means, axis=1) < 1).all()


def test_pixel_codes_are_the_pair_whose_approximation_is_most_similar() -> None:
    """A pixel gets the pair of codes whose scaled approximation is most similar to it, which needn't start with its most similar stage-1 code."""
    codebook: Codebook = Codebook(
        stage1_codes=np.array(object=[[1, 0], [0, 1]], dtype=np.float32),
        stage1_means=np.array(object=[[1, 0], [0, 1]], dtype=np.float32),
        stage2_codes=np.array(object=[[0, 0], [-0.4, 0.8]], dtype=np.float32),
    )
    # The pixel is most similar to stage-1 code 1 (0.8 against 0.6), whose residual
    # [0.6, -0.2] is nearest to stage-2 code 0, which approximates the pixel by [0, 1].
    # Code 0 leaves [-0.4, 0.8], exactly stage-2 code 1, and approximates it exactly
    vectors: np.ndarray = np.array(object=[[0.6, 0.8]], dtype=np.float32)

    greedy: tuple[np.ndarray, np.ndarray] = find_pixel_codes(
        vectors=vectors, codebook=codebook, candidate_count=1
    )
    joint: tuple[np.ndarray, np.ndarray] = find_pixel_codes(
        vectors=vectors, codebook=codebook, candidate_count=2
    )

    assert [ids.tolist() for ids in greedy] == [[1], [0]]
    assert [ids.tolist() for ids in joint] == [[0], [1]]


def test_approximation_is_mean_plus_stage2_code_at_unit_length() -> None:
    """A pixel is approximated by its stage-1 mean plus its stage-2 code, scaled to length 1."""
    codebook: Codebook = Codebook(
        stage1_codes=np.array(object=[[1, 0]], dtype=np.float32),
        stage1_means=np.array(object=[[0.3, 0]], dtype=np.float32),
        stage2_codes=np.array(object=[[0, 0.4], [0, 0]], dtype=np.float32),
    )
    # The first pixel leaves [0.2, 0.5] after the mean, nearest to [0, 0.4]. The second
    # leaves [0.7, 0], nearest to [0, 0]
    vectors: np.ndarray = np.array(object=[[0.5, 0.5], [1, 0]], dtype=np.float32)

    approximations: np.ndarray = approximate_pixels(vectors=vectors, codebook=codebook)

    # [0.3, 0.4] has length 0.5 and becomes [0.6, 0.8]. [0.3, 0] becomes [1, 0]
    np.testing.assert_allclose(
        actual=approximations, desired=[[0.6, 0.8], [1, 0]], rtol=1e-6
    )

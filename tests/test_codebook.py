"""Tests of the two-stage codebook (pipeline.codebook)."""

import numpy as np

from earth_similarity_explorer.pipeline.codebook import (
    Codebook,
    approximate_pixels,
    find_pixel_codes,
    get_code_means,
    get_pixel_errors,
    train_codebook,
)


# TESTS
def test_codebook_records_the_mean_error_of_every_iteration(
    three_clusters: np.ndarray,
) -> None:
    """Training records each stage's mean error per sample pixel at every iteration."""
    sample: np.ndarray = three_clusters.astype(dtype=np.float32)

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


def test_code_without_vectors_keeps_its_own_vector() -> None:
    """A code's mean averages its vectors, and a code without vectors keeps itself."""
    vectors: np.ndarray = np.array(object=[[1, 0], [3, 0]], dtype=np.float32)
    codes: np.ndarray = np.array(object=[[9, 9], [5, 5]], dtype=np.float32)

    means: np.ndarray = get_code_means(
        vectors=vectors, code_ids=np.array(object=[0, 0]), codes=codes
    )

    np.testing.assert_allclose(actual=means, desired=[[2, 0], [5, 5]])


def test_residuals_average_to_zero_for_every_stage1_code() -> None:
    """The stage-1 means are the plain means of their pixels, so residuals average 0."""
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
    # Means of spread-out unit vectors are shorter than 1, since they aren't
    # renormalized
    assert (np.linalg.norm(x=codebook.stage1_means, axis=1) < 1).all()


def test_pixel_codes_are_the_pair_whose_approximation_is_most_similar() -> None:
    """The most similar pair wins even without the pixel's most similar stage-1 code."""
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
    """An approximation is a stage-1 mean plus a stage-2 code scaled to unit length."""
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


def test_pixel_error_is_one_minus_the_cosine_of_pixel_and_approximation() -> None:
    """Any approximation length gives an error of 1 minus the cosine to the pixel."""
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

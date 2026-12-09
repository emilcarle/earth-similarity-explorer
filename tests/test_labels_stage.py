"""Tests of the labels stage (pipeline.stages.labels)."""

import numpy as np

from earth_similarity_explorer.pipeline.stages.labels import get_class_sums
from earth_similarity_explorer.settings import NO_CLASS


# TESTS
def test_class_sums_add_up_each_class_and_skip_pixels_without_one() -> None:
    """A class's sum adds its pixels' approximations and skips unclassified pixels."""
    # Four pixels along the first four bands, of classes 1, none, 1 and 0
    approximations: np.ndarray = np.eye(N=4, M=64, dtype=np.float32)

    class_sums: np.ndarray = get_class_sums(
        approximations=approximations,
        class_indices=np.array(object=[1, NO_CLASS, 1, 0], dtype=np.int16),
        class_count=3,
    )

    np.testing.assert_array_equal(
        actual=class_sums[:, :4], desired=[[0, 0, 0, 1], [1, 0, 1, 0], [0, 0, 0, 0]]
    )

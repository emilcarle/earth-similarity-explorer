"""Tests for the similarity search."""

import numpy as np
import pytest

from earth_similarity_explorer.api.search import (
    encode_scores,
    score_similarity,
)
from earth_similarity_explorer.settings import EMBEDDING_BANDS


# TESTS
@pytest.mark.parametrize(
    argnames=("query_id", "expected"),
    argvalues=[
        # Segment 0 against itself, a right angle, the opposite and 45°
        (0, [1.0, 0.0, -1.0, 0.7071]),
        # Another query whose scores stay in segment_id order
        (1, [0.0, 1.0, 0.0, 0.7071]),
    ],
)
def test_scores_are_cosines_in_segment_id_order(
    query_id: int, expected: list[float]
) -> None:
    """Each score is the cosine between a segment and the query, at the segment's position."""
    # Four segments using only A00 and A01 that point east, north, west and north-east
    vectors: np.ndarray = np.zeros(shape=(4, len(EMBEDDING_BANDS)), dtype=np.float32)
    vectors[:, :2] = [[1, 0], [0, 1], [-1, 0], [np.sqrt(0.5), np.sqrt(0.5)]]

    scores: np.ndarray = score_similarity(vectors=vectors, query_id=query_id)

    assert scores.tolist() == pytest.approx(expected=expected, abs=1e-4)


def test_encode_scores_maps_minus_one_to_one_onto_bytes() -> None:
    """Scores from −1 to 1 become bytes from 0 to 255."""
    # The ends, the middle and an example (0.93)
    scores: np.ndarray = np.array(object=[-1.0, 0.0, 0.93, 1.0])

    assert list(encode_scores(scores=scores)) == [0, 128, 246, 255]

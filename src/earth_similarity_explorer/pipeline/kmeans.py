"""k-means and the search for each vector's nearest code, on FAISS."""

from typing import Any, Literal

import faiss
import numpy as np


# K-MEANS AND NEAREST-CODE SEARCH
def train_codes(
    vectors: np.ndarray,
    code_count: int,
    tolerance: float,
    max_iterations: int,
    seed: int,
    metric: Literal["cosine", "euclidean"],
) -> tuple[np.ndarray, np.ndarray]:
    """Return the codes (code_count × dimensions, float32) of a seeded k-means on the vectors, and its error at every iteration.

    With the cosine metric, every code is scaled to unit length after each iteration
    (spherical k-means), so that codes and vectors can be compared by direction.
    The error is the mean distance of the vectors to their nearest code at the start of
    each iteration, as 1 minus the cosine similarity (cosine) or as the squared distance
    (euclidean). Training stops once an iteration lowers the error by less than the
    tolerance (a share of the error before it), or after max_iterations.
    """
    training_vectors: np.ndarray = np.ascontiguousarray(a=vectors, dtype=np.float32)
    # Set up k-means to run one iteration per training call
    kmeans: Any = faiss.Kmeans(
        d=vectors.shape[1],
        k=code_count,
        niter=1,
        seed=seed,
        spherical=metric == "cosine",
        # Train on every vector (FAISS would otherwise subsample to 256 per code)
        max_points_per_centroid=len(vectors),
        # Silence the warning about few points per code, which only the fixture triggers
        min_points_per_centroid=1,
    )
    errors: list[float] = []
    for _ in range(max_iterations):
        # Train one iteration from the current codes (none at first, so FAISS draws
        # random vectors as the first codes)
        kmeans.train(x=training_vectors, init_centroids=kmeans.centroids)
        # Mean nearness of the vectors to the codes before this update (FAISS sums it)
        nearness: float = float(kmeans.obj[0]) / len(vectors)
        errors.append(1 - nearness if metric == "cosine" else nearness)
        # Stop once the error fell by less than the tolerance since the last iteration
        if len(errors) > 1 and errors[-1] > errors[-2] * (1 - tolerance):
            break
    return kmeans.centroids, np.array(object=errors)


def find_nearest_codes(
    vectors: np.ndarray, codes: np.ndarray, metric: Literal["cosine", "euclidean"]
) -> tuple[np.ndarray, np.ndarray]:
    """Return each vector's nearest code and how near it is, by exact search.

    With the cosine metric, nearness is the cosine similarity (the inner product of unit
    vectors). With the euclidean metric, it is the squared distance.
    """
    # Compare every vector with every code
    index: Any = (
        faiss.IndexFlatIP(codes.shape[1])
        if metric == "cosine"
        else faiss.IndexFlatL2(codes.shape[1])
    )
    index.add(x=np.ascontiguousarray(a=codes, dtype=np.float32))
    # Keep the single nearest code (k = 1) per vector
    nearness, code_ids = index.search(
        x=np.ascontiguousarray(a=vectors, dtype=np.float32), k=1
    )
    return code_ids[:, 0], nearness[:, 0]

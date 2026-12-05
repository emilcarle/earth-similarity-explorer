"""Training of codes by k-means and the search for each vector's nearest code.

Both run on FAISS. train_codes trains the codes. find_nearest_codes finds each vector's
nearest code by comparing the vector with every code.

Terms:
    code: A vector that represents all vectors nearest to the code. k-means finds the
        codes.
    spherical k-means: k-means that scales its codes to unit length after each
        iteration. Codes and vectors are then compared by direction.
    k-means error: Mean distance of the vectors to their nearest code. The cosine metric
        measures the distance as 1 minus the cosine similarity and the euclidean metric
        as the squared distance.
"""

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
    """Train codes on the vectors by seeded k-means.

    The first codes are random vectors. With the cosine metric the training is spherical
    k-means. The error is measured at the start of each iteration. The training stops
    once an iteration lowers the error by less than the tolerance or after
    max_iterations.

    Args:
        vectors: Vectors to train on (float array, vectors × dimensions).
        code_count: Number of codes to train.
        tolerance: Smallest share of the error that one iteration must remove for the
            training to go on (0 to 1).
        max_iterations: Most iterations.
        seed: Seed of the random first codes.
        metric: "cosine" for spherical k-means on unit vectors or "euclidean".

    Returns:
        codes: The trained codes (float32 array, code_count × dimensions).
        errors: k-means error at the start of each iteration that ran (float64 array,
            iterations).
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
    """Find the nearest code of each vector by exact search.

    Args:
        vectors: Vectors to find the codes of (float array, vectors × dimensions).
        codes: Codes to search (float array, codes × dimensions).
        metric: "cosine" to compare unit vectors by their inner product or "euclidean"
            to compare by squared distance.

    Returns:
        code_ids: Nearest code of each vector (int64 array, vectors).
        nearness: Cosine similarity or squared distance of each vector to its nearest
            code (float32 array, vectors).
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

"""Creation of k-means codebooks and nearest-code search with FAISS."""

from typing import Any

import faiss
import numpy as np


def train_codes(
    vectors: np.ndarray, codes: int, iterations: int, seed: int, spherical: bool
) -> np.ndarray:
    """Return the codes (codes × dimensions, float32) of a seeded k-means on the vectors.

    If spherical, it rescales each code to unit length after every iteration, so that they
    can be compared by cosine similarity.
    """
    kmeans: Any = faiss.Kmeans(
        d=vectors.shape[1],
        k=codes,
        niter=iterations,
        seed=seed,
        spherical=spherical,
        # Train on every vector (FAISS would otherwise subsample to 256 per code)
        max_points_per_centroid=len(vectors),
        # Silence the warning about few points per code, which only the fixture triggers
        min_points_per_centroid=1,
    )
    kmeans.train(x=np.ascontiguousarray(a=vectors, dtype=np.float32))
    return kmeans.centroids


def find_nearest_codes(
    vectors: np.ndarray, codes: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Find each vector's nearest code by exact search (cosine similarity). Also returns the similarity scores.

    Returns two arrays of one value per vector, its inner product with the nearest code
    (float32) and that code's row in codes (int64).
    """
    # Exact search by inner product over all codes (brute force)
    index: Any = faiss.IndexFlatIP(codes.shape[1])
    index.add(x=np.ascontiguousarray(a=codes, dtype=np.float32))
    # Keep the single best code (k = 1) per vector
    similarities, ids = index.search(
        x=np.ascontiguousarray(a=vectors, dtype=np.float32), k=1
    )
    return similarities[:, 0], ids[:, 0]

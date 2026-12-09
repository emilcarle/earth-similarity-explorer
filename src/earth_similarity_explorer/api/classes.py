"""Probabilities of an area's classes for a pixel.

Each class's signature scores the pixel's approximation. The class's probability curve
then turns the score into the probability that the pixel belongs to the class.

Terms:
    class probability: Probability that a pixel belongs to a class, given the pixel's
        score under the class's signature. It is read from the class's probability curve
        in a straight line between the curve's points. Beyond the curve's lowest or
        highest score it stays at the probability there.

Terms of the release are defined in shared and those of the classes in
pipeline.stages.labels.
"""

import numpy as np

from earth_similarity_explorer.shared import ReleaseClass


def get_class_probabilities(
    class_signatures: np.ndarray, classes: list[ReleaseClass], approximation: np.ndarray
) -> np.ndarray:
    """Return the class probability of every class for a pixel.

    Args:
        class_signatures: Signature of each class (float64 array, classes × 64).
        classes: The release's classes (list of ReleaseClass).
        approximation: The pixel's approximation (float64 array, 64).

    Returns:
        Class probability of each class (float64 array, classes).
    """
    # Score the pixel under every class's signature (classes)
    scores: np.ndarray = class_signatures @ approximation
    # Read each class's probability from its curve at the pixel's score
    return np.array(
        object=[
            np.interp(
                x=score,
                xp=release_class.curve_scores,
                fp=release_class.curve_probabilities,
            )
            for score, release_class in zip(scores, classes, strict=True)
        ]
    )

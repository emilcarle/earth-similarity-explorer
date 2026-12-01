"""Tests for the sampling stage's draws of the held-out pixels and the sample pools."""

import numpy as np

from earth_similarity_explorer.pipeline.stages.sampling import draw_held_out, draw_pools


# TESTS
def test_evaluation_pixels_and_pilot_never_overlap() -> None:
    """The evaluation pixels and the pilot have their sizes and share no pixel."""
    evaluation, pilot = draw_held_out(
        total=100,
        evaluation_pixels=40,
        pilot_pixels=50,
        rng=np.random.default_rng(seed=0),
    )

    assert len(evaluation) == 40
    assert len(pilot) == 50
    assert len(np.intersect1d(ar1=evaluation, ar2=pilot)) == 0


def test_pools_exclude_held_out_pixels() -> None:
    """A pool never holds a held-out pixel, even when it takes almost all other pixels."""
    rarity: np.ndarray = np.random.default_rng(seed=0).random(
        size=1000, dtype=np.float32
    )
    held_out_ids: np.ndarray = np.arange(0, stop=1000, step=10)

    pools: dict[float, np.ndarray] = draw_pools(
        rarity=rarity,
        held_out_ids=held_out_ids,
        alphas=[0, 1],
        pool_size=890,
        rng=np.random.default_rng(seed=1),
    )

    for alpha in [0, 1]:
        assert len(np.unique(pools[alpha])) == 890
        assert len(np.intersect1d(ar1=pools[alpha], ar2=held_out_ids)) == 0

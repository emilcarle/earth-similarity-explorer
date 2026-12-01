"""Rarity scan of every pixel and creation of the sample pools that the codebooks are trained on.

The scan holds out the evaluation pixels, trains coarse scan codes on a pilot of other
random pixels and measures every pixel's rarity. The sample pools are then drawn with
weights that grow with rarity.

Run from the project root with uv run python -m earth_similarity_explorer.pipeline.stages.sampling <area id>
"""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import (
    add_stored_values,
    decode_tile,
    decode_vectors,
    extract_pixels,
    get_pixel_offsets,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.kmeans import find_nearest_codes, train_codes
from earth_similarity_explorer.pipeline.params import Params, load_params
from earth_similarity_explorer.settings import (
    EVALUATION_PIXELS_FILE,
    MIN_RARITY,
    POOL_FILE_PREFIX,
    SAMPLES_DIR,
    SAMPLING_SEED,
)


# DRAWING PIXELS
def draw_held_out(
    total: int, evaluation_pixels: int, pilot_pixels: int, rng: np.random.Generator
) -> tuple[np.ndarray, np.ndarray]:
    """Return the sorted pixel IDs of the evaluation pixels and of the pilot."""
    # Draw both sets in one draw without replacement, so no pixel is in both
    drawn: np.ndarray = rng.choice(
        a=total, size=evaluation_pixels + pilot_pixels, replace=False
    )
    return np.sort(a=drawn[:evaluation_pixels]), np.sort(a=drawn[evaluation_pixels:])


def draw_pools(
    rarity: np.ndarray,
    held_out_ids: np.ndarray,
    alphas: list[float],
    pool_size: int,
    rng: np.random.Generator,
) -> dict[float, np.ndarray]:
    """Return for each alpha the IDs of pool_size pixels drawn by the weight rarity^alpha.

    Pixels are drawn one after another without replacement, so the first n pixels of a
    pool are a sample of n. The held-out pixels never enter a pool.
    """
    pools: dict[float, np.ndarray] = {}
    for alpha in alphas:
        # Calculate the sample weight rarity^alpha of every pixel (float64, so the weights sum precisely)
        # Dividing rarity by its median would scale all weights alike and change no draw
        weights: np.ndarray = np.maximum(rarity, MIN_RARITY).astype(np.float64) ** alpha
        # Exclude the held-out pixels by a weight of 0
        weights[held_out_ids] = 0
        # Draw pool_size pixels one after another by weight, without replacement
        pools[alpha] = rng.choice(
            a=len(rarity), size=pool_size, replace=False, p=weights / weights.sum()
        )
    return pools


# RARITY SCAN
def scan_rarity(tile_dirs: list[Path], scan_codes: np.ndarray) -> np.ndarray:
    """Return the rarity of every pixel, 1 minus its cosine similarity to the nearest scan code.

    The tiles are scanned in order, so the rarity is in the order of the global pixel IDs.
    """
    tile_rarities: list[np.ndarray] = []
    for tile, tile_dir in enumerate(tile_dirs):
        tile_vectors: np.ndarray = decode_tile(stored=read_tile(tile_dir=tile_dir)[0])
        _, similarities = find_nearest_codes(
            vectors=tile_vectors, codes=scan_codes, metric="cosine"
        )
        tile_rarities.append(1 - similarities)
        print(f"Scanned tile {tile + 1} of {len(tile_dirs)}", flush=True)
    return np.concatenate(tile_rarities)


def write_pixel_tables(
    tables: dict[Path, np.ndarray],
    rarity: np.ndarray,
    tile_dirs: list[Path],
    offsets: np.ndarray,
) -> None:
    """Write one Parquet table per path with its pixels' ID, rarity and stored int8 values."""
    tables_with_values: list[pd.DataFrame] = add_stored_values(
        tables=[
            pd.DataFrame(data={"pixel_id": pixel_ids, "rarity": rarity[pixel_ids]})
            for pixel_ids in tables.values()
        ],
        tile_dirs=tile_dirs,
        offsets=offsets,
    )
    for path, table in zip(tables, tables_with_values, strict=True):
        table.to_parquet(path=path, index=False)


# SAMPLING STAGE
def main() -> None:
    """Hold out evaluation pixels, scan every pixel's rarity and draw the sample pools."""
    # Read the area config from the command line, and the area's parameters
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Scan the rarity of every pixel of one area and draw the sample pools."
        )
    )
    area_id: str = config.id
    params: Params = load_params(overrides=config.overrides)
    rng: np.random.Generator = np.random.default_rng(seed=SAMPLING_SEED)

    # Number the pixels inside the area across all tiles
    tile_dirs: list[Path] = list_tile_dirs(area_id=area_id)
    offsets: np.ndarray = get_pixel_offsets(tile_dirs=tile_dirs)
    print(f"{len(tile_dirs)} tiles, {offsets[-1]:,} pixels", flush=True)

    # Hold out the evaluation pixels and draw the pilot from the other pixels
    evaluation_pixels, pilot_pixels = draw_held_out(
        total=int(offsets[-1]),
        evaluation_pixels=params.scan.evaluation_pixels,
        pilot_pixels=params.scan.pilot_pixels,
        rng=rng,
    )

    # Train the scan codes on the pilot (spherical, since pixels are unit vectors)
    pilot_vectors: np.ndarray = decode_vectors(
        stored=extract_pixels(
            pixel_ids=pilot_pixels, tile_dirs=tile_dirs, offsets=offsets
        )
    )
    scan_codes, _ = train_codes(
        vectors=pilot_vectors,
        code_count=params.scan.codes,
        tolerance=params.scan.tolerance,
        max_iterations=params.scan.max_iterations,
        seed=SAMPLING_SEED,
        metric="cosine",
    )
    rarity: np.ndarray = scan_rarity(tile_dirs=tile_dirs, scan_codes=scan_codes)

    # Draw the pools at the sample size of the largest split (K1 = 2^b - 1 codes)
    pools: dict[float, np.ndarray] = draw_pools(
        rarity=rarity,
        held_out_ids=evaluation_pixels,
        alphas=params.sample.alphas,
        pool_size=params.sample.points_per_code
        * (2 ** max(params.sweep.stage1_bits) - 1),
        rng=rng,
    )

    # Write the evaluation pixels and the pools
    out_dir: Path = SAMPLES_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)
    write_pixel_tables(
        tables={
            out_dir / EVALUATION_PIXELS_FILE: evaluation_pixels,
            **{
                out_dir / f"{POOL_FILE_PREFIX}{alpha:g}.parquet": pixel_ids
                for alpha, pixel_ids in pools.items()
            },
        },
        rarity=rarity,
        tile_dirs=tile_dirs,
        offsets=offsets,
    )
    print(
        f"Wrote the evaluation pixels and {len(pools)} pools to {out_dir}", flush=True
    )


if __name__ == "__main__":
    main()

"""The sampling stage that scans every pixel's rarity and draws the sample pools.

The stage holds out the evaluation pixels and draws a pilot of other random pixels. It
trains the scan codebook on the pilot and measures the rarity of every pixel of the
area. It then draws one sample pool per alpha.

Terms:
    evaluation pixels: Random pixels that are held out of all training and that the
        codebooks are scored on.
    pilot: Random pixels outside the evaluation pixels that the scan codebook is trained
        on.
    scan codebook: A one-stage codebook that spherical k-means trains on the pilot.
    rarity: 1 minus a pixel's cosine similarity to its nearest scan code. Common pixels
        have a rarity near 0.
    sample pool: Pixels drawn one after another without replacement and weighted by
        rarity^alpha. The first n pixels of a pool form a sample of n pixels.
    alpha: Exponent of the draw weight rarity^alpha. An alpha of 0 draws a uniform
        sample, and a larger alpha draws more rare pixels.

Terms of the embeddings are defined in pipeline.embeddings.

Run from the project root with
    uv run python -m earth_similarity_explorer.pipeline.stages.sampling <area id>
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
    """Draw the evaluation pixels and the pilot at random without overlap.

    Args:
        total: Number of pixels inside the area.
        evaluation_pixels: Number of evaluation pixels to draw.
        pilot_pixels: Number of pilot pixels to draw.
        rng: Random number generator that draws the pixels.

    Returns:
        evaluation_pixels: Sorted pixel IDs of the evaluation pixels (int64 array).
        pilot_pixels: Sorted pixel IDs of the pilot (int64 array).
    """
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
    """Draw one sample pool per alpha.

    Each pixel's weight is its rarity (at least MIN_RARITY) to the power of alpha. The
    held-out pixels get the weight 0 and never enter a pool.

    Args:
        rarity: Rarity of every pixel of the area (float32 array, pixels).
        held_out_ids: Pixel IDs that never enter a pool (int64 array).
        alphas: Exponent of the weight for each pool.
        pool_size: Number of pixels in each pool.
        rng: Random number generator that draws the pixels.

    Returns:
        Pixel IDs of each pool in the order they were drawn (dict from alpha to int64
        array).
    """
    pools: dict[float, np.ndarray] = {}
    for alpha in alphas:
        # Calculate the sample weight rarity^alpha of every pixel (float64, so the
        # weights sum precisely)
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
    """Measure the rarity of every pixel of the area.

    Args:
        tile_dirs: Folders of the area's export tiles from list_tile_dirs (list of
            Paths).
        scan_codes: Codes of the scan codebook (float32 array, codes × 64).

    Returns:
        Rarity of every pixel of the area (float32 array, pixels).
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
    """Write one Parquet table per path with its pixels' IDs, rarity and stored values.

    Args:
        tables: Pixel IDs to write to each path (dict from path to int64 array). Each
            file gets one row per pixel in the order of the IDs and the columns pixel_id
            (int64), rarity (float32) and A00 to A63 (int8).
        rarity: Rarity of every pixel of the area (float32 array, pixels).
        tile_dirs: Folders of the area's export tiles from list_tile_dirs (list of
            Paths).
        offsets: Pixel offsets of the tiles from get_pixel_offsets (int64 array, tiles +
            1).
    """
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
    """Hold out the evaluation pixels, scan every pixel's rarity and draw the pools.

    The stage reads the export tiles of the area named on the command line. It writes
    the evaluation pixels and every sample pool as Parquet tables to the area's samples
    folder. Each pool holds points_per_code pixels for every code of the sweep's largest
    stage-1 codebook.
    """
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

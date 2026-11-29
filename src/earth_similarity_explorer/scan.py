"""Rarity scan of every pixel and creation of the sample pools that the codebooks are trained on.

The scan holds out the evaluation pixels, trains coarse scan codes on a pilot of other
random pixels and measures every pixel's rarity. The sample pools drawn based on the rarity of the pixels.

Run from the project root with uv run python -m earth_similarity_explorer.scan <area id>
"""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from earth_similarity_explorer.config import AreaConfig, load_area_config
from earth_similarity_explorer.kmeans import find_nearest_codes, train_codes
from earth_similarity_explorer.params import Params, load_params
from earth_similarity_explorer.pixel_extraction import (
    draw_held_out,
    draw_pools,
    extract_pixels,
    get_pixel_offsets,
    list_tile_dirs,
    read_tile,
    tile_to_vectors,
)
from earth_similarity_explorer.settings import (
    AREAS_DIR,
    EMBEDDING_BANDS,
    EVALUATION_PIXELS_FILE,
    POOL_FILE_PREFIX,
    SCAN_DIR,
    SCAN_SEED,
)


def scan_rarity(tile_dirs: list[Path], scan_codes: np.ndarray) -> np.ndarray:
    """Return the rarity of every pixel, 1 minus its cosine similarity to the nearest scan code.

    The tiles are scanned in order, so the rarity is in the order of the global pixel IDs.
    """
    tile_ds: list[np.ndarray] = []
    for tile, tile_dir in enumerate(tile_dirs):
        tile_vectors, _ = tile_to_vectors(stored=read_tile(tile_dir=tile_dir)[0])
        similarities, _ = find_nearest_codes(vectors=tile_vectors, codes=scan_codes)
        tile_ds.append(1 - similarities)
        print(f"Scanned tile {tile + 1} of {len(tile_dirs)}", flush=True)
    return np.concatenate(tile_ds)


def write_pixel_tables(
    tables: dict[Path, np.ndarray],
    rarity: np.ndarray,
    tile_dirs: list[Path],
    offsets: np.ndarray,
) -> None:
    """Write one Parquet table per path with its pixels' ID, rarity and vector.

    The pixels of all tables are extracted in one pass over the tiles.
    """
    vectors: np.ndarray = extract_pixels(
        pixel_ids=np.concatenate(list(tables.values())),
        tile_dirs=tile_dirs,
        offsets=offsets,
    )
    start: int = 0
    for path, pixel_ids in tables.items():
        rows: slice = slice(start, start + len(pixel_ids))
        table: pd.DataFrame = pd.DataFrame(
            data={
                "pixel_id": pixel_ids,
                "rarity": rarity[pixel_ids],
                **{band: vectors[rows, i] for i, band in enumerate(EMBEDDING_BANDS)},
            }
        )
        table.to_parquet(path=path, index=False)
        start += len(pixel_ids)


# SCAN STAGE
def main() -> None:
    """Hold out the evaluation pixels, scan every pixel's rarity and draw the sample pools."""
    # Read the area id from the command line, and the area's config and parameters
    parser: argparse.ArgumentParser = argparse.ArgumentParser(
        description="Scan the rarity of every pixel of one area and draw the sample pools."
    )
    parser.add_argument("area_id", help="id of an area config in areas/")
    area_id: str = parser.parse_args().area_id
    config: AreaConfig = load_area_config(
        config_yaml_path=AREAS_DIR / f"{area_id}.yaml"
    )
    params: Params = load_params(overrides=config.overrides)
    rng: np.random.Generator = np.random.default_rng(seed=SCAN_SEED)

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
    pilot_vectors: np.ndarray = extract_pixels(
        pixel_ids=pilot_pixels, tile_dirs=tile_dirs, offsets=offsets
    )
    scan_codes: np.ndarray = train_codes(
        vectors=pilot_vectors,
        codes=params.scan.codes,
        iterations=params.scan.iterations,
        seed=SCAN_SEED,
        spherical=True,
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
    out_dir: Path = SCAN_DIR / area_id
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

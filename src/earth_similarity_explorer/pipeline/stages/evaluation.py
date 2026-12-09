"""The evaluation stage that scores the winner of the sweep.

The stage chooses the winner again from the runs table. It takes the winner's settings
and its errors in the rarity bands as the sweep measured them. It adds the scan
codebook's error in each band and the HNSW agreement. The release stage reads the
winner's split from these metrics.

Terms:
    HNSW agreement: The share of the evaluation pixels whose stage-1 code in the code
        raster is the one that exact search over the stage-1 codes finds.

Terms of the codebook are defined in pipeline.codebook, those of the scoring in
pipeline.scoring, those of the pixels in pipeline.embeddings, those of the sampling
in pipeline.stages.sampling, those of the sweep in pipeline.stages.training and those
of the code raster in pipeline.stages.assignment.

Run from the project root with
    uv run python -m earth_similarity_explorer.pipeline.stages.evaluation <area id>
"""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from rasterio.windows import Window

from earth_similarity_explorer.pipeline.codebook import (
    Codebook,
    find_pixel_codes,
    load_codebook,
)
from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import (
    decode_vectors,
    get_inside_mask,
    get_pixel_offsets,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.params import Params, load_params
from earth_similarity_explorer.pipeline.scoring import (
    get_best_model,
    get_rarity_bands,
)
from earth_similarity_explorer.settings import (
    CODEBOOK_DIR,
    CODES_FILE,
    EMBEDDING_BANDS,
    EMBEDDING_PIXEL_SIZE_M,
    EVALUATION_DIR,
    EVALUATION_PIXELS_FILE,
    METRICS_FILE,
    RUN_CODEBOOKS_DIR,
    RUNS_FILE,
    SAMPLES_DIR,
    TRAINING_DIR,
)


# CODE RASTER
def read_pixel_codes(
    pixel_ids: np.ndarray, tile_dirs: list[Path], offsets: np.ndarray, codes_path: Path
) -> tuple[np.ndarray, np.ndarray]:
    """Read the codes that the code raster gives the pixels with the given IDs.

    Each export tile is read once and only if it holds one of the pixels.

    Args:
        pixel_ids: IDs of the pixels in any order (int64 array, pixels).
        tile_dirs: Folders of the area's export tiles in the order of list_tile_dirs.
        offsets: First pixel ID of each tile and the area's pixel count from
            get_pixel_offsets (int64 array, tiles + 1).
        codes_path: The area's code raster (GeoTIFF).

    Returns:
        stage1_ids: Stage-1 code of each pixel in the order of pixel_ids (int64 array,
            pixels).
        stage2_ids: Stage-2 code of each pixel in the same order (int64 array, pixels).
    """
    codes: np.ndarray = np.empty(shape=(2, len(pixel_ids)), dtype=np.int64)
    # Sort the IDs, so the pixels of each tile form one run
    order: np.ndarray = np.argsort(a=pixel_ids)
    sorted_ids: np.ndarray = pixel_ids[order]
    with rasterio.open(fp=codes_path) as source:
        for tile, tile_dir in enumerate(tile_dirs):
            # Find the run of this tile's pixels and skip tiles without any
            start, stop = np.searchsorted(
                a=sorted_ids, v=[offsets[tile], offsets[tile + 1]]
            )
            if start == stop:
                continue
            # Read the first band alone, which is enough to find the pixels inside
            stored, tile_transform = read_tile(tile_dir=tile_dir, indexes=[1])
            # Read the tile's part of the code raster, placed by the offset of the
            # tile's north-west corner (in pixels)
            row: int = round(
                (source.transform.f - tile_transform.f) / EMBEDDING_PIXEL_SIZE_M
            )
            col: int = round(
                (tile_transform.c - source.transform.c) / EMBEDDING_PIXEL_SIZE_M
            )
            window: Window = Window.from_slices(
                rows=(row, row + stored.shape[1]), cols=(col, col + stored.shape[2])
            )
            # Keep the codes of the pixels inside the area, in pixel ID order (2 ×
            # the tile's pixels)
            tile_codes: np.ndarray = source.read(window=window)[
                :, get_inside_mask(stored=stored)
            ]
            # Subtract the tile's first ID to index its inside pixels
            local: np.ndarray = sorted_ids[start:stop] - offsets[tile]
            codes[:, order[start:stop]] = tile_codes[:, local]
    return codes[0], codes[1]


# EVALUATION STAGE
def main() -> None:
    """Score the winner of the area named on the command line.

    The stage writes the winner's settings and scores to the area's evaluation folder as
    JSON (a DVC metrics file).
    """
    # Read the area config from the command line, and the area's parameters
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(description="Score one area's winning codebook.")
    )
    area_id: str = config.id
    params: Params = load_params(overrides=config.overrides)
    out_dir: Path = EVALUATION_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)

    # Choose the winner among the training runs, as the assignment stage did, and load
    # its codebook
    winner: pd.Series = get_best_model(
        runs=pd.read_csv(filepath_or_buffer=TRAINING_DIR / area_id / RUNS_FILE)
    )
    codebook: Codebook = load_codebook(
        path=TRAINING_DIR / area_id / RUN_CODEBOOKS_DIR / f"{winner['run']}.npz"
    )

    # Read the evaluation pixels
    evaluation: pd.DataFrame = pd.read_parquet(
        path=SAMPLES_DIR / area_id / EVALUATION_PIXELS_FILE,
        columns=["pixel_id", "rarity", *EMBEDDING_BANDS],
    )
    # Find each evaluation pixel's stage-1 code by exact search, and read the one that
    # the HNSW graph gave it in the code raster
    exact_ids, _ = find_pixel_codes(
        vectors=decode_vectors(stored=evaluation[EMBEDDING_BANDS].to_numpy()),
        codebook=codebook,
    )
    tile_dirs: list[Path] = list_tile_dirs(area_id=area_id)
    served_ids, _ = read_pixel_codes(
        pixel_ids=evaluation["pixel_id"].to_numpy(),
        tile_dirs=tile_dirs,
        offsets=get_pixel_offsets(tile_dirs=tile_dirs),
        codes_path=CODEBOOK_DIR / area_id / CODES_FILE,
    )
    hnsw_agreement: float = float(np.mean(served_ids == exact_ids))
    # Average the scan codebook's error per rarity band (a pixel's rarity is its error
    # to the nearest scan code), the yardstick of the relative error
    scan_errors: pd.Series = (
        evaluation["rarity"]
        .groupby(
            by=get_rarity_bands(
                rarity=evaluation["rarity"].to_numpy(),
                band_percentiles=params.evaluation.band_percentiles,
            )
        )
        .mean()
    )

    # Write the winner's settings and scores as the area's metrics, without the
    # training times, which change with every run and stay in the runs table
    metrics: pd.Series = pd.concat(
        objs=[
            winner.drop(labels=["training_seconds", "scoring_seconds"]),
            pd.Series(
                data={
                    "hnsw_agreement": hnsw_agreement,
                    **{
                        f"scan_error_{band}": float(error)
                        for band, error in scan_errors.items()
                    },
                }
            ),
        ]
    )
    metrics.to_json(path_or_buf=out_dir / METRICS_FILE, indent=2)
    print(
        f"Winner {winner['run']} with relative approximation error "
        f"{winner['relative_approximation_error']:.3f}, HNSW agreement "
        f"{hnsw_agreement:.2%}",
        flush=True,
    )


if __name__ == "__main__":
    main()

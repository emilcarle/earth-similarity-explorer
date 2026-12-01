"""Assignment of every pixel to its pair of codes in the winning codebook.

The assignment stage chooses the winner among the training runs and writes its settings
and scores as the area's metrics. It then gives every pixel the pair of codes whose
approximation is most similar to it, trying the stage-1 codes an HNSW graph finds most
similar, each with its exact stage-2 code.

Run from the project root with uv run python -m earth_similarity_explorer.pipeline.stages.assignment <area id>
"""

import argparse
import time
from pathlib import Path
from typing import Any

import faiss
import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import MultiPolygon, Polygon

from earth_similarity_explorer.pipeline.boundary import (
    define_tile_extent,
    define_utm_epsg,
    load_boundary,
)
from earth_similarity_explorer.pipeline.codebook import Codebook, find_pixel_codes
from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import (
    decode_tile,
    decode_vectors,
    get_inside_mask,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.params import load_params
from earth_similarity_explorer.settings import (
    CODEBOOK_DIR,
    CODES_BANDS,
    CODES_FILE,
    CODES_GEOTIFF_OPTIONS,
    CODES_NODATA,
    EMBEDDING_BANDS,
    EMBEDDING_PIXEL_SIZE_M,
    EVALUATION_PIXELS_FILE,
    HNSW_BUILD_CANDIDATES,
    HNSW_LINKS,
    HNSW_SEARCH_CANDIDATES,
    METRICS_FILE,
    RUN_CODEBOOKS_DIR,
    RUNS_FILE,
    SAMPLES_DIR,
    STAGE1_CODES_FILE,
    STAGE2_CODES_FILE,
    TRAINING_DIR,
)


# WINNER
def get_best_model(runs: pd.DataFrame) -> pd.Series:
    """Return the training run with the lowest relative approximation error, the first listed if several tie."""
    # argmin gives the position of the first lowest error
    return runs.iloc[int(runs["relative_approximation_error"].to_numpy().argmin())]


# PIXEL CODES
def build_stage1_graph(stage1_codes: np.ndarray) -> Any:
    """Return an HNSW graph over the stage-1 codes."""
    # Link the codes by cosine similarity (the inner product of unit vectors)
    graph: Any = faiss.IndexHNSWFlat(
        stage1_codes.shape[1], HNSW_LINKS, faiss.METRIC_INNER_PRODUCT
    )
    graph.hnsw.efConstruction = HNSW_BUILD_CANDIDATES
    graph.add(x=np.ascontiguousarray(a=stage1_codes, dtype=np.float32))
    graph.hnsw.efSearch = HNSW_SEARCH_CANDIDATES
    return graph


def find_tile_codes(
    stored: np.ndarray, codebook: Codebook, stage1_graph: Any
) -> np.ndarray:
    """Return the two codes of every pixel in a tile (2 × rows × columns), with no-data outside the area."""
    # Find the codes of the pixels inside the area, in row-major order
    stage1_ids, stage2_ids = find_pixel_codes(
        vectors=decode_tile(stored=stored), codebook=codebook, stage1_graph=stage1_graph
    )
    # Place them on the tile's raster, which keeps the no-data value outside the area
    inside: np.ndarray = get_inside_mask(stored=stored)
    codes: np.ndarray = np.full(
        shape=(2, *inside.shape), fill_value=CODES_NODATA, dtype=np.uint16
    )
    codes[0][inside] = stage1_ids
    codes[1][inside] = stage2_ids
    return codes


# CODE TABLES
def build_code_tables(
    codebook: Codebook, codes: np.ndarray
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return the table of the stage-1 codes and the table of the stage-2 codes, one row per code.

    The stage-1 table holds each code's pixel count, homogeneity and mean, the stage-2
    table each code's pixel count and offset. A row's number is its code's ID.
    """
    # Count the pixels of each code in the area's code raster
    inside: np.ndarray = codes[0] != CODES_NODATA
    stage1_counts: np.ndarray = np.bincount(
        codes[0][inside], minlength=len(codebook.stage1_means)
    )
    stage2_counts: np.ndarray = np.bincount(
        codes[1][inside], minlength=len(codebook.stage2_codes)
    )
    # The length of a stage-1 mean is 1 when all its training pixels are alike and
    # lower when they differ (its homogeneity)
    homogeneity: np.ndarray = np.linalg.norm(x=codebook.stage1_means, axis=1)
    # One column per band (A00 to A63) for the stage-1 means and the stage-2 offsets
    stage1_table: pd.DataFrame = pd.DataFrame(
        data={
            "pixel_count": stage1_counts,
            "homogeneity": homogeneity,
            **{
                band: codebook.stage1_means[:, i]
                for i, band in enumerate(iterable=EMBEDDING_BANDS)
            },
        }
    )
    stage2_table: pd.DataFrame = pd.DataFrame(
        data={
            "pixel_count": stage2_counts,
            **{
                band: codebook.stage2_codes[:, i]
                for i, band in enumerate(iterable=EMBEDDING_BANDS)
            },
        }
    )
    return stage1_table, stage2_table


# CODE RASTER
def write_codes(codes: np.ndarray, transform: Any, crs: Any, path: Path) -> None:
    """Write the code raster as a uint16 GeoTIFF with the band names as descriptions."""
    with rasterio.open(
        fp=path,
        mode="w",
        driver="GTiff",
        width=codes.shape[2],
        height=codes.shape[1],
        count=codes.shape[0],
        dtype="uint16",
        crs=crs,
        transform=transform,
        nodata=CODES_NODATA,
        **CODES_GEOTIFF_OPTIONS,
    ) as destination:
        destination.write(codes)
        destination.descriptions = CODES_BANDS


def main() -> None:
    """Choose the winning codebook of the area named on the command line and give every pixel its codes."""
    # Read the area config from the command line
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Choose one area's winning codebook and assign its pixels."
        )
    )
    area_id: str = config.id
    out_dir: Path = CODEBOOK_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)

    # Choose the winner among the training runs and load its codebook
    runs: pd.DataFrame = pd.read_csv(
        filepath_or_buffer=TRAINING_DIR / area_id / RUNS_FILE
    )
    winner: pd.Series = get_best_model(runs=runs)
    with np.load(
        file=TRAINING_DIR / area_id / RUN_CODEBOOKS_DIR / f"{winner['run']}.npz"
    ) as stored_codebook:
        codebook: Codebook = Codebook(
            stage1_codes=stored_codebook["stage1_codes"],
            stage1_means=stored_codebook["stage1_means"],
            stage2_codes=stored_codebook["stage2_codes"],
        )
    stage1_graph: Any = build_stage1_graph(stage1_codes=codebook.stage1_codes)

    # Check the graph against exact search on the evaluation pixels (the share of the
    # pixels that get the same stage-1 code)
    evaluation_vectors: np.ndarray = decode_vectors(
        stored=pd.read_parquet(
            path=SAMPLES_DIR / area_id / EVALUATION_PIXELS_FILE,
            columns=EMBEDDING_BANDS,
        ).to_numpy()
    )
    graph_ids, _ = find_pixel_codes(
        vectors=evaluation_vectors, codebook=codebook, stage1_graph=stage1_graph
    )
    exact_ids, _ = find_pixel_codes(vectors=evaluation_vectors, codebook=codebook)
    stage1_agreement: float = float(np.mean(graph_ids == exact_ids))

    # Write the winner's settings and scores and the agreement as the area's metrics,
    # without the training times, which change with every run and stay in the runs table
    metrics: pd.Series = winner.drop(labels=["training_seconds", "scoring_seconds"])
    metrics["stage1_agreement"] = stage1_agreement
    metrics.to_json(path_or_buf=out_dir / METRICS_FILE, indent=2)
    print(
        f"Winner {winner['run']} with relative approximation error "
        f"{winner['relative_approximation_error']:.3f}, graph agrees with exact search on {stage1_agreement:.2%} of the evaluation pixels",
        flush=True,
    )

    # Get the area's UTM zone and the extent of its tiles as the export defined them
    boundary: Polygon | MultiPolygon = load_boundary(path=config.boundary)
    crs: str = define_utm_epsg(boundary=boundary)
    west, south, east, north = define_tile_extent(
        boundary=boundary, crs=crs, tile_size_m=load_params().export.tile_size_m
    )
    # Create the area's code raster over that extent, with no-data where no tile has pixels
    transform: Any = from_origin(
        west=west,
        north=north,
        xsize=EMBEDDING_PIXEL_SIZE_M,
        ysize=EMBEDDING_PIXEL_SIZE_M,
    )
    width: int = (east - west) // EMBEDDING_PIXEL_SIZE_M
    height: int = (north - south) // EMBEDDING_PIXEL_SIZE_M
    codes: np.ndarray = np.full(
        shape=(2, height, width), fill_value=CODES_NODATA, dtype=np.uint16
    )
    # Give each tile's pixels their codes and place them by the offset of the tile's
    # north-west corner (in pixels)
    for tile_dir in list_tile_dirs(area_id=area_id):
        start: float = time.perf_counter()
        stored, tile_transform = read_tile(tile_dir=tile_dir)
        row: int = round((transform.f - tile_transform.f) / EMBEDDING_PIXEL_SIZE_M)
        col: int = round((tile_transform.c - transform.c) / EMBEDDING_PIXEL_SIZE_M)
        codes[:, row : row + stored.shape[1], col : col + stored.shape[2]] = (
            find_tile_codes(stored=stored, codebook=codebook, stage1_graph=stage1_graph)
        )
        print(f"{tile_dir.name} in {time.perf_counter() - start:.1f} s", flush=True)

    path: Path = out_dir / CODES_FILE
    write_codes(codes=codes, transform=transform, crs=crs, path=path)
    print(f"Wrote {width} × {height} pixels to {path}", flush=True)

    # Write the codebook as two tables, without pandas' index because the row number is the ID
    stage1_table, stage2_table = build_code_tables(codebook=codebook, codes=codes)
    stage1_table.to_parquet(path=out_dir / STAGE1_CODES_FILE, index=False)
    stage2_table.to_parquet(path=out_dir / STAGE2_CODES_FILE, index=False)
    print(
        f"Wrote {len(stage1_table)} stage-1 and {len(stage2_table)} stage-2 codes "
        f"to {out_dir}",
        flush=True,
    )


if __name__ == "__main__":
    main()

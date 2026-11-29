"""The benchmark that the sweep and the evaluation score every codebook on.

A query is a simulated click. Class queries are pixels inside the area's OSM polygons of
each evaluation class, and band queries are evaluation pixels from each band of rarity.

Run from the project root with uv run python -m earth_similarity_explorer.benchmark <area id>
"""

import argparse
import json
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import shapely
from rasterio.features import rasterize
from rasterio.warp import transform_geom
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.boundary import define_utm_epsg, load_boundary
from earth_similarity_explorer.config import load_area_from_command_line
from earth_similarity_explorer.params import EvaluationParams, load_params
from earth_similarity_explorer.pixel_extraction import (
    add_vectors,
    get_inside_mask,
    get_pixel_offsets,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.settings import (
    BENCHMARK_DIR,
    BENCHMARK_SEED,
    CLASS_PIXELS_FILE,
    EVALUATION_PIXELS_FILE,
    EXCLUDED_PIXELS_FILE,
    QUERIES_FILE,
    SCAN_DIR,
)


def load_class_polygons(
    path: Path, crs: str, inward_buffer_m: float
) -> tuple[list[BaseGeometry], list[BaseGeometry]]:
    """Return a class file's polygons in the crs and the same polygons shrunk inward, in file order.

    A polygon narrower than twice the buffer shrinks to an empty geometry.
    """
    # Each feature is one OSM object, with its position in the file as its polygon ID
    features: list[dict[str, Any]] = json.loads(s=path.read_text(encoding="utf-8"))[
        "features"
    ]
    # Reproject from longitude/latitude (EPSG:4326) to the crs (UTM metres)
    polygons: list[BaseGeometry] = [
        shape(context=geometry)
        for geometry in transform_geom(
            src_crs="EPSG:4326",
            dst_crs=crs,
            geom=[feature["geometry"] for feature in features],
        )
    ]
    # Shrink every polygon by the buffer, so its edge pixels are left out
    shrunk_polygons: list[BaseGeometry] = list(
        shapely.buffer(geometry=polygons, distance=-inward_buffer_m)
    )
    return polygons, shrunk_polygons


def find_polygon_ids(polygons: list[BaseGeometry], tile_dirs: list[Path]) -> np.ndarray:
    """Return for every pixel inside the area the ID of the polygon covering its centre, or -1.

    The values are in pixel ID order, so the value at position i belongs to pixel i. Where
    polygons overlap, the later one wins.
    """
    # Pair each polygon with its ID, leaving out polygons that shrank to nothing
    shapes: list[tuple[BaseGeometry, int]] = [
        (polygon, polygon_id)
        for polygon_id, polygon in enumerate(polygons)
        if not polygon.is_empty
    ]
    tile_polygon_ids: list[np.ndarray] = []
    for tile_dir in tile_dirs:
        # Read the first band alone, which is enough to find the pixels inside the area
        stored, transform = read_tile(tile_dir=tile_dir, indexes=[1])
        # Burn each polygon's ID into the pixels whose centre it covers, -1 elsewhere
        burned: np.ndarray = rasterize(
            shapes=shapes,
            out_shape=stored.shape[1:],
            transform=transform,
            fill=-1,
            dtype="int32",
        )
        # Keep the pixels inside the area, read row by row as the pixel IDs count
        tile_polygon_ids.append(burned[get_inside_mask(stored=stored)])
    return np.concatenate(tile_polygon_ids)


def draw_class_queries(
    class_pixels: pd.DataFrame,
    max_queries_per_polygon: int,
    max_queries_per_class: int,
    rng: np.random.Generator,
) -> pd.DataFrame:
    """Return the query pixels of one class, drawn at random from its pixels.

    class_pixels has one row per pixel with its polygon_id. Taking at most
    max_queries_per_polygon from each polygon spreads the queries over many objects.
    """
    # Shuffle the pixels and keep the first ones of each polygon as candidates
    candidates: pd.DataFrame = (
        class_pixels.sample(frac=1, random_state=rng)
        .groupby(by="polygon_id")
        .head(n=max_queries_per_polygon)
    )
    # Draw the queries from the candidates of all polygons
    return candidates.sample(
        n=min(max_queries_per_class, len(candidates)), random_state=rng
    )


def get_rarity_bands(rarity: np.ndarray, band_percentiles: list[float]) -> np.ndarray:
    """Return the band of each rarity, named by its percentiles of the same rarities (e.g. "90-99")."""
    names: np.ndarray = np.array(
        object=[f"{low:g}-{high:g}" for low, high in pairwise(band_percentiles)]
    )
    # Calculate the inner band edges (the first and last percentiles are the minimum and maximum)
    edges: np.ndarray = np.percentile(a=rarity, q=band_percentiles[1:-1])
    # Count the edges at or below each rarity, which gives the index of its band
    return names[np.searchsorted(a=edges, v=rarity, side="right")]


# BENCHMARK STAGE
def main() -> None:
    """Write the class pixels, the excluded evaluation pixels and the queries of one area."""
    # Read the area config from the command line, and the area's parameters
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Build the benchmark that one area's codebooks are scored on."
        )
    )
    area_id: str = config.id
    params: EvaluationParams = load_params(overrides=config.overrides).evaluation
    rng: np.random.Generator = np.random.default_rng(seed=BENCHMARK_SEED)
    # The export's UTM zone, into which the class polygons are projected
    crs: str = define_utm_epsg(boundary=load_boundary(path=config.boundary))
    tile_dirs: list[Path] = list_tile_dirs(area_id=area_id)
    evaluation: pd.DataFrame = pd.read_parquet(
        path=SCAN_DIR / area_id / EVALUATION_PIXELS_FILE, columns=["pixel_id", "rarity"]
    )
    evaluation_ids: np.ndarray = evaluation["pixel_id"].to_numpy()

    class_pixels: list[pd.DataFrame] = []
    excluded: list[pd.DataFrame] = []
    queries: list[pd.DataFrame] = []
    for name, path in config.evaluation_classes.items():
        polygons, shrunk_polygons = load_class_polygons(
            path=path, crs=crs, inward_buffer_m=params.inward_buffer_m
        )
        # Find the pixels inside a shrunk polygon, with that polygon's ID
        shrunk_polygon_ids: np.ndarray = find_polygon_ids(
            polygons=shrunk_polygons, tile_dirs=tile_dirs
        )
        pixel_ids: np.ndarray = np.nonzero(shrunk_polygon_ids >= 0)[0]
        pixels: pd.DataFrame = pd.DataFrame(
            data={"pixel_id": pixel_ids, "polygon_id": shrunk_polygon_ids[pixel_ids]}
        )
        # Draw the class pixels that stand for the class when queries are scored
        class_pixels.append(
            pixels.sample(
                n=min(params.max_class_pixels, len(pixels)), random_state=rng
            ).assign(class_name=name)
        )
        # Draw the class queries from all pixels of the class
        queries.append(
            draw_class_queries(
                class_pixels=pixels,
                max_queries_per_polygon=params.max_queries_per_polygon,
                max_queries_per_class=params.max_queries_per_class,
                rng=rng,
            ).assign(kind="class", group=name)
        )
        # Keep the evaluation pixels inside a polygon of the class, which can't be its negatives
        polygon_ids: np.ndarray = find_polygon_ids(
            polygons=polygons, tile_dirs=tile_dirs
        )
        excluded.append(
            pd.DataFrame(
                data={
                    "pixel_id": evaluation_ids[polygon_ids[evaluation_ids] >= 0],
                    "class_name": name,
                }
            )
        )
        print(f"{name}: {len(pixels):,} pixels, {len(queries[-1])} queries", flush=True)

    # Draw the band queries from the evaluation pixels of each band of rarity
    evaluation["group"] = get_rarity_bands(
        rarity=evaluation["rarity"].to_numpy(), band_percentiles=params.band_percentiles
    )
    queries.append(
        evaluation.groupby(by="group")
        .sample(n=params.queries_per_band, random_state=rng)[["pixel_id", "group"]]
        .assign(kind="band", polygon_id=-1)
    )

    # Split the queries of every class and band in half, one to choose the winner and one to report
    all_queries: pd.DataFrame = pd.concat(objs=queries, ignore_index=True)
    selection: pd.Index = (
        all_queries.groupby(by="group").sample(frac=0.5, random_state=rng).index
    )
    all_queries["half"] = np.where(
        all_queries.index.isin(values=selection), "selection", "report"
    )

    # Write the tables, with the vectors of the class pixels and the queries
    out_dir: Path = BENCHMARK_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)
    class_table, query_table = add_vectors(
        tables=[pd.concat(objs=class_pixels), all_queries],
        tile_dirs=tile_dirs,
        offsets=get_pixel_offsets(tile_dirs=tile_dirs),
    )
    class_table.to_parquet(path=out_dir / CLASS_PIXELS_FILE, index=False)
    query_table.to_parquet(path=out_dir / QUERIES_FILE, index=False)
    pd.concat(objs=excluded).to_parquet(
        path=out_dir / EXCLUDED_PIXELS_FILE, index=False
    )
    print(f"Wrote {len(query_table):,} queries to {out_dir}", flush=True)


if __name__ == "__main__":
    main()

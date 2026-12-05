"""The benchmark stage that draws the class queries that codebooks are scored on.

For every evaluation class, the stage finds the pixels inside the class's OSM polygons
and draws the class queries from them. It answers each query with the raw search over
the evaluation pixels. It also labels the evaluation pixels inside a polygon of each
class.

Terms:
    polygon ID: Position of a polygon in its class file, counted from 0.
    class labels: The evaluation pixels inside a polygon of each class.

Terms of the evaluation are defined in pipeline.evaluation and those of the sampling in
pipeline.stages.sampling.

Run from the project root with
    uv run python -m earth_similarity_explorer.pipeline.stages.benchmark <area id>
"""

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from rasterio.features import rasterize
from rasterio.warp import transform_geom
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.pipeline.boundary import define_utm_epsg, load_boundary
from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.pipeline.embeddings import (
    add_stored_values,
    decode_vectors,
    get_inside_mask,
    get_pixel_offsets,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.pipeline.evaluation import get_class_answers
from earth_similarity_explorer.pipeline.params import EvaluationParams, load_params
from earth_similarity_explorer.settings import (
    BENCHMARK_DIR,
    BENCHMARK_SEED,
    CLASS_LABELS_FILE,
    CLASS_QUERIES_FILE,
    EMBEDDING_BANDS,
    EVALUATION_PIXELS_FILE,
    SAMPLES_DIR,
)


def load_class_polygons(path: Path, crs: str) -> list[BaseGeometry]:
    """Read a class file's polygons and project them into the area's UTM zone.

    Args:
        path: GeoJSON FeatureCollection of the class's OSM polygons in longitude and
            latitude.
        crs: The area's UTM zone as an EPSG code (str).

    Returns:
        The polygons in file order (list of shapely geometries).
    """
    # Each feature is one OSM object, with its position in the file as its polygon ID
    features: list[dict[str, Any]] = json.loads(s=path.read_text(encoding="utf-8"))[
        "features"
    ]
    # Reproject from longitude/latitude (EPSG:4326) to the crs (UTM metres)
    return [
        shape(context=geometry)
        for geometry in transform_geom(
            src_crs="EPSG:4326",
            dst_crs=crs,
            geom=[feature["geometry"] for feature in features],
        )
    ]


def find_polygon_ids(polygons: list[BaseGeometry], tile_dirs: list[Path]) -> np.ndarray:
    """Find the polygon that covers the centre of each pixel inside the area.

    A pixel outside every polygon gets -1. Where polygons overlap, the later polygon
    wins.

    Args:
        polygons: Polygons of one class from load_class_polygons (list of shapely
            geometries).
        tile_dirs: Folders of the area's export tiles from list_tile_dirs (list of
            Paths).

    Returns:
        Polygon ID of every pixel inside the area (int32 array, pixels).
    """
    # Pair each polygon with its ID
    shapes: list[tuple[BaseGeometry, int]] = [
        (polygon, polygon_id) for polygon_id, polygon in enumerate(polygons)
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
    """Draw the query pixels of one class at random.

    Each polygon gives at most max_queries_per_polygon random candidates. The class's
    queries are drawn at random from the candidates of all its polygons.

    Args:
        class_pixels: Pixels inside the class's polygons (table with one row per pixel
            and the columns pixel_id (int64) and polygon_id (int32)).
        max_queries_per_polygon: Most candidates from one polygon.
        max_queries_per_class: Most queries of the class.
        rng: Random number generator that draws the pixels.

    Returns:
        The query pixels in random order (table with the columns of class_pixels).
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


# BENCHMARK STAGE
def main() -> None:
    """Build the benchmark of the area named on the command line.

    For every evaluation class, the stage draws the class queries and labels the
    evaluation pixels inside the class's polygons. It answers every query with the raw
    search over the evaluation pixels. It writes two Parquet tables to the area's
    benchmark folder. The class queries table holds each query's stored values and raw
    search scores. The class labels table has one row per labelled pixel and the columns
    pixel_id and class_name.
    """
    # Read the area config from the command line, and the area's parameters
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(
            description="Build the benchmark that one area's models are scored on."
        )
    )
    area_id: str = config.id
    params: EvaluationParams = load_params(overrides=config.overrides).evaluation
    rng: np.random.Generator = np.random.default_rng(seed=BENCHMARK_SEED)
    # The export's UTM zone, into which the class polygons are projected
    crs: str = define_utm_epsg(boundary=load_boundary(path=config.boundary))
    tile_dirs: list[Path] = list_tile_dirs(area_id=area_id)
    # The evaluation pixels with their raw vectors, which every query is compared with
    evaluation: pd.DataFrame = pd.read_parquet(
        path=SAMPLES_DIR / area_id / EVALUATION_PIXELS_FILE,
        columns=["pixel_id", *EMBEDDING_BANDS],
    )
    evaluation_ids: np.ndarray = evaluation["pixel_id"].to_numpy()
    evaluation_vectors: np.ndarray = decode_vectors(
        stored=evaluation[EMBEDDING_BANDS].to_numpy()
    )

    class_queries: list[pd.DataFrame] = []
    is_class: dict[str, np.ndarray] = {}
    labels: list[pd.DataFrame] = []
    for name, path in config.evaluation_classes.items():
        # Find the pixels inside a polygon of the class, with that polygon's ID
        polygon_ids: np.ndarray = find_polygon_ids(
            polygons=load_class_polygons(path=path, crs=crs), tile_dirs=tile_dirs
        )
        pixel_ids: np.ndarray = np.nonzero(polygon_ids >= 0)[0]
        # Draw the class queries from all pixels of the class
        class_queries.append(
            draw_class_queries(
                class_pixels=pd.DataFrame(
                    data={"pixel_id": pixel_ids, "polygon_id": polygon_ids[pixel_ids]}
                ),
                max_queries_per_polygon=params.max_queries_per_polygon,
                max_queries_per_class=params.max_queries_per_class,
                rng=rng,
            )
            .drop(columns="polygon_id")
            .assign(class_name=name)
        )
        # Mark the evaluation pixels inside a polygon of the class, which are its
        # positives
        is_class[name] = polygon_ids[evaluation_ids] >= 0
        labels.append(
            pd.DataFrame(
                data={"pixel_id": evaluation_ids[is_class[name]], "class_name": name}
            )
        )
        print(
            f"{name}: {len(pixel_ids):,} pixels, {len(labels[-1]):,} evaluation "
            f"pixels, {len(class_queries[-1])} queries",
            flush=True,
        )

    # Add the queries' stored values
    class_table: pd.DataFrame = add_stored_values(
        tables=[pd.concat(objs=class_queries, ignore_index=True)],
        tile_dirs=tile_dirs,
        offsets=get_pixel_offsets(tile_dirs=tile_dirs),
    )[0]

    # Run the raw search once for every query, since its answer is the same for every
    # model
    class_table = class_table.join(
        other=get_class_answers(
            class_names=class_table["class_name"],
            query_vectors=decode_vectors(
                stored=class_table[EMBEDDING_BANDS].to_numpy()
            ),
            evaluation_vectors=evaluation_vectors,
            is_class=is_class,
            score_bins=params.score_bins,
        ).add_prefix(prefix="raw_")
    )

    # Write the class queries and the class labels of the evaluation pixels
    out_dir: Path = BENCHMARK_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)
    class_table.to_parquet(path=out_dir / CLASS_QUERIES_FILE, index=False)
    pd.concat(objs=labels).to_parquet(path=out_dir / CLASS_LABELS_FILE, index=False)
    print(
        f"Wrote {len(class_table):,} class queries to {out_dir}",
        flush=True,
    )


if __name__ == "__main__":
    main()

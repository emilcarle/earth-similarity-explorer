"""The benchmark that the sweep and the evaluation score every codebook on.

A query is a simulated click. Class queries are pixels inside the area's OSM polygons of
each evaluation class, and band queries are evaluation pixels from each band of rarity.
The class labels say which evaluation pixels lie inside a polygon of each class.

Run from the project root with uv run python -m earth_similarity_explorer.benchmark <area id>
"""

import argparse
import json
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from rasterio.features import rasterize
from rasterio.warp import transform_geom
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from earth_similarity_explorer.boundary import define_utm_epsg, load_boundary
from earth_similarity_explorer.config import load_area_from_command_line
from earth_similarity_explorer.fidelity import get_class_answers, get_share_sizes
from earth_similarity_explorer.params import EvaluationParams, load_params
from earth_similarity_explorer.pixel_extraction import (
    add_vectors,
    get_inside_mask,
    get_pixel_offsets,
    list_tile_dirs,
    read_tile,
)
from earth_similarity_explorer.settings import (
    BAND_QUERIES_FILE,
    BENCHMARK_DIR,
    BENCHMARK_SEED,
    CLASS_LABELS_FILE,
    CLASS_QUERIES_FILE,
    EMBEDDING_BANDS,
    EVALUATION_PIXELS_FILE,
    SAMPLES_DIR,
)


def load_class_polygons(path: Path, crs: str) -> list[BaseGeometry]:
    """Return a class file's polygons in the crs, in file order."""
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
    """Return for every pixel inside the area the ID of the polygon covering its centre, or -1.

    The values are in pixel ID order, so the value at position i belongs to pixel i. Where
    polygons overlap, the later one wins.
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


def rank_by_raw_similarity(
    queries: pd.DataFrame,
    evaluation_vectors: np.ndarray,
    evaluation_ids: np.ndarray,
    ranking_length: int,
) -> pd.Series:
    """Return for each band query the evaluation pixels ranked by raw similarity to it, most similar first.

    Each ranking holds the IDs of the ranking_length most similar pixels, so the raw
    search's most similar pixels at any share up to that length are its start.
    """
    raw_rankings: list[np.ndarray] = [
        # Sort the evaluation pixels by their similarity to the query, most similar first.
        # The IDs are stored as int32 to halve the file, since they stay below 2^31
        evaluation_ids[
            np.argsort(a=-(evaluation_vectors @ vector))[:ranking_length]
        ].astype(dtype=np.int32)
        for vector in queries[EMBEDDING_BANDS].to_numpy()
    ]
    # One ranking per query, in the queries' row order
    return pd.Series(data=raw_rankings, index=queries.index)


# BENCHMARK STAGE
def main() -> None:
    """Write one area's class and band queries with the raw search's answers and the class labels."""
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
        columns=["pixel_id", "rarity", *EMBEDDING_BANDS],
    )
    evaluation_ids: np.ndarray = evaluation["pixel_id"].to_numpy()
    evaluation_vectors: np.ndarray = evaluation[EMBEDDING_BANDS].to_numpy()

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
        # Mark the evaluation pixels inside a polygon of the class, which are its positives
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

    # Draw the band queries from the evaluation pixels of each band of rarity
    evaluation["band"] = get_rarity_bands(
        rarity=evaluation["rarity"].to_numpy(), band_percentiles=params.band_percentiles
    )
    band_table: pd.DataFrame = evaluation.groupby(by="band").sample(
        n=params.queries_per_band, random_state=rng
    )[["pixel_id", "band"]]
    class_table: pd.DataFrame = pd.concat(objs=class_queries, ignore_index=True)
    # Add the queries' raw vectors
    class_table, band_table = add_vectors(
        tables=[class_table, band_table],
        tile_dirs=tile_dirs,
        offsets=get_pixel_offsets(tile_dirs=tile_dirs),
    )

    # Run the raw search once for every query, since its answer is the same for every model
    class_table = class_table.join(
        other=get_class_answers(
            class_names=class_table["class_name"],
            query_vectors=class_table[EMBEDDING_BANDS].to_numpy(),
            evaluation_vectors=evaluation_vectors,
            is_class=is_class,
            score_bins=params.score_bins,
        ).add_prefix(prefix="raw_")
    )
    band_table["raw_ranking"] = rank_by_raw_similarity(
        queries=band_table,
        evaluation_vectors=evaluation_vectors,
        evaluation_ids=evaluation_ids,
        ranking_length=max(
            get_share_sizes(
                shares_percent=params.shares_percent, pixel_count=len(evaluation_ids)
            )
        ),
    )

    # Write the two query tables and the class labels of the evaluation pixels
    out_dir: Path = BENCHMARK_DIR / area_id
    out_dir.mkdir(parents=True, exist_ok=True)
    class_table.to_parquet(path=out_dir / CLASS_QUERIES_FILE, index=False)
    band_table.to_parquet(path=out_dir / BAND_QUERIES_FILE, index=False)
    pd.concat(objs=labels).to_parquet(path=out_dir / CLASS_LABELS_FILE, index=False)
    print(
        f"Wrote {len(class_table):,} class and {len(band_table):,} band queries "
        f"to {out_dir}",
        flush=True,
    )


if __name__ == "__main__":
    main()

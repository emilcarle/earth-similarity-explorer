"""Loading of an area's boundary and the choice of its UTM zone and export tiles.

Terms of the embeddings are defined in pipeline.embeddings.
"""

import math
from pathlib import Path

import shapely
from rasterio.warp import transform_geom
from shapely import GeometryCollection, MultiPolygon, Point, Polygon
from shapely.geometry import mapping, shape
from shapely.geometry.base import BaseGeometry


def load_boundary(path: Path) -> Polygon | MultiPolygon:
    """Read an area's boundary from a GeoJSON file and check it.

    The file holds one valid Polygon or MultiPolygon in longitude and latitude. The
    polygon may stand alone or be the only feature of a FeatureCollection.

    Args:
        path: GeoJSON file of the boundary.

    Returns:
        The boundary in longitude and latitude (shapely Polygon or MultiPolygon).

    Raises:
        ValueError: The file holds several features, coordinates outside longitude and
            latitude, an invalid geometry or no Polygon or MultiPolygon.
    """
    geometry: BaseGeometry = shapely.from_geojson(
        geometry=path.read_text(encoding="utf-8")
    )

    # A FeatureCollection becomes a GeometryCollection with one part per feature
    if isinstance(geometry, GeometryCollection):
        if len(geometry.geoms) != 1:
            raise ValueError(f"{path}: expected exactly one feature")
        geometry = geometry.geoms[0]

    # Coordinates beyond ±180°/±90° are not degrees, e.g. UTM metres
    if not shapely.box(xmin=-180, ymin=-90, xmax=180, ymax=90).covers(geometry):
        raise ValueError(f"{path}: coordinates are not longitude/latitude")
    # An invalid geometry, e.g. a ring that crosses itself, fails with shapely's reason
    if not geometry.is_valid:
        raise ValueError(
            f"{path}: not valid, {shapely.is_valid_reason(geometry=geometry)}"
        )
    # Only areas can be study areas, not points or lines
    if isinstance(geometry, Polygon | MultiPolygon):
        return geometry
    raise ValueError(f"{path}: expected a Polygon or MultiPolygon")


def define_utm_epsg(boundary: Polygon | MultiPolygon) -> str:
    """Return the EPSG code of the UTM zone that contains the boundary's centroid.

    Args:
        boundary: The area's boundary in longitude and latitude (shapely Polygon or
            MultiPolygon).

    Returns:
        EPSG code of the zone (str of the form EPSG:326zz in the north and EPSG:327zz in
        the south).
    """
    centroid: Point = boundary.centroid
    # Zones are 6° wide, numbered from 1 at 180° W. EPSG 326xx is north, 327xx south
    zone: int = int((centroid.x + 180) // 6) + 1
    return f"EPSG:{326 if centroid.y >= 0 else 327}{zone:02d}"


def define_tile_extent(
    boundary: Polygon | MultiPolygon, crs: str, tile_size_m: int
) -> tuple[int, int, int, int]:
    """Return the outer edges of the export tiles that cover the boundary.

    The tiles lie on a grid anchored at (0, 0). The edges are the boundary's bounding
    box in the crs snapped outward to multiples of the tile size.

    Args:
        boundary: The area's boundary in longitude and latitude (shapely Polygon or
            MultiPolygon).
        crs: EPSG code of the area's UTM zone.
        tile_size_m: Side of the square export tiles in metres.

    Returns:
        west: West edge of the westernmost tile in metres of the crs.
        south: South edge of the southernmost tile.
        east: East edge of the easternmost tile.
        north: North edge of the northernmost tile.
    """
    # Reproject the boundary from longitude/latitude (EPSG:4326) to the crs
    projected: BaseGeometry = shape(
        transform_geom(src_crs="EPSG:4326", dst_crs=crs, geom=mapping(ob=boundary))
    )
    # Snap the bounding box outward to the tile grid
    west, south, east, north = projected.bounds
    return (
        math.floor(west / tile_size_m) * tile_size_m,
        math.floor(south / tile_size_m) * tile_size_m,
        math.ceil(east / tile_size_m) * tile_size_m,
        math.ceil(north / tile_size_m) * tile_size_m,
    )


def define_tiles(
    boundary: Polygon | MultiPolygon, crs: str, tile_size_m: int
) -> list[tuple[int, int]]:
    """Return the export tiles that share area with the boundary.

    The tiles are squares on a grid anchored at (0, 0). A tile that touches the boundary
    only along an edge is left out.

    Args:
        boundary: The area's boundary in longitude and latitude (shapely Polygon or
            MultiPolygon).
        crs: EPSG code of the area's UTM zone.
        tile_size_m: Side of the square export tiles in metres.

    Returns:
        West and north edge of each tile in metres of the crs (list of int pairs). The
        tiles run from north to south and within a row from west to east.
    """
    # Reproject the boundary from longitude/latitude (EPSG:4326) to the crs
    projected: BaseGeometry = shape(
        transform_geom(src_crs="EPSG:4326", dst_crs=crs, geom=mapping(ob=boundary))
    )
    west, south, east, north = define_tile_extent(
        boundary=boundary, crs=crs, tile_size_m=tile_size_m
    )
    # Keep the tiles that share area with the boundary, not only an edge
    tiles: list[tuple[int, int]] = []
    for tile_north in range(north, south, -tile_size_m):
        for tile_west in range(west, east, tile_size_m):
            tile: Polygon = shapely.box(
                xmin=tile_west,
                ymin=tile_north - tile_size_m,
                xmax=tile_west + tile_size_m,
                ymax=tile_north,
            )
            if tile.intersects(projected) and not tile.touches(projected):
                tiles.append((tile_west, tile_north))
    return tiles

import type { Layer } from "@deck.gl/core";
import {
  BitmapLayer,
  PathLayer,
  PolygonLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
} from "@deck.gl/layers";
import type { Bounds, Point, Ring } from "../../data/geometry";
import {
  getImageryCorners,
  getImageryKey,
  type ImageryTile,
  type Projection,
} from "../../data/imagery";
import { type CodeTile, getTileKey } from "../../data/tiles";
import { MERCATOR_WORLD_WIDTH_M } from "../../settings";
import {
  BACKGROUND_COLOR,
  GREY_IMAGERY_BRIGHTNESS,
  HOVER_OPACITY,
  POLYGON_LINE_COLOR,
  POLYGON_LINE_WIDTH_PX,
} from "../../theme/colors";
import { CodeExtension, type CodeExtensionProps } from "./codes";

// The map's layers: the imagery, the cover outside the area, the code tiles, the drawn
// polygons, the polygon being drawn and the pixel under the pointer. All lie in one
// plane, so the order of the layers decides what is drawn on top.

/** A code tile placed over its part of the area and coloured by the code extension. */
export function codeTileLayer(
  tile: CodeTile,
  bounds: Bounds,
  props: CodeExtensionProps,
): BitmapLayer<CodeExtensionProps> {
  return new BitmapLayer<CodeExtensionProps>({
    id: `codes-${getTileKey(tile.level, tile.col, tile.row)}`,
    image: tile.texture,
    bounds,
    parameters: { depthCompare: "always" },
    extensions: [new CodeExtension()],
    ...props,
  });
}

/** A loaded coarser code tile that stands in for the missing tile at level, col and row, drawn on the missing tile's square. */
export function standInLayer(
  tile: CodeTile,
  level: number,
  col: number,
  row: number,
  bounds: Bounds,
  props: CodeExtensionProps,
): BitmapLayer<CodeExtensionProps> {
  // The missing tile is 1 / 2^k as wide as the coarser tile (k levels finer), and its
  // column and row times that share, minus the coarser tile's own, give its place there
  const share = 2 ** (level - tile.level);
  return new BitmapLayer<CodeExtensionProps>({
    id: `stand-in-${getTileKey(level, col, row)}`,
    image: tile.texture,
    // Drawn on the missing tile's square like a loaded tile, so its edges meet those of
    // the tiles and background squares next to it without a gap
    bounds,
    parameters: { depthCompare: "always" },
    extensions: [new CodeExtension()],
    ...props,
    textureOffset: [col * share - tile.col, row * share - tile.row],
    textureScale: share,
  });
}

/** An imagery tile drawn as a quad between its four corners projected into the scene, from its true colours (grey 0) to grey and darkened (grey 1). */
export function imageryTileLayer(
  tile: ImageryTile,
  projection: Projection,
  grey: number,
  opacity: number,
): BitmapLayer {
  // The tint multiplies each channel, so a grey tint darkens the imagery evenly
  const brightness = Math.round(
    255 * (1 + (GREY_IMAGERY_BRIGHTNESS - 1) * grey),
  );
  return new BitmapLayer({
    id: `imagery-${getImageryKey(tile.z, tile.x, tile.y)}`,
    image: tile.texture,
    bounds: getImageryCorners(projection, tile.z, tile.x, tile.y),
    desaturate: grey,
    tintColor: [brightness, brightness, brightness],
    opacity,
    parameters: { depthCompare: "always" },
  });
}

/** Return four strips around the code raster, as wide as the world, that cover the imagery beyond it. */
export function getFrameAround(raster: Bounds): Bounds[] {
  // The strips meet the raster's edges, where the tile grid begins, so no pixel at an
  // edge shows imagery between them
  const [left, bottom, right, top] = raster;
  const width = MERCATOR_WORLD_WIDTH_M;
  return [
    [left - width, bottom - width, left, top + width],
    [right, bottom - width, right + width, top + width],
    [left, bottom - width, right, bottom],
    [left, top, right, top + width],
  ];
}

/** Rectangles in the page's background colour that cover the imagery outside the area (the frame and the empty squares of the tile grid). */
export function backgroundLayer(
  rectangles: Bounds[],
): SolidPolygonLayer<Bounds> {
  return new SolidPolygonLayer<Bounds>({
    id: "background",
    data: rectangles,
    getPolygon: ([left, bottom, right, top]) => [
      [left, bottom],
      [left, top],
      [right, top],
      [right, bottom],
    ],
    getFillColor: BACKGROUND_COLOR,
    parameters: { depthCompare: "always" },
  });
}

/** The drawn polygons as thin outlines over the code tiles, which mark what was selected while the selected pixels glow. */
export function drawnPolygonsLayer(
  rings: Ring[],
  opacity: number,
): PolygonLayer<Ring> {
  return new PolygonLayer<Ring>({
    id: "drawn-polygons",
    data: rings,
    opacity,
    getPolygon: (ring) => ring,
    filled: false,
    getLineColor: POLYGON_LINE_COLOR,
    // Outlines as wide on screen at every zoom
    lineWidthUnits: "pixels",
    getLineWidth: POLYGON_LINE_WIDTH_PX,
    parameters: { depthCompare: "always" },
  });
}

/** The polygon while its vertices are placed: its sides, a line on to the pointer, and its vertices as dots, the first one larger when a click there would close the polygon. */
export function draftLayers(
  draft: Ring,
  pointer: Point | null,
  closable: boolean,
): Layer[] {
  const path = pointer ? [...draft, pointer] : draft;
  return [
    new PathLayer<Ring>({
      id: "draft-sides",
      data: [path],
      getPath: (ring) => ring,
      getColor: POLYGON_LINE_COLOR,
      widthUnits: "pixels",
      getWidth: POLYGON_LINE_WIDTH_PX,
      parameters: { depthCompare: "always" },
    }),
    new ScatterplotLayer<Point>({
      id: "draft-vertices",
      data: draft,
      getPosition: (vertex) => vertex,
      getRadius: (_, { index }) => (index === 0 && closable ? 7 : 4),
      radiusUnits: "pixels",
      getFillColor: (_, { index }) =>
        index === 0 && closable
          ? [...POLYGON_LINE_COLOR, 255]
          : [...BACKGROUND_COLOR, 255],
      getLineColor: POLYGON_LINE_COLOR,
      lineWidthUnits: "pixels",
      getLineWidth: 1.5,
      stroked: true,
      updateTriggers: { getRadius: closable, getFillColor: closable },
      parameters: { depthCompare: "always" },
    }),
  ];
}

/** The pixel under the pointer, lit in white with a soft glow around it. */
export function hoverCellLayers(cell: Bounds): Layer[] {
  const [left, bottom, right, top] = cell;
  const square = [
    [left, bottom],
    [left, top],
    [right, top],
    [right, bottom],
  ];
  const alpha = Math.round(255 * HOVER_OPACITY);
  return [
    // A wide faint outline as the glow, then the pixel's light and a thin bright edge
    new PolygonLayer<number[][]>({
      id: "hover-glow",
      data: [square],
      getPolygon: (polygon) => polygon,
      filled: false,
      getLineColor: [255, 255, 255, Math.round(alpha / 2)],
      lineWidthUnits: "pixels",
      getLineWidth: 6,
      parameters: { depthCompare: "always" },
    }),
    new PolygonLayer<number[][]>({
      id: "hover-cell",
      data: [square],
      getPolygon: (polygon) => polygon,
      getFillColor: [255, 255, 255, alpha],
      getLineColor: [255, 255, 255, 200],
      lineWidthUnits: "pixels",
      getLineWidth: 1,
      parameters: { depthCompare: "always" },
    }),
  ];
}

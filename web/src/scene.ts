import type { OrbitViewState, PickingInfo } from "@deck.gl/core";
import { Deck, OrbitView } from "@deck.gl/core";
import { ClipExtension, type ClipExtensionProps } from "@deck.gl/extensions";
import { BitmapLayer, SolidPolygonLayer } from "@deck.gl/layers";
import type { Device } from "@luma.gl/core";
import { CodeExtension, type CodeExtensionProps } from "./codes";
import {
  getImageryCorners,
  getImageryKey,
  type ImageryTile,
  type Projection,
} from "./imagery";
import type { ReleaseMetadata } from "./release";
import {
  BACKGROUND_COLOR,
  MAP_ROTATION_X,
  MERCATOR_WORLD_WIDTH_M,
} from "./settings";
import { type CodeTile, getTileKey } from "./tiles";

/** [left, bottom, right, top] in scene coordinates */
export type Bounds = [number, number, number, number];

/** Return the code raster's extent in scene coordinates. */
export function sceneBounds(metadata: ReleaseMetadata): Bounds {
  // Scene coordinates are UTM metres with the area's centre at 0, 0. Small numbers
  // stay precise in the GPU's 32-bit arithmetic, where UTM values would lose metres.
  const halfWidth = (metadata.width * metadata.pixel_size_m) / 2;
  const halfHeight = (metadata.height * metadata.pixel_size_m) / 2;
  return [-halfWidth, -halfHeight, halfWidth, halfHeight];
}

/** Return the camera's view of the whole area, tilted by rotationX (90 looks straight down). */
export function areaViewState(
  bounds: Bounds,
  rotationX: number,
): OrbitViewState {
  // At zoom 0 one metre is one screen pixel, and each zoom step doubles the size.
  // Fit the area into 90 % of the window. The cloud is as wide as the area, so it fits too.
  const [left, bottom, right, top] = bounds;
  const zoom = Math.log2(
    0.9 *
      Math.min(
        window.innerWidth / (right - left),
        window.innerHeight / (top - bottom),
      ),
  );
  return { target: [0, 0, 0], rotationX, rotationOrbit: 0, zoom };
}

/** Create the 3D scene seen from straight above. Its layers are set later with setProps. */
export function createDeck(
  bounds: Bounds,
  onDeviceInitialized: (device: Device) => void,
  onClick: (info: PickingInfo) => void,
  onViewStateChange: () => void,
): Deck<OrbitView> {
  // One 3D camera that orbits around the Z axis, for both the map and the cloud.
  // On the map it looks straight down, and dragging pans instead of rotating.
  return new Deck({
    views: new OrbitView({ orbitAxis: "Z", fovy: 30 }),
    initialViewState: areaViewState(bounds, MAP_ROTATION_X),
    controller: { dragMode: "pan" },
    onDeviceInitialized,
    onClick,
    onViewStateChange,
  });
}

/** Return the part of the map plane that the camera sees from straight above, in scene coordinates. */
export function visibleBounds(deck: Deck<OrbitView>): Bounds {
  // Project the four screen corners back onto the map plane (z 0)
  const viewport = deck.getViewports()[0];
  const corners = [
    [0, 0],
    [viewport.width, 0],
    [0, viewport.height],
    [viewport.width, viewport.height],
  ].map((corner) => viewport.unproject(corner));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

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
    // Clicks report which pixel of the tile was hit
    pickable: true,
    // Tiles lie in one plane, so the drawing order decides which one shows where a
    // coarser tile stands in under finer ones
    parameters: { depthCompare: "always" },
    extensions: [new CodeExtension()],
    ...props,
  });
}

/** A loaded coarser code tile that stands in for a missing tile, drawn only over the missing tile's square. */
export function standInLayer(
  tile: CodeTile,
  bounds: Bounds,
  missingKey: string,
  missingBounds: Bounds,
  props: CodeExtensionProps,
): BitmapLayer<CodeExtensionProps & ClipExtensionProps> {
  return new BitmapLayer<CodeExtensionProps & ClipExtensionProps>({
    id: `stand-in-${missingKey}`,
    image: tile.texture,
    bounds,
    parameters: { depthCompare: "always" },
    // Cut the coarser tile to the missing tile's square, so it doesn't cover the
    // transparent pixels of loaded tiles next to it with its own highlights
    extensions: [new CodeExtension(), new ClipExtension()],
    clipBounds: missingBounds,
    ...props,
  });
}

/** An imagery tile drawn as a quad between its four corners projected into the scene. */
export function imageryTileLayer(
  tile: ImageryTile,
  projection: Projection,
): BitmapLayer {
  return new BitmapLayer({
    id: `imagery-${getImageryKey(tile.z, tile.x, tile.y)}`,
    image: tile.texture,
    bounds: getImageryCorners(projection, tile.z, tile.x, tile.y),
    // Drawn in the order of the layers, under the code tiles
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

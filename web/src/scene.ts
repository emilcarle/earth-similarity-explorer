import type {
  Layer,
  OrbitViewState,
  PickingInfo,
  Viewport,
} from "@deck.gl/core";
import { Deck, OrbitView } from "@deck.gl/core";
import {
  BitmapLayer,
  LineLayer,
  PathLayer,
  PolygonLayer,
  SolidPolygonLayer,
  TextLayer,
} from "@deck.gl/layers";
import type { Device } from "@luma.gl/core";
import {
  CloudExtension,
  type CloudExtensionProps,
  SquarePointCloudLayer,
} from "./cloud";
import { CodeExtension, type CodeExtensionProps } from "./codes";
import {
  getImageryCorners,
  getImageryKey,
  type ImageryTile,
  type Projection,
} from "./imagery";
import type { CloudPoints } from "./points";
import type { ReleaseMetadata } from "./release";
import type { Ring } from "./selection";
import {
  BACKGROUND_COLOR,
  CLOUD_AXIS_COLOR,
  CLOUD_AXIS_FONT,
  CLOUD_AXIS_LABEL_COLOR,
  CLOUD_AXIS_LABEL_SIZE_PX,
  HEATMAP_IMAGERY_BRIGHTNESS,
  MAP_ROTATION_X,
  MERCATOR_WORLD_WIDTH_M,
  SELECTOR_COLOR,
  SELECTOR_WIDTH_PX,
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

/** What the scene reports about clicks and drags. A drag's info holds the pointer's position on the map plane as its coordinate. */
export type PointerHandlers = {
  onClick: (info: PickingInfo) => void;
  onDragStart: (info: PickingInfo) => void;
  onDrag: (info: PickingInfo) => void;
  onDragEnd: (info: PickingInfo) => void;
};

/** The 3D scene, and the camera that the page can read and move. */
export type Scene = {
  deck: Deck<OrbitView>;
  getCamera: () => OrbitViewState;
  setCamera: (viewState: OrbitViewState) => void;
};

/** Create the 3D scene seen from straight above. Its layers are set later with setProps. */
export function createScene(
  bounds: Bounds,
  onDeviceInitialized: (device: Device) => void,
  pointerHandlers: PointerHandlers,
  onViewportChange: (viewport: Viewport) => void,
): Scene {
  // One 3D camera that orbits around the Z axis, for both the map and the cloud.
  // On the map it looks straight down, and dragging pans instead of rotating.
  const view = new OrbitView({ orbitAxis: "Z", fovy: 30 });
  // The camera's latest view state. The viewports are built from it here, since deck.gl
  // updates its own only in its next frame (after a camera move or a resize).
  let viewState = areaViewState(bounds, MAP_ROTATION_X);
  /** Hand the viewport of the latest view state on a canvas of this size to onViewportChange. */
  const reportViewport = (width: number, height: number) => {
    const viewport = view.makeViewport({ width, height, viewState });
    if (viewport) {
      onViewportChange(viewport);
    }
  };
  const deck: Deck<OrbitView> = new Deck({
    views: view,
    initialViewState: viewState,
    controller: { dragMode: "pan" },
    onDeviceInitialized,
    ...pointerHandlers,
    // The first viewport, and a new one when the window changes its size
    onLoad: () => reportViewport(deck.width, deck.height),
    onResize: ({ width, height }) => reportViewport(width, height),
    // deck.gl moves the camera after this call, and the layers set for the new viewport
    // are drawn in the same frame
    onViewStateChange: ({ viewState: newViewState }) => {
      viewState = newViewState;
      reportViewport(deck.width, deck.height);
    },
  });
  return {
    deck,
    getCamera: () => viewState,
    // A new initial view state moves deck.gl's camera there
    setCamera: (newViewState) => {
      viewState = newViewState;
      deck.setProps({ initialViewState: newViewState });
      reportViewport(deck.width, deck.height);
    },
  };
}

/** Set what a drag does: pan the map, draw a lasso (the scroll wheel still zooms) or orbit the cloud. */
export function setDragMode(
  deck: Deck<OrbitView>,
  mode: "pan" | "draw" | "orbit",
): void {
  deck.setProps({
    controller: {
      dragMode: mode === "orbit" ? "rotate" : "pan",
      dragPan: mode !== "draw",
    },
    getCursor: ({ isDragging }) => {
      if (mode === "draw") {
        return "crosshair";
      }
      return isDragging ? "grabbing" : "grab";
    },
  });
}

/** Return the part of the map plane that a viewport sees from straight above, in scene coordinates. */
export function visibleBounds(viewport: Viewport): Bounds {
  // Project the four screen corners back onto the map plane (z 0)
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

/** An imagery tile drawn as a quad between its four corners projected into the scene, without colour and darker under the heatmap. */
export function imageryTileLayer(
  tile: ImageryTile,
  projection: Projection,
  heatmap: boolean,
): BitmapLayer {
  // The tint multiplies each channel, so a grey tint darkens the imagery evenly
  const brightness = Math.round(
    255 * (heatmap ? HEATMAP_IMAGERY_BRIGHTNESS : 1),
  );
  return new BitmapLayer({
    id: `imagery-${getImageryKey(tile.z, tile.x, tile.y)}`,
    image: tile.texture,
    bounds: getImageryCorners(projection, tile.z, tile.x, tile.y),
    desaturate: heatmap ? 1 : 0,
    tintColor: [brightness, brightness, brightness],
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

/** The drawn polygons as thin outlines over the code tiles, which mark what was selected while the selected pixels show the selection. */
export function drawnPolygonsLayer(rings: Ring[]): PolygonLayer<Ring> {
  return new PolygonLayer<Ring>({
    id: "drawn-polygons",
    data: rings,
    getPolygon: (ring) => ring,
    filled: false,
    getLineColor: SELECTOR_COLOR,
    // Outlines as wide on screen at every zoom
    lineWidthUnits: "pixels",
    getLineWidth: SELECTOR_WIDTH_PX,
    parameters: { depthCompare: "always" },
  });
}

/** The lasso while it is drawn, as an open line from the first pointer position to the latest. */
export function lassoLayer(lasso: Ring): PathLayer<Ring> {
  return new PathLayer<Ring>({
    id: "lasso",
    data: [lasso],
    getPath: (ring) => ring,
    getColor: SELECTOR_COLOR,
    widthUnits: "pixels",
    getWidth: SELECTOR_WIDTH_PX,
    parameters: { depthCompare: "always" },
  });
}

/** The data of a cloud's point layer. It stays the same object while the cloud is shown, so deck.gl uploads the points to the GPU only once. */
export type CloudData = {
  length: number;
  attributes: Record<
    string,
    { value: Float32Array | Uint8Array; size: number }
  >;
};

/** Return a cloud's points as binary data for its point layer. */
export function buildCloudData(points: CloudPoints): CloudData {
  // deck.gl reads each attribute from these arrays without a JavaScript call per point
  return {
    length: points.count,
    attributes: {
      getPosition: { value: points.positions, size: 3 },
      getColor: { value: points.colors, size: 4 },
      getCodes: { value: points.codes, size: 2 },
      getInverseLength: { value: points.inverseLengths, size: 1 },
      getStackOffset: { value: points.stackOffsets, size: 3 },
    },
  };
}

/** The selected pixels as squares placed and sized in the cloud by the cloud extension. */
export function cloudLayer(
  data: CloudData,
  props: CloudExtensionProps,
): SquarePointCloudLayer<CloudExtensionProps> {
  return new SquarePointCloudLayer<CloudExtensionProps>({
    id: "cloud",
    data,
    // Clicks report which point was hit
    pickable: true,
    extensions: [new CloudExtension()],
    ...props,
  });
}

/** One of the cloud's axes, from its negative to its positive end, with its label. */
type CloudAxis = {
  from: [number, number, number];
  to: [number, number, number];
  label: string;
};

/** The cloud's three axes through its centre from −1 to +1 (halfWidth scene metres), each labelled at its positive end with the share of the selection's variance it explains. */
export function cloudAxesLayers(
  halfWidth: number,
  explainedVariance: number[],
): Layer[] {
  // The first, second and third principal component run along x, y and z
  const axes: CloudAxis[] = explainedVariance.map((share, i) => {
    const end: [number, number, number] = [0, 0, 0];
    end[i] = halfWidth;
    return {
      from: [-end[0], -end[1], -end[2]],
      to: end,
      label: `PC${i + 1} · ${Math.round(share * 100)} %`,
    };
  });
  return [
    // The cloud's points in front of an axis hide it, which shows the depth
    new LineLayer<CloudAxis>({
      id: "cloud-axes",
      data: axes,
      getSourcePosition: (axis) => axis.from,
      getTargetPosition: (axis) => axis.to,
      getColor: CLOUD_AXIS_COLOR,
      widthUnits: "pixels",
      getWidth: 1,
    }),
    // The labels stay readable in front of the points, just beyond each positive end
    new TextLayer<CloudAxis>({
      id: "cloud-axis-labels",
      data: axes,
      getPosition: (axis) => axis.to,
      getText: (axis) => axis.label,
      getColor: CLOUD_AXIS_LABEL_COLOR,
      getSize: CLOUD_AXIS_LABEL_SIZE_PX,
      getTextAnchor: "start",
      getAlignmentBaseline: "center",
      getPixelOffset: [6, 0],
      fontFamily: CLOUD_AXIS_FONT,
      // The font's characters are taken from the labels, which hold a middle dot
      characterSet: "auto",
      parameters: { depthCompare: "always" },
    }),
  ];
}

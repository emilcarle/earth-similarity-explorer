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
  ScatterplotLayer,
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
  CLOUD_PLANE_FILL_ALPHA,
  CLOUD_PLANE_LINE_ALPHA,
  HEATMAP_IMAGERY_BRIGHTNESS,
  HOVER_OPACITY,
  HOVER_RING_PX,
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

/** Return the camera's view of the whole area, tilted by rotationX (90 looks straight down), with the tilts the camera allows. */
export function areaViewState(
  bounds: Bounds,
  rotationX: number,
  minRotationX = -90,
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
  return {
    target: [0, 0, 0],
    rotationX,
    rotationOrbit: 0,
    zoom,
    minRotationX,
    maxRotationX: 90,
  };
}

/** Return the map's first camera, straight above the whole area, which can't tilt. */
export function mapViewState(bounds: Bounds): OrbitViewState {
  return areaViewState(bounds, 90, 90);
}

/** Return the camera a share t (0 to 1) of the way from one camera to another, turning the shorter way round. */
export function interpolateCamera(
  from: OrbitViewState,
  to: OrbitViewState,
  t: number,
): OrbitViewState {
  const mix = (a: number, b: number) => a + (b - a) * t;
  const [fromX, fromY, fromZ] = from.target as number[];
  const [toX, toY, toZ] = to.target as number[];
  // The difference in orbit taken between −180 and 180 degrees
  const fromOrbit = from.rotationOrbit ?? 0;
  const turn =
    (((((to.rotationOrbit ?? 0) - fromOrbit) % 360) + 540) % 360) - 180;
  return {
    ...to,
    target: [mix(fromX, toX), mix(fromY, toY), mix(fromZ ?? 0, toZ ?? 0)],
    rotationX: mix(from.rotationX ?? 0, to.rotationX ?? 0),
    rotationOrbit: fromOrbit + turn * t,
    // Zoom is a power of two already, so mixing it linearly zooms at an even pace
    zoom: mix(from.zoom as number, to.zoom as number),
    // The limits stay wide while the camera glides between them
    minRotationX: -90,
  };
}

/** What the scene reports about clicks on layers and the pointer moving over them. */
export type PointerHandlers = {
  onClick: (info: PickingInfo) => void;
  onHover: (info: PickingInfo) => void;
};

/** The 3D scene, the camera that the page can read and move, and the viewport a camera would have. */
export type Scene = {
  deck: Deck<OrbitView>;
  getCamera: () => OrbitViewState;
  setCamera: (viewState: OrbitViewState) => void;
  makeViewport: (viewState: OrbitViewState) => Viewport | null;
};

/** Create the 3D scene, seen straight from above on the map. Its layers are set later with setProps. */
export function createScene(
  bounds: Bounds,
  onDeviceInitialized: (device: Device) => void,
  pointerHandlers: PointerHandlers,
  onViewportChange: (viewport: Viewport) => void,
): Scene {
  // One 3D camera that orbits around the Z axis, for both the map and the cloud. On the
  // map it looks straight down, and dragging pans instead of rotating.
  const view = new OrbitView({ orbitAxis: "Z", fovy: 30 });
  // The camera's latest view state. The viewports are built from it here, since deck.gl
  // updates its own only in its next frame (after a camera move or a resize).
  let viewState = mapViewState(bounds);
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
    controller: getController("pan"),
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
    makeViewport: (cameraViewState) =>
      view.makeViewport({
        width: deck.width,
        height: deck.height,
        viewState: cameraViewState,
      }),
  };
}

/** What a drag does: pan the map, orbit the cloud, or nothing while the camera glides on its own. */
export type DragMode = "pan" | "orbit" | "off";

/** Return deck.gl's controller settings for a drag mode. */
function getController(mode: DragMode) {
  if (mode === "off") {
    return false;
  }
  // A double click would hold back every click until it is sure no second one follows.
  // The map neither tilts nor turns, by mouse, touch or keys.
  return mode === "orbit"
    ? { dragMode: "rotate" as const, doubleClickZoom: false }
    : {
        dragMode: "pan" as const,
        dragRotate: false,
        touchRotate: false,
        keyboard: false,
        doubleClickZoom: false,
      };
}

/** Set what a drag does, and the pointer's cursor (a CSS cursor) when it isn't dragging. */
export function setDragMode(
  deck: Deck<OrbitView>,
  mode: DragMode,
  cursor: string,
): void {
  deck.setProps({
    controller: getController(mode),
    getCursor: ({ isDragging }) => (isDragging ? "grabbing" : cursor),
  });
}

/** Return the point on the map plane (z 0) under a point on the screen, in scene coordinates. */
export function getMapPoint(
  viewport: Viewport,
  x: number,
  y: number,
): [number, number] {
  // OrbitView's unproject finds the point at the depth of the camera's target, which lies
  // off the map plane when the camera is tilted. Two points at different screen depths
  // give the line of sight instead, which is followed down to the plane.
  const [nearX, nearY, nearZ] = viewport.unproject([x, y, -1]);
  const [farX, farY, farZ] = viewport.unproject([x, y, 1]);
  const t = nearZ / (nearZ - farZ);
  return [nearX + t * (farX - nearX), nearY + t * (farY - nearY)];
}

/** Return where the four corners of a viewport's screen meet the map plane, as a ring in scene coordinates. */
export function getViewCorners(viewport: Viewport): Ring {
  // Follow the screen corners down onto the map plane, going round the screen
  return [
    [0, 0],
    [viewport.width, 0],
    [viewport.width, viewport.height],
    [0, viewport.height],
  ].map(([x, y]) => getMapPoint(viewport, x, y));
}

/** Return the rectangle around the part of the map plane that a viewport sees, in scene coordinates. */
export function visibleBounds(viewport: Viewport): Bounds {
  const corners = getViewCorners(viewport);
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
  opacity: number,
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
    opacity,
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
  opacity: number,
): SolidPolygonLayer<Bounds> {
  return new SolidPolygonLayer<Bounds>({
    id: "background",
    data: rectangles,
    opacity,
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
    getLineColor: SELECTOR_COLOR,
    // Outlines as wide on screen at every zoom
    lineWidthUnits: "pixels",
    getLineWidth: SELECTOR_WIDTH_PX,
    parameters: { depthCompare: "always" },
  });
}

/** The polygon while its vertices are placed: its sides, a line on to the pointer, and its vertices as dots, the first one larger when a click there would close the polygon. */
export function draftLayers(
  draft: Ring,
  pointer: [number, number] | null,
  closable: boolean,
): Layer[] {
  const path = pointer ? [...draft, pointer] : draft;
  return [
    new PathLayer<Ring>({
      id: "draft-sides",
      data: [path],
      getPath: (ring) => ring,
      getColor: SELECTOR_COLOR,
      widthUnits: "pixels",
      getWidth: SELECTOR_WIDTH_PX,
      parameters: { depthCompare: "always" },
    }),
    new ScatterplotLayer<[number, number]>({
      id: "draft-vertices",
      data: draft,
      getPosition: (vertex) => vertex,
      getRadius: (_, { index }) => (index === 0 && closable ? 7 : 4),
      radiusUnits: "pixels",
      getFillColor: (_, { index }) =>
        index === 0 && closable ? [...SELECTOR_COLOR, 255] : [12, 16, 22, 255],
      getLineColor: SELECTOR_COLOR,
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

/** A soft white ring around the cloud point under the pointer. */
export function cloudHoverLayer(
  place: [number, number, number],
): ScatterplotLayer<[number, number, number]> {
  return new ScatterplotLayer<[number, number, number]>({
    id: "cloud-hover",
    data: [place],
    getPosition: (point) => point,
    getRadius: HOVER_RING_PX,
    radiusUnits: "pixels",
    filled: true,
    getFillColor: [255, 255, 255, Math.round(255 * HOVER_OPACITY)],
    stroked: true,
    getLineColor: [255, 255, 255, 230],
    lineWidthUnits: "pixels",
    getLineWidth: 1.5,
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
      getSelected: { value: points.selected, size: 1 },
    },
  };
}

/** A selection's pixels as squares placed and sized by the cloud extension. */
export function cloudLayer(
  id: string,
  data: CloudData,
  props: CloudExtensionProps,
  opacity: number,
  pickable: boolean,
): SquarePointCloudLayer<CloudExtensionProps> {
  return new SquarePointCloudLayer<CloudExtensionProps>({
    id,
    data,
    opacity,
    // Clicks and the pointer report which point they are on
    pickable,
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

/** The cloud's three axes through its centre from −1 to +1 (halfWidth scene metres), each labelled at its positive end. A principal axis names the share of the pixels' variance it explains. With a search, the first axis is the similarity, stretched to fill the cloud. */
export function cloudAxesLayers(
  halfWidth: number,
  explainedVariance: number[],
  hasSimilarityAxis: boolean,
  opacity: number,
): Layer[] {
  // The three axes run along x, y and z, and the principal axes are numbered after the
  // similarity axis
  const firstPrincipal = hasSimilarityAxis ? 1 : 0;
  const axes: CloudAxis[] = explainedVariance.map((share, i) => {
    const end: [number, number, number] = [0, 0, 0];
    end[i] = halfWidth;
    return {
      from: [-end[0], -end[1], -end[2]],
      to: end,
      label:
        i < firstPrincipal
          ? "Similarity (stretched)"
          : `PC${i + 1 - firstPrincipal} · ${Math.round(share * 100)} %`,
    };
  });
  return [
    // The cloud's points in front of an axis hide it, which shows the depth
    new LineLayer<CloudAxis>({
      id: "cloud-axes",
      data: axes,
      opacity,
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
      opacity,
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

/** The plane across the similarity axis at the slider's threshold, from −1 to +1 on the other two axes (halfWidth scene metres). The highlighted points lie on its positive side. */
export function cloudPlaneLayers(
  x: number,
  halfWidth: number,
  color: [number, number, number],
  opacity: number,
): Layer[] {
  const corners: [number, number, number][] = [
    [x, -halfWidth, -halfWidth],
    [x, halfWidth, -halfWidth],
    [x, halfWidth, halfWidth],
    [x, -halfWidth, halfWidth],
  ];
  // The plane hides nothing behind it, so points on both sides stay visible through it
  const parameters = { depthWriteEnabled: false };
  return [
    new SolidPolygonLayer<[number, number, number][]>({
      id: "cloud-plane",
      data: [corners],
      opacity,
      getPolygon: (polygon) => polygon,
      getFillColor: [...color, CLOUD_PLANE_FILL_ALPHA],
      // The plane stands upright, so it is split into triangles in its own plane instead
      // of the map's
      _full3d: true,
      parameters,
    }),
    new PathLayer<[number, number, number][]>({
      id: "cloud-plane-outline",
      data: [[...corners, corners[0]]],
      opacity,
      getPath: (path) => path,
      getColor: [...color, CLOUD_PLANE_LINE_ALPHA],
      widthUnits: "pixels",
      getWidth: 1,
      parameters,
    }),
  ];
}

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
  CLOUD_CLASS_DOT_PX,
  CLOUD_CLASS_LINE_ALPHA,
  CLOUD_PLANE_FILL_ALPHA,
  CLOUD_PLANE_LINE_ALPHA,
  CLOUD_TICK_LABEL_SIZE_PX,
  CLOUD_TICK_LENGTH_SHARE,
  DESATURATED_BRIGHTNESS,
  HOVER_OPACITY,
  HOVER_RING_PX,
  MERCATOR_WORLD_WIDTH_M,
  type Rgb,
  SELECTOR_COLOR,
  SELECTOR_WIDTH_PX,
} from "./settings";
import { principalAxis, TEXT } from "./text";
import { type CodeTile, getTileKey } from "./tiles";

export type Bounds = [number, number, number, number];
export type Place = [number, number, number];

export function sceneBounds(metadata: ReleaseMetadata): Bounds {
  const halfWidth = (metadata.width * metadata.pixel_size_m) / 2;
  const halfHeight = (metadata.height * metadata.pixel_size_m) / 2;
  return [-halfWidth, -halfHeight, halfWidth, halfHeight];
}

export function frameViewState(
  target: Place,
  width: number,
  height: number,
  fill: number,
  camera: Partial<OrbitViewState>,
): OrbitViewState {
  const zoom = Math.log2(
    fill * Math.min(window.innerWidth / width, window.innerHeight / height),
  );
  return {
    rotationX: 90,
    rotationOrbit: 0,
    minRotationX: -90,
    maxRotationX: 90,
    ...camera,
    target,
    zoom,
  };
}

export function areaViewState(
  bounds: Bounds,
  rotationX: number,
  minRotationX = -90,
): OrbitViewState {
  const [left, bottom, right, top] = bounds;
  return frameViewState([0, 0, 0], right - left, top - bottom, 0.9, {
    rotationX,
    minRotationX,
  });
}

export function mapViewState(bounds: Bounds): OrbitViewState {
  return areaViewState(bounds, 90, 90);
}

export function interpolateCamera(
  from: OrbitViewState,
  to: OrbitViewState,
  t: number,
): OrbitViewState {
  const mix = (a: number, b: number) => a + (b - a) * t;
  const [fromX, fromY, fromZ] = from.target as number[];
  const [toX, toY, toZ] = to.target as number[];
  const fromOrbit = from.rotationOrbit ?? 0;
  const turn =
    (((((to.rotationOrbit ?? 0) - fromOrbit) % 360) + 540) % 360) - 180;
  return {
    ...to,
    target: [mix(fromX, toX), mix(fromY, toY), mix(fromZ ?? 0, toZ ?? 0)],
    rotationX: mix(from.rotationX ?? 0, to.rotationX ?? 0),
    rotationOrbit: fromOrbit + turn * t,
    zoom: mix(from.zoom as number, to.zoom as number),
    minRotationX: -90,
  };
}

export type PointerHandlers = {
  onClick: (info: PickingInfo) => void;
  onHover: (info: PickingInfo) => void;
};

export type Scene = {
  deck: Deck<OrbitView>;
  getCamera: () => OrbitViewState;
  setCamera: (viewState: OrbitViewState) => void;
  makeViewport: (viewState: OrbitViewState) => Viewport | null;
};

export function createScene(
  bounds: Bounds,
  onDeviceInitialized: (device: Device) => void,
  pointerHandlers: PointerHandlers,
  onViewportChange: (viewport: Viewport) => void,
): Scene {
  const view = new OrbitView({ orbitAxis: "Z", fovy: 30 });
  let viewState = mapViewState(bounds);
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
    onLoad: () => reportViewport(deck.width, deck.height),
    onResize: ({ width, height }) => reportViewport(width, height),
    onViewStateChange: ({ viewState: newViewState }) => {
      viewState = newViewState;
      reportViewport(deck.width, deck.height);
    },
  });
  return {
    deck,
    getCamera: () => viewState,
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

export type DragMode = "pan" | "orbit" | "off";

function getController(mode: DragMode) {
  if (mode === "off") {
    return false;
  }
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

export function getMapPoint(
  viewport: Viewport,
  x: number,
  y: number,
): [number, number] {
  const [nearX, nearY, nearZ] = viewport.unproject([x, y, -1]);
  const [farX, farY, farZ] = viewport.unproject([x, y, 1]);
  const t = nearZ / (nearZ - farZ);
  return [nearX + t * (farX - nearX), nearY + t * (farY - nearY)];
}

export function getViewCorners(viewport: Viewport): Ring {
  return [
    [0, 0],
    [viewport.width, 0],
    [viewport.width, viewport.height],
    [0, viewport.height],
  ].map(([x, y]) => getMapPoint(viewport, x, y));
}

export function visibleBounds(viewport: Viewport): Bounds {
  const corners = getViewCorners(viewport);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const onTop = { depthCompare: "always" } as const;

export function codeTileLayer(
  tile: CodeTile,
  bounds: Bounds,
  props: CodeExtensionProps,
): BitmapLayer<CodeExtensionProps> {
  return new BitmapLayer<CodeExtensionProps>({
    id: `codes-${getTileKey(tile.level, tile.col, tile.row)}`,
    image: tile.texture,
    bounds,
    parameters: onTop,
    extensions: [new CodeExtension()],
    ...props,
  });
}

export function standInLayer(
  tile: CodeTile,
  level: number,
  col: number,
  row: number,
  bounds: Bounds,
  props: CodeExtensionProps,
): BitmapLayer<CodeExtensionProps> {
  const share = 2 ** (level - tile.level);
  return new BitmapLayer<CodeExtensionProps>({
    id: `stand-in-${getTileKey(level, col, row)}`,
    image: tile.texture,
    bounds,
    parameters: onTop,
    extensions: [new CodeExtension()],
    ...props,
    textureOffset: [col * share - tile.col, row * share - tile.row],
    textureScale: share,
  });
}

export function imageryTileLayer(
  tile: ImageryTile,
  projection: Projection,
  desaturated: boolean,
  opacity: number,
): BitmapLayer {
  const brightness = Math.round(
    255 * (desaturated ? DESATURATED_BRIGHTNESS : 1),
  );
  return new BitmapLayer({
    id: `imagery-${getImageryKey(tile.z, tile.x, tile.y)}`,
    image: tile.texture,
    bounds: getImageryCorners(projection, tile.z, tile.x, tile.y),
    desaturate: desaturated ? 1 : 0,
    tintColor: [brightness, brightness, brightness],
    opacity,
    parameters: onTop,
  });
}

export function getFrameAround(raster: Bounds): Bounds[] {
  const [left, bottom, right, top] = raster;
  const width = MERCATOR_WORLD_WIDTH_M;
  return [
    [left - width, bottom - width, left, top + width],
    [right, bottom - width, right + width, top + width],
    [left, bottom - width, right, bottom],
    [left, top, right, top + width],
  ];
}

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
    parameters: onTop,
  });
}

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
    lineWidthUnits: "pixels",
    getLineWidth: SELECTOR_WIDTH_PX,
    parameters: onTop,
  });
}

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
      parameters: onTop,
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
      parameters: onTop,
    }),
  ];
}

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
    new PolygonLayer<number[][]>({
      id: "hover-glow",
      data: [square],
      getPolygon: (polygon) => polygon,
      filled: false,
      getLineColor: [255, 255, 255, Math.round(alpha / 2)],
      lineWidthUnits: "pixels",
      getLineWidth: 6,
      parameters: onTop,
    }),
    new PolygonLayer<number[][]>({
      id: "hover-cell",
      data: [square],
      getPolygon: (polygon) => polygon,
      getFillColor: [255, 255, 255, alpha],
      getLineColor: [255, 255, 255, 200],
      lineWidthUnits: "pixels",
      getLineWidth: 1,
      parameters: onTop,
    }),
  ];
}

export function cloudHoverLayer(place: Place): ScatterplotLayer<Place> {
  return new ScatterplotLayer<Place>({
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
    parameters: onTop,
  });
}

export type CloudData = {
  length: number;
  attributes: Record<
    string,
    { value: Float32Array | Uint8Array; size: number; normalized?: boolean }
  >;
};

export function buildCloudData(
  points: CloudPoints,
  selected: Float32Array,
  classColors: Uint8Array,
): CloudData {
  return {
    length: points.count,
    attributes: {
      getPosition: { value: points.positions, size: 3 },
      getColor: { value: points.colors, size: 4, normalized: true },
      getCodes: { value: points.codes, size: 2 },
      getInverseLength: { value: points.inverseLengths, size: 1 },
      getStackOffset: { value: points.stackOffsets, size: 3 },
      getSelected: { value: selected, size: 1 },
      getClassColor: { value: classColors, size: 4, normalized: true },
    },
  };
}

export function cloudLayers(
  data: CloudData,
  props: CloudExtensionProps,
  opacity: number,
  pickable: boolean,
): Layer[] {
  return [
    new SquarePointCloudLayer<CloudExtensionProps>({
      id: "cloud-halo",
      data,
      opacity: opacity * 0.6,
      extensions: [new CloudExtension()],
      parameters: { depthWriteEnabled: false },
      ...props,
      halo: true,
    }),
    new SquarePointCloudLayer<CloudExtensionProps>({
      id: "cloud",
      data,
      opacity,
      pickable,
      extensions: [new CloudExtension()],
      ...props,
      halo: false,
    }),
  ];
}

type CloudAxis = {
  from: Place;
  to: Place;
  label: string;
};

export function cloudAxesLayers(
  halfWidth: number,
  explainedVariance: number[],
  hasSimilarityAxis: boolean,
  opacity: number,
): Layer[] {
  const firstPrincipal = hasSimilarityAxis ? 1 : 0;
  const axes: CloudAxis[] = explainedVariance.map((share, i) => {
    const end: Place = [0, 0, 0];
    end[i] = halfWidth;
    return {
      from: [-end[0], -end[1], -end[2]],
      to: end,
      label:
        i < firstPrincipal
          ? TEXT.similarityAxis
          : principalAxis(i + 1 - firstPrincipal, share),
    };
  });
  return [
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
      characterSet: "auto",
      parameters: onTop,
    }),
  ];
}

export type AxisTick = {
  x: number;
  label: string;
};

export function cloudTickLayers(
  ticks: AxisTick[],
  halfWidth: number,
  opacity: number,
): Layer[] {
  const length = halfWidth * CLOUD_TICK_LENGTH_SHARE;
  return [
    new LineLayer<AxisTick>({
      id: "cloud-ticks",
      data: ticks,
      opacity,
      getSourcePosition: (tick) => [tick.x, -length, 0],
      getTargetPosition: (tick) => [tick.x, length, 0],
      getColor: CLOUD_AXIS_LABEL_COLOR,
      widthUnits: "pixels",
      getWidth: 1,
    }),
    new TextLayer<AxisTick>({
      id: "cloud-tick-labels",
      data: ticks,
      opacity,
      getPosition: (tick) => [tick.x, -length, 0],
      getText: (tick) => tick.label,
      getColor: CLOUD_AXIS_LABEL_COLOR,
      getSize: CLOUD_TICK_LABEL_SIZE_PX,
      getTextAnchor: "middle",
      getAlignmentBaseline: "top",
      getPixelOffset: [0, 4],
      fontFamily: CLOUD_AXIS_FONT,
      characterSet: "auto",
      background: true,
      getBackgroundColor: [5, 7, 10, 200],
      backgroundPadding: [3, 1],
      parameters: onTop,
    }),
  ];
}

export function cloudPlaneLayers(
  x: number,
  halfWidth: number,
  color: Rgb,
  opacity: number,
): Layer[] {
  const corners: Place[] = [
    [x, -halfWidth, -halfWidth],
    [x, halfWidth, -halfWidth],
    [x, halfWidth, halfWidth],
    [x, -halfWidth, halfWidth],
  ];
  const parameters = { depthWriteEnabled: false };
  return [
    new SolidPolygonLayer<Place[]>({
      id: "cloud-plane",
      data: [corners],
      opacity,
      getPolygon: (polygon) => polygon,
      getFillColor: [...color, CLOUD_PLANE_FILL_ALPHA],
      _full3d: true,
      parameters,
    }),
    new PathLayer<Place[]>({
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

export type ClassMarker = {
  key: string;
  place: Place;
  label: string;
  color: Rgb;
};

export function cloudClassDotsLayer(
  markers: ClassMarker[],
  hoveredKey: string | null,
  opacity: number,
): ScatterplotLayer<ClassMarker> {
  return new ScatterplotLayer<ClassMarker>({
    id: "cloud-class-dots",
    data: markers,
    opacity,
    getPosition: (marker) => marker.place,
    getRadius: (marker) =>
      marker.key === hoveredKey ? CLOUD_CLASS_DOT_PX * 1.6 : CLOUD_CLASS_DOT_PX,
    radiusUnits: "pixels",
    getFillColor: (marker) => marker.color,
    stroked: true,
    getLineColor: [5, 7, 10, 255],
    lineWidthUnits: "pixels",
    getLineWidth: 1.5,
    updateTriggers: { getRadius: hoveredKey, getFillColor: markers },
    parameters: onTop,
  });
}

export function classLinesLayer(
  source: Place,
  targets: Float32Array,
  color: Rgb,
  opacity: number,
): LineLayer {
  return new LineLayer({
    id: "cloud-class-lines",
    data: {
      length: targets.length / 3,
      attributes: { getTargetPosition: { value: targets, size: 3 } },
    },
    getSourcePosition: source,
    opacity,
    getColor: [...color, CLOUD_CLASS_LINE_ALPHA],
    widthUnits: "pixels",
    getWidth: 1,
    parameters: onTop,
  });
}

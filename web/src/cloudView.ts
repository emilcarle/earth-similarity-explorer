import type { Layer, OrbitViewState } from "@deck.gl/core";
import { type CloudResult, fetchCloud } from "./api";
import {
  type App,
  animate,
  type Cell,
  type Cloud,
  clamp01,
  clock,
  easeInOut,
  flyTo,
  getLabelClass,
  getSetName,
  retire,
  smoothstep,
  type Transition,
  type ViewMode,
} from "./app";
import { refreshClasses } from "./classOverlay";
import {
  createPositionTexture,
  getCloudPlace,
  stretchSimilarityAxis,
} from "./cloud";
import { loadTiles, setMapViewport } from "./map";
import { buildCloudPoints, type CloudPoints, chooseCloudLevel } from "./points";
import {
  areaViewState,
  buildCloudData,
  classHazeLayer,
  cloudAxesLayers,
  cloudHoverLayer,
  cloudLayers,
  cloudPlaneLayers,
  cloudTickLayers,
  coverLayer,
  frameViewState,
  getViewCorners,
  type Place,
} from "./scene";
import { getSearchProps } from "./search";
import {
  buildSelectionPolygons,
  findPixel,
  getRingBounds,
  getViewRing,
  isInsideRing,
  type Ring,
} from "./selection";
import {
  AREA_ID,
  CELLS_BIT,
  CLASS_COLORS,
  CLOUD_AXIS_LABEL_COLOR,
  CLOUD_CLASS_MIN_EXTENT_SHARE,
  CLOUD_HAZE_INLIER_SHARE,
  CLOUD_HAZE_MAX_POINTS,
  CLOUD_HAZE_RADIUS_SHARE,
  CLOUD_LABEL_MAX_SIZE_PX,
  CLOUD_LABEL_MIN_SIZE_PX,
  CLOUD_ROTATION_X,
  CLOUD_TICK_PERCENT_STEP,
  FLIGHT_FILL_SHARE,
  FLIGHT_S,
  MAP_FADE_S,
  MAX_SHOWN_CLASSES,
  NO_CLASS,
  type Rgb,
  TRANSITION_BURST_PX,
  TRANSITION_MIN_FLOAT_S,
  TRANSITION_RETURN_S,
  TRANSITION_REVEAL_FROM,
  TRANSITION_SETTLE_S,
  TRANSITION_SWIRL_PX,
} from "./settings";
import { getRamp, getThreshold } from "./slider";
import { formatPercent, TEXT } from "./text";
import { getSimilarity } from "./tiles";

export type TransitionState = {
  settle: number;
  burst: number;
  swirl: number;
  mapOpacity: number;
  // Opacity of the background over the map beyond the cloud's view
  coverOpacity: number;
  pointOpacity: number;
  axesOpacity: number;
  colorMix: number;
};

function getCloudView(app: App): { ring: Ring; key: string } | null {
  const viewport = app.map.viewport;
  const ring = viewport
    ? getViewRing(getViewCorners(viewport), app.rasterBounds)
    : null;
  return ring ? { ring, key: JSON.stringify(ring) } : null;
}

export function prepareCloudPoints(app: App): Promise<CloudPoints> | null {
  const view = getCloudView(app);
  if (!view) {
    return null;
  }
  if (app.preparedPoints?.key !== view.key) {
    const points = buildCloudPoints(
      app.metadata,
      app.projection,
      AREA_ID,
      view.ring,
      chooseCloudLevel(app.metadata, view.ring),
    );
    points.catch(() => {
      if (app.preparedPoints?.points === points) {
        app.preparedPoints = null;
      }
    });
    app.preparedPoints = { key: view.key, points };
  }
  return app.preparedPoints.points;
}

/**
 * Mark each point with a bit for every part of the selection that holds it.
 *
 * Polygon i sets bit i, the clicked pixels set CELLS_BIT and class j sets the bit after
 * CELLS_BIT plus j.
 */
function findSelectionBits(app: App, points: CloudPoints): Uint16Array {
  const bits = new Uint16Array(points.count);
  const ringBounds = app.polygons.map((ring) => getRingBounds([ring]));
  // Look the clicked cells up by level, column and row
  const cellKeys = new Set(
    app.cells.map(({ level, col, row }) => `${level}/${col}/${row}`),
  );
  const cellLevels = [...new Set(app.cells.map(({ level }) => level))];
  for (let point = 0; point < points.count; point++) {
    const place: [number, number] = [
      points.positions[3 * point],
      points.positions[3 * point + 1],
    ];
    app.polygons.forEach((ring, i) => {
      const [left, bottom, right, top] = ringBounds[i];
      if (
        place[0] >= left &&
        place[0] <= right &&
        place[1] >= bottom &&
        place[1] <= top &&
        isInsideRing(place, ring)
      ) {
        bits[point] |= 1 << i;
      }
    });
    // A point lies in a clicked cell when the cell of its level holds its centre
    const isInCell = cellLevels.some((level) => {
      const cell = findPixel(app.metadata, level, place);
      return cell !== null && cellKeys.has(`${level}/${cell[0]}/${cell[1]}`);
    });
    if (isInCell) {
      bits[point] |= 1 << CELLS_BIT;
    }
    app.classes.forEach(({ scores }, j) => {
      if (
        getSimilarity(
          scores.scores,
          app.metadata,
          points.codes[2 * point],
          points.codes[2 * point + 1],
          points.inverseLengths[point],
        ) >= scores.threshold
      ) {
        bits[point] |= 1 << (CELLS_BIT + 1 + j);
      }
    });
  }
  return bits;
}

/** Mark the points that polygons or clicked pixels hold, which glow white. */
function findSelectedPoints(selectionBits: Uint16Array): Float32Array {
  const groundBits = (1 << (CELLS_BIT + 1)) - 1;
  return Float32Array.from(selectionBits, (bits) =>
    (bits & groundBits) > 0 ? 1 : 0,
  );
}

function rebuildCloudData(cloud: Cloud): void {
  cloud.data = buildCloudData(cloud.points, cloud.selected, cloud.pointClasses);
}

export function updateCloudMarks(app: App): void {
  const { cloud } = app;
  if (!cloud) {
    return;
  }
  cloud.selectionBits = findSelectionBits(app, cloud.points);
  cloud.selected = findSelectedPoints(cloud.selectionBits);
  rebuildCloudData(cloud);
  animate(app);
}

function drawTransitionRandoms(): Pick<Transition, "seed" | "swipe"> {
  const angle = Math.random() * 2 * Math.PI;
  return {
    seed: [Math.random(), Math.random(), Math.random(), Math.random()],
    swipe: [
      Math.cos(angle) * 0.7,
      Math.sin(angle) * 0.7,
      0.4 + Math.random() * 0.5,
    ],
  };
}

function getQuery(app: App): number[] | null {
  return app.search?.query ?? null;
}

/** Stretch a cloud's similarity axis over the range of the search it follows. */
function stretchToSearch(
  app: App,
  result: CloudResult,
  query: number[] | null,
): CloudResult {
  return app.search && app.search.query === query
    ? stretchSimilarityAxis(result, getRamp(app.search.table))
    : result;
}

function showCloud(app: App): void {
  const { gpu } = app;
  if (!gpu || app.cloud || app.transition) {
    return;
  }
  const points = prepareCloudPoints(app);
  const view = getCloudView(app);
  if (!points || !view) {
    app.onError(TEXT.outsideView);
    return;
  }
  const query = getQuery(app);
  const viewPolygons = buildSelectionPolygons([view.ring], app.metadata);
  const positionsRequest = fetchCloud(
    AREA_ID,
    viewPolygons,
    query,
    app.metadata,
  );
  const request = ++app.latestCloud;
  const now = clock();
  app.mapCamera = app.scene.getCamera();
  const started: Transition = {
    kind: "toCloud",
    start: now,
    cameraStart: Number.POSITIVE_INFINITY,
    cameraDuration: TRANSITION_SETTLE_S,
    fromCamera: app.mapCamera,
    toCamera: areaViewState(app.rasterBounds, CLOUD_ROTATION_X),
    burstStart: null,
    settleStart: null,
    settleDuration: TRANSITION_SETTLE_S,
    startCloud: false,
    endCloud: true,
    startTexture: null,
    endTexture: null,
    startCentre: [0, 0, 0],
    endCentre: [0, 0, 0],
    ...drawTransitionRandoms(),
  };
  app.transition = started;
  app.hoveredPoint = -1;
  app.view = "cloud";
  app.inspection = null;
  app.loading = "cloud";
  if (app.tool === "polygon") {
    app.tool = "inspect";
    app.draft = null;
  }
  app.onChange();
  animate(app);
  let positions: CloudResult | null = null;
  const settleWhenReady = () => {
    const { cloud } = app;
    if (app.transition !== started || !positions || !cloud) {
      return;
    }
    const texture = createPositionTexture(gpu.device, positions.positions);
    cloud.positions = positions;
    cloud.positionTexture = texture;
    started.endTexture = texture;
    started.endCentre = positions.centre;
    started.settleStart = Math.max(
      clock(),
      (started.burstStart ?? clock()) + TRANSITION_MIN_FLOAT_S,
    );
    started.cameraStart = started.settleStart;
    app.loading = null;
    refreshClasses(app);
    app.onChange();
  };
  points
    .then((result) => {
      if (request !== app.latestCloud || app.transition !== started) {
        return;
      }
      const selectionBits = findSelectionBits(app, result);
      const selected = findSelectedPoints(selectionBits);
      const pointClasses = new Uint8Array(2 * result.count).fill(NO_CLASS);
      app.cloud = {
        data: buildCloudData(result, selected, pointClasses),
        points: result,
        pixelSize:
          app.metadata.pixel_size_m *
          2 ** chooseCloudLevel(app.metadata, view.ring),
        view: viewPolygons,
        viewRing: view.ring,
        query,
        positions: null,
        positionTexture: null,
        selectionBits,
        selected,
        pointClasses,
        classShares: new Float64Array(MAX_SHOWN_CLASSES),
        classKey: null,
        shownClasses: [],
        classPlaces: null,
      };
      started.burstStart = clock();
      refreshClasses(app);
      settleWhenReady();
      app.onChange();
      animate(app);
    })
    .catch((error: unknown) => failCloud(app, request, started, error));
  positionsRequest
    .then((result) => {
      if (request === app.latestCloud) {
        positions = stretchToSearch(app, result, query);
        settleWhenReady();
      }
    })
    .catch((error: unknown) => failCloud(app, request, started, error));
}

function failCloud(
  app: App,
  request: number,
  failed: Transition,
  error: unknown,
): void {
  if (request !== app.latestCloud || app.transition !== failed) {
    return;
  }
  app.onError(
    `${TEXT.cloudFailed} ${error instanceof Error ? error.message : error}`,
  );
  app.loading = null;
  reverseToMap(app);
}

function reverseToMap(app: App): void {
  const { transition, mapCamera } = app;
  if (!transition || !mapCamera) {
    return;
  }
  const now = clock();
  app.latestCloud++;
  transition.kind = "reverse";
  transition.endCloud = false;
  transition.endTexture = null;
  transition.settleStart =
    transition.burstStart === null
      ? now
      : Math.max(now, transition.burstStart + TRANSITION_MIN_FLOAT_S);
  transition.fromCamera = app.scene.getCamera();
  transition.toCamera = mapCamera;
  transition.cameraStart = transition.settleStart;
  leaveCloud(app);
}

function leaveCloud(app: App): void {
  app.view = "map";
  app.inspection = null;
  app.onChange();
  animate(app);
}

function showMap(app: App): void {
  const { cloud, mapCamera } = app;
  if (!cloud || !mapCamera) {
    leaveCloud(app);
    return;
  }
  const now = clock();
  app.latestCloud++;
  app.loading = null;
  app.transition = {
    kind: "return",
    start: now,
    cameraStart: now,
    cameraDuration: TRANSITION_RETURN_S,
    fromCamera: app.scene.getCamera(),
    toCamera: mapCamera,
    burstStart: now,
    settleStart: now,
    settleDuration: TRANSITION_RETURN_S,
    startCloud: true,
    endCloud: false,
    startTexture: cloud.positionTexture,
    endTexture: null,
    startCentre: cloud.positions?.centre ?? [0, 0, 0],
    endCentre: [0, 0, 0],
    ...drawTransitionRandoms(),
  };
  app.hoveredPoint = -1;
  app.hoveredClass = null;
  const mapViewport = app.scene.makeViewport(mapCamera);
  if (mapViewport) {
    setMapViewport(app, mapViewport);
    loadTiles(app);
  }
  leaveCloud(app);
}

export function finishTransition(app: App): void {
  const finished = app.transition;
  if (!finished) {
    return;
  }
  app.transition = null;
  if (finished.kind === "replace") {
    retire(app, finished.startTexture);
  } else {
    app.scene.setCamera(finished.toCamera);
  }
  if (!finished.endCloud) {
    retire(app, app.cloud?.positionTexture);
    app.cloud = null;
    if (app.mapCamera) {
      app.scene.setCamera(app.mapCamera);
    }
  }
  app.onChange();
  app.draw();
  const next = app.pendingView;
  app.pendingView = null;
  if (next && next !== app.view) {
    pickView(app, next);
  } else if (app.cloud && app.cloud.query !== getQuery(app)) {
    refreshCloud(app);
  }
}

export function pickView(app: App, view: ViewMode): void {
  const { transition } = app;
  if (view === app.view && !transition) {
    return;
  }
  if (transition) {
    if (
      transition.kind === "toCloud" &&
      transition.settleStart === null &&
      view === "map"
    ) {
      reverseToMap(app);
    } else {
      app.pendingView = view;
    }
    return;
  }
  if (view === "cloud") {
    showCloud(app);
  } else {
    showMap(app);
  }
}

export function refreshCloud(app: App): void {
  const { cloud, gpu } = app;
  if (!cloud || !gpu || app.transition) {
    return;
  }
  const query = getQuery(app);
  const request = ++app.latestCloud;
  app.loading = "cloud";
  app.onChange();
  fetchCloud(AREA_ID, cloud.view, query, app.metadata)
    .then((response) => {
      if (request !== app.latestCloud || app.cloud !== cloud) {
        return;
      }
      const result = stretchToSearch(app, response, query);
      app.loading = null;
      if (query !== cloud.query && !app.transition) {
        const texture = createPositionTexture(gpu.device, result.positions);
        const now = clock();
        const camera = app.scene.getCamera();
        app.transition = {
          kind: "replace",
          start: now,
          cameraStart: now,
          cameraDuration: TRANSITION_SETTLE_S,
          fromCamera: camera,
          toCamera: camera,
          burstStart: null,
          settleStart: now,
          settleDuration: TRANSITION_SETTLE_S,
          startCloud: true,
          endCloud: true,
          startTexture: cloud.positionTexture,
          endTexture: texture,
          startCentre: cloud.positions?.centre ?? result.centre,
          endCentre: result.centre,
          ...drawTransitionRandoms(),
        };
        cloud.positionTexture = texture;
        cloud.query = query;
        app.hoveredPoint = -1;
      }
      cloud.positions = result;
      refreshClasses(app);
      app.onChange();
      animate(app);
    })
    .catch((error: unknown) => {
      if (request === app.latestCloud) {
        app.loading = null;
        app.onError(
          `${TEXT.cloudFailed} ${error instanceof Error ? error.message : error}`,
        );
      }
    });
}

export function describeTransition(app: App, now: number): TransitionState {
  const transition = app.transition;
  if (!transition) {
    return {
      settle: 1,
      burst: 0,
      swirl: 0,
      mapOpacity: app.cloud ? 0 : 1,
      coverOpacity: 0,
      pointOpacity: 1,
      axesOpacity: 1,
      colorMix: 1,
    };
  }
  const settle =
    transition.settleStart === null
      ? 0
      : easeInOut(
          clamp01((now - transition.settleStart) / transition.settleDuration),
        );
  if (transition.kind === "replace") {
    return {
      settle,
      burst: 0,
      swirl: 0,
      mapOpacity: 0,
      coverOpacity: 0,
      pointOpacity: 1,
      axesOpacity: 1,
      colorMix: 1,
    };
  }
  if (transition.kind === "return") {
    const t = clamp01((now - transition.start) / transition.settleDuration);
    const landing = easeInOut(clamp01(t / 0.8));
    const arc = Math.sin(Math.PI * landing);
    return {
      settle: landing,
      burst: 0.45 * arc,
      swirl: 0.6 * arc,
      mapOpacity: smoothstep(0.3, 0.75, t),
      // The map beyond the cloud's view appears once the camera sees only the view
      coverOpacity: 1 - smoothstep(TRANSITION_REVEAL_FROM, 1, t),
      pointOpacity: 1 - smoothstep(0.7, 0.95, t),
      axesOpacity: 1 - smoothstep(0, 0.25, t),
      colorMix: 1 - landing,
    };
  }
  const age =
    transition.burstStart === null
      ? 0
      : Math.max(now - transition.burstStart, 0);
  const burst =
    (1 - Math.exp(-age / 0.09)) *
    (1 - 0.45 * clamp01((age - 0.25) / 0.9)) *
    (1 - settle);
  const swirl = (1 - Math.exp(-age / 0.5)) * (1 - settle);
  const fadingOut =
    transition.burstStart === null ? 1 : 1 - clamp01(age / MAP_FADE_S);
  const fadingIn =
    transition.kind === "toCloud" ? 0 : smoothstep(0.45, 0.9, settle);
  return {
    settle,
    burst,
    swirl,
    mapOpacity: Math.max(fadingOut, fadingIn),
    coverOpacity: 0,
    pointOpacity: transition.endCloud ? 1 : 1 - smoothstep(0.82, 1, settle),
    axesOpacity: transition.endCloud ? settle : 1 - settle,
    colorMix:
      Number(transition.startCloud) +
      (Number(transition.endCloud) - Number(transition.startCloud)) * settle,
  };
}

function getAxisX(app: App, similarity: number): number | null {
  const positions = app.cloud?.positions;
  if (!positions || positions.similarityUnit === null) {
    return null;
  }
  // A stretched axis runs from the slider's 100 % at -1 to its 0 % at 1
  if (positions.axisRamp) {
    const [bottom, top] = positions.axisRamp;
    return 1 - (2 * (similarity - bottom)) / (top - bottom);
  }
  return similarity / positions.similarityUnit - positions.centre[0];
}

function followsSearch(app: App): boolean {
  return (
    app.search !== null &&
    app.cloud?.query === app.search.query &&
    app.cloud.positions?.similarityUnit !== null
  );
}

function listAxisTicks(app: App) {
  if (!app.search || !followsSearch(app)) {
    return [];
  }
  const [bottom, top] = getRamp(app.search.table);
  const ticks = [];
  for (let percent = 0; percent <= 100; percent += CLOUD_TICK_PERCENT_STEP) {
    const x = getAxisX(app, bottom + (percent / 100) * (top - bottom));
    if (x !== null && Math.abs(x) <= 1) {
      ticks.push({
        x: x * app.cloudHalfWidth,
        label: formatPercent(percent, 0),
      });
    }
  }
  return ticks;
}

export type CloudLabel = {
  key: string;
  x: number;
  y: number;
  setName: string;
  text: string;
  color: Rgb;
  size: number;
  layer: number;
  dimmed: boolean;
};

/** Return the colour of a class slot, which only the Classes overlay shows. */
function getClassColor(app: App, slot: number): Rgb {
  return app.overlay === "classes"
    ? CLASS_COLORS[slot]
    : CLOUD_AXIS_LABEL_COLOR;
}

/**
 * List a label for each shown class, at the class's mean.
 *
 * A label grows with the share of the points that favour its class, and a label of a
 * smaller share lies on top. The label of a class that no point favours is dimmed.
 */
export function listCloudLabels(app: App): CloudLabel[] {
  const { cloud } = app;
  const viewport = app.scene.makeViewport(app.scene.getCamera());
  if (!cloud?.positions || app.transition || !viewport) {
    return [];
  }
  const { classShares } = cloud;
  const largestShare = Math.max(...classShares);
  const places = new Map(
    cloud.positions.classes.map(({ key, position }) => [key, position]),
  );
  // Label every shown class, the largest share first
  const labelled = [...cloud.shownClasses].sort(
    (a, b) => classShares[b.slot] - classShares[a.slot],
  );
  return labelled.flatMap(({ key, slot }, rank) => {
    const place = places.get(key);
    if (!place) {
      return [];
    }
    const labelClass = getLabelClass(app, key);
    const [x, y] = viewport.project(
      place.map((value) => value * app.cloudHalfWidth),
    );
    // Grow the label's area with its class's share, up to the largest share
    const growth =
      largestShare > 0 ? Math.sqrt(classShares[slot] / largestShare) : 0;
    return [
      {
        key,
        x,
        y,
        setName: getSetName(app, labelClass),
        text: labelClass.name,
        color: getClassColor(app, slot),
        size:
          CLOUD_LABEL_MIN_SIZE_PX +
          growth * (CLOUD_LABEL_MAX_SIZE_PX - CLOUD_LABEL_MIN_SIZE_PX),
        layer: rank + 1,
        dimmed: classShares[slot] === 0,
      },
    ];
  });
}

function getQuantile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(share * (sorted.length - 1))];
}

function findClassPlaces(app: App, cloud: Cloud, key: string): Place[] {
  if (cloud.classPlaces?.key === key) {
    return cloud.classPlaces.places;
  }
  const slot = cloud.shownClasses.find((shown) => shown.key === key)?.slot;
  const points: number[] = [];
  for (let point = 0; point < cloud.points.count; point++) {
    if (cloud.pointClasses[2 * point] === slot) {
      points.push(point);
    }
  }
  const step = Math.ceil(points.length / CLOUD_HAZE_MAX_POINTS);
  const places = points
    .filter((_, i) => i % step === 0)
    .map((point) => getPointPlace(app, point))
    .filter((place) => place !== null);
  const centre = [0, 1, 2].map((axis) =>
    getQuantile(
      places.map((place) => place[axis]),
      0.5,
    ),
  );
  const distances = places.map((place) =>
    Math.hypot(...place.map((value, axis) => value - centre[axis])),
  );
  const limit = getQuantile(distances, CLOUD_HAZE_INLIER_SHARE);
  const inliers = places.filter((_, i) => distances[i] <= limit);
  cloud.classPlaces = { key, places: inliers };
  return inliers;
}

export function cloudSceneLayers(
  app: App,
  state: TransitionState,
  now: number,
): Layer[] {
  const { cloud, transition } = app;
  const cover =
    cloud && state.coverOpacity > 0
      ? [coverLayer(cloud.viewRing, app.rasterBounds, state.coverOpacity)]
      : [];
  if (
    !cloud ||
    (transition &&
      transition.burstStart === null &&
      transition.kind !== "replace")
  ) {
    return cover;
  }
  const camera = app.scene.getCamera();
  const fallback = cloud.positionTexture ?? app.gpu?.emptyPositions ?? null;
  const centre = cloud.positions?.centre ?? [0, 0, 0];
  const layers: Layer[] = [...cover];
  layers.push(
    ...cloudLayers(
      cloud.data,
      {
        ...getSearchProps(app, now),
        startPositionTexture: transition?.startTexture ?? fallback,
        endPositionTexture: transition?.endTexture ?? fallback,
        startCentre: transition?.startCentre ?? centre,
        endCentre: transition?.endCentre ?? centre,
        startCloud: transition ? transition.startCloud : true,
        endCloud: transition ? transition.endCloud : true,
        settle: state.settle,
        burst: TRANSITION_BURST_PX * state.burst,
        swirl: TRANSITION_SWIRL_PX * state.swirl,
        scatterSize: 2 ** -(camera.zoom as number),
        time: transition ? now - transition.start : 0,
        seed: transition?.seed ?? [0, 0, 0, 0],
        swipe: transition?.swipe ?? [0, 0, 1],
        colorMix: state.colorMix,
        halfWidth: app.cloudHalfWidth,
        pixelSize: cloud.pixelSize,
        halo: false,
      },
      state.pointOpacity,
      !transition,
    ),
  );
  const { positions } = cloud;
  if (!positions) {
    return layers;
  }
  layers.push(
    ...cloudAxesLayers(
      app.cloudHalfWidth,
      positions.explainedVariance,
      positions.similarityUnit !== null,
      state.axesOpacity,
    ),
  );
  if (followsSearch(app) && app.search) {
    layers.push(
      ...cloudTickLayers(
        listAxisTicks(app),
        app.cloudHalfWidth,
        state.axesOpacity,
      ),
    );
    const x = getAxisX(app, getThreshold(app.sliderPosition, app.search.table));
    if (x !== null) {
      layers.push(
        ...cloudPlaneLayers(
          x * app.cloudHalfWidth,
          app.cloudHalfWidth,
          getSearchProps(app, now).accentColor,
          state.axesOpacity,
        ),
      );
    }
  }
  if (!transition) {
    const hovered = cloud.shownClasses.find(
      (shown) => shown.key === app.hoveredClass,
    );
    if (hovered) {
      layers.push(
        classHazeLayer(
          findClassPlaces(app, cloud, hovered.key),
          getClassColor(app, hovered.slot),
          CLOUD_HAZE_RADIUS_SHARE * app.cloudHalfWidth,
        ),
      );
    }
    if (app.hoveredPoint >= 0) {
      layers.push(
        cloudHoverLayer(
          getCloudPlace(
            positions.positions,
            app.metadata.stage1_codes,
            cloud.points,
            app.hoveredPoint,
            positions.centre,
            app.cloudHalfWidth,
          ),
        ),
      );
    }
  }
  return layers;
}

/** Return the pixel that a cloud point stands for as a cell, at the cloud's level. */
export function findPointCell(app: App, point: number): Cell | null {
  const { cloud } = app;
  if (!cloud) {
    return null;
  }
  const { points } = cloud;
  const level = Math.round(
    Math.log2(cloud.pixelSize / app.metadata.pixel_size_m),
  );
  const cell = findPixel(app.metadata, level, [
    points.positions[3 * point],
    points.positions[3 * point + 1],
  ]);
  return cell
    ? {
        level,
        col: cell[0],
        row: cell[1],
        stage1Code: points.codes[2 * point],
        stage2Code: points.codes[2 * point + 1],
        inverseLength: points.inverseLengths[point],
      }
    : null;
}

export function getPointPlace(app: App, point: number): Place | null {
  const { cloud } = app;
  const positions = cloud?.positions;
  return cloud && positions
    ? getCloudPlace(
        positions.positions,
        app.metadata.stage1_codes,
        cloud.points,
        point,
        positions.centre,
        app.cloudHalfWidth,
      )
    : null;
}

function flyToCloudPlaces(app: App, places: Place[]): void {
  if (places.length === 0) {
    return;
  }
  const low = [0, 1, 2].map((axis) =>
    Math.min(...places.map((place) => place[axis])),
  );
  const high = [0, 1, 2].map((axis) =>
    Math.max(...places.map((place) => place[axis])),
  );
  const extent = Math.max(
    ...high.map((value, axis) => value - low[axis]),
    app.cloudHalfWidth * CLOUD_CLASS_MIN_EXTENT_SHARE,
  );
  const camera = app.scene.getCamera();
  const target: OrbitViewState = frameViewState(
    high.map((value, axis) => (value + low[axis]) / 2) as Place,
    extent,
    extent,
    FLIGHT_FILL_SHARE,
    { rotationX: camera.rotationX, rotationOrbit: camera.rotationOrbit },
  );
  flyTo(app, target, FLIGHT_S);
}

export function flyToCloudPoints(app: App, bit: number): void {
  const places: Place[] = [];
  app.cloud?.selectionBits.forEach((bits, point) => {
    const place = (bits & (1 << bit)) !== 0 ? getPointPlace(app, point) : null;
    if (place) {
      places.push(place);
    }
  });
  flyToCloudPlaces(app, places);
}

export function flyToCloudClass(app: App, key: string): void {
  const { cloud } = app;
  if (cloud && !app.transition) {
    flyToCloudPlaces(app, findClassPlaces(app, cloud, key));
  }
}

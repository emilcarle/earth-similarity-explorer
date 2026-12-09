import type {
  Layer,
  OrbitViewState,
  PickingInfo,
  Viewport,
} from "@deck.gl/core";
import type { Texture } from "@luma.gl/core";
import { clamp01, clock, easeInOut, getFade, smoothstep } from "../animation";
import { type CloudResult, fetchCloud } from "../data/api";
import { getClassProbability } from "../data/classes";
import { getViewRing, type Ring } from "../data/geometry";
import {
  buildCloudPoints,
  type CloudPoints,
  chooseCloudLevel,
} from "../data/points";
import { encodeInverseLength, getSimilarity } from "../data/scores";
import {
  findCell,
  type SelectionShape,
  toSelectionPolygons,
} from "../data/selection";
import { formatPoints, getSimilarityPosition } from "../data/slider";
import { runInWorker } from "../data/workers";
import {
  AREA_ID,
  CLOUD_AXIS_TICK_POINTS,
  CLOUD_LINE_MAX_POINTS,
  CLOUD_LINE_MIN_PROBABILITY,
  CLOUD_REFRESH_S,
  CLOUD_ROTATION_X,
  MAP_FADE_S,
  SLIDER_STEPS,
  TRANSITION_BURST_PX,
  TRANSITION_MIN_FLOAT_S,
  TRANSITION_RETURN_S,
  TRANSITION_SETTLE_S,
  TRANSITION_SWIRL_PX,
} from "../settings";
import { loadClassTables } from "../state/classScores";
import { toggleCell } from "../state/selection";
import { describeError, showToast, store } from "../state/store";
import type { HoveredPixel } from "../state/tooltip";
import { OVERLAY_ACCENTS } from "../theme/colors";
import { text } from "../theme/text";
import { areaViewState, getViewCorners, interpolateCamera } from "./camera";
import type { SceneContext } from "./context";
import { createPositionTexture, getCloudPlace } from "./layers/cloud";
import {
  buildCloudData,
  type ClassLine,
  type CloudData,
  type CloudLabel,
  cloudAxesLayers,
  cloudHoverLayer,
  cloudLabelsLayer,
  cloudLinesLayer,
  cloudPlaneLayers,
  cloudPointsLayer,
  mergeLabels,
  type Place,
} from "./layers/cloudLayers";
import type { SearchProps } from "./searchTextures";
import type { OverlayUniforms } from "./shaders/overlay";

// The cloud of the pixels in view. A switch from the map bursts the pixels from where they
// are, lets them float while the API places them, and settles them in the cloud while the
// camera glides there. A switch back lifts them and lands them on their pixels. While the
// cloud is shown, a new search moves the points to their places on its similarity axis.

/** The camera, as the cloud reads and moves it. */
export type CameraControl = {
  get: () => OrbitViewState;
  set: (viewState: OrbitViewState) => void;
  makeViewport: (viewState: OrbitViewState) => Viewport | null;
};

/** The cloud's points and what the page knows about them. The positions arrive from the API after the points. */
type Cloud = {
  points: CloudPoints;
  data: CloudData;
  // 1 for each selected point, and each point's most probable class as two bytes
  selected: Float32Array;
  classes: Uint8Array;
  // The ground in view and the pyramid level its pixels were read at
  view: Ring;
  level: number;
  positions: CloudResult | null;
  texture: Texture | null;
  // The query of the search that the cloud's first axis follows, or null for three
  // principal axes
  query: number[] | null;
  // The places the points glide from after a new search, while they move
  glide: { texture: Texture; centre: Place; start: number } | null;
};

/** A switch between the map and the cloud, timed in seconds on the page's clock. */
type Transition = {
  // Whether the switch goes to the cloud, and whether it returns from a settled cloud to
  // the map, on one timeline for both
  toCloud: boolean;
  returning: boolean;
  start: number;
  // The camera glides from one view state to another from cameraStart on, for
  // cameraDuration seconds. On the way to the cloud it waits (an infinite start) until
  // the points settle.
  cameraStart: number;
  cameraDuration: number;
  fromCamera: OrbitViewState;
  toCamera: OrbitViewState;
  // The points burst once they exist, and settle once their end places are known, for
  // settleDuration seconds
  burstStart: number | null;
  settleStart: number | null;
  settleDuration: number;
  // Whether the points start and end in the cloud
  startCloud: boolean;
  endCloud: boolean;
  // Random numbers that make this switch's burst and swirls its own
  seed: [number, number, number, number];
  swipe: [number, number, number];
};

/** What a switch looks like at a moment: how far the points have settled, the strength of their burst and swirls, the opacity of the map, of the points and of the axes, and how much of the cloud's colours the points take. */
export type TransitionState = {
  settle: number;
  burst: number;
  swirl: number;
  mapOpacity: number;
  pointOpacity: number;
  axesOpacity: number;
  colorMix: number;
};

/** Return four random numbers and a random direction that lifts away from the map, which make a switch's burst and swirls its own. */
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

/** Keep the cloud and move between it and the map. */
export function createCloud(
  context: SceneContext,
  camera: CameraControl,
  getMapViewport: () => Viewport | null,
) {
  const { metadata } = context.release;
  const { cloudHalfWidth, rasterBounds } = context;
  let cloud: Cloud | null = null;
  let transition: Transition | null = null;
  let mapCamera: OrbitViewState | null = null;
  // Every cloud request gets the next number, so a late answer to an older one is dropped
  let latestRequest = 0;
  // The points prepared for the latest view (also when the pointer reaches the cloud's
  // toggle), by the view they show
  let prepared: { key: string; points: Promise<CloudPoints> } | null = null;
  let hoveredPoint = -1;
  let hoveredLabel: string[] | null = null;
  let lines: ClassLine[] = [];
  let refreshTimer: number | undefined;

  /** Return the part of the area in the map's view, or null when the area is out of view. */
  const getView = (): Ring | null => {
    const viewport = getMapViewport();
    return viewport
      ? getViewRing(getViewCorners(viewport), rasterBounds)
      : null;
  };

  /** Return the points of the view, read again only when the view has changed. */
  const preparePoints = (view: Ring): Promise<CloudPoints> => {
    const key = JSON.stringify(view);
    if (prepared?.key !== key) {
      const points = buildCloudPoints(
        metadata,
        context.projection,
        AREA_ID,
        view,
        chooseCloudLevel(metadata, view),
      );
      // A failed read is read again next time
      points.catch(() => {
        if (prepared?.points === points) {
          prepared = null;
        }
      });
      prepared = { key, points };
    }
    return prepared.points;
  };

  /** Ask the API for the positions of the cloud of a view, following the latest search and labelled by the active classes. */
  const requestPositions = (view: Ring) => {
    const { search, activeClasses } = store.getState();
    const query = search?.query ?? null;
    return {
      query,
      positions: fetchCloud(
        AREA_ID,
        toSelectionPolygons([view], metadata),
        query,
        activeClasses,
        metadata,
      ),
    };
  };

  /** Tell the panels what the cloud holds, with the similarity positions of the cloud's ends on its first axis while it follows the latest search. */
  const describeCloud = () => {
    const positions = cloud?.positions;
    if (!cloud || !positions) {
      return;
    }
    const { search } = store.getState();
    const unit = positions.similarityUnit;
    store.setState({
      cloud: {
        pointCount: cloud.points.count,
        explainedVariance: positions.explainedVariance,
        similarityRange:
          unit !== null && search !== null && search.query === cloud.query
            ? [
                getSimilarityPosition(
                  (positions.centre[0] - 1) * unit,
                  search.slider,
                ),
                getSimilarityPosition(
                  (positions.centre[0] + 1) * unit,
                  search.slider,
                ),
              ]
            : null,
        classes: positions.classes,
      },
    });
  };

  /** Rebuild the points' data after their marks or classes changed, which uploads them to the GPU again. */
  const rebuildData = (shown: Cloud) => {
    shown.data = buildCloudData(shown.points, shown.selected, shown.classes);
    context.animate();
  };

  /** Mark the cloud's selected points in a worker. */
  const markPoints = (shown: Cloud, shape: SelectionShape) => {
    runInWorker("markPoints", {
      positions: shown.points.positions,
      codes: shown.points.codes,
      inverseLengths: shown.points.inverseLengths,
      level: shown.level,
      shape,
      metadata,
    })
      .then((selected) => {
        if (cloud === shown) {
          shown.selected = selected;
          rebuildData(shown);
        }
      })
      .catch(context.onError);
  };

  /** Find the cloud's points' most probable classes in a worker, with the class tables the workers hold. */
  const findClasses = (shown: Cloud) => {
    runInWorker("findPointClasses", {
      codes: shown.points.codes,
      inverseLengths: shown.points.inverseLengths,
    })
      .then((classes) => {
        if (cloud === shown) {
          shown.classes = classes;
          rebuildData(shown);
        }
      })
      .catch(context.onError);
  };

  /** Return from a cloud that failed to the map it left. */
  const fail = (request: number, error: unknown) => {
    if (request !== latestRequest) {
      return;
    }
    showToast(text.toasts.cloudFailed(describeError(error)));
    store.setState({ view: "map", cloudLoading: false });
    sync();
  };

  /** Switch from the map to the cloud at once: the points burst as soon as they are read and float while the API places them. Then they settle in the cloud while the camera glides to it. */
  const show = (shape: SelectionShape, classesActive: boolean) => {
    const view = getView();
    const device = context.device;
    if (!view || !device) {
      showToast(text.toasts.noCloudView);
      store.setState({ view: "map" });
      return;
    }
    const request = ++latestRequest;
    const points = preparePoints(view);
    const { query, positions } = requestPositions(view);
    const now = clock();
    mapCamera = camera.get();
    const started: Transition = {
      toCloud: true,
      returning: false,
      start: now,
      // The camera keeps the map's view while the points float over it, so they don't
      // shrink into a corner of the screen before they know where to go
      cameraStart: Number.POSITIVE_INFINITY,
      cameraDuration: TRANSITION_SETTLE_S,
      fromCamera: mapCamera,
      toCamera: areaViewState(rasterBounds, CLOUD_ROTATION_X),
      burstStart: null,
      settleStart: null,
      settleDuration: TRANSITION_SETTLE_S,
      startCloud: false,
      endCloud: true,
      ...drawTransitionRandoms(),
    };
    transition = started;
    hoveredPoint = -1;
    store.setState({ cloudLoading: true, transitioning: true });
    context.animate();
    /** Settle the points once both the points and their positions have arrived, after at least a short float. */
    const settleWhenReady = () => {
      if (transition !== started || !cloud?.positions) {
        return;
      }
      cloud.texture = createPositionTexture(device, cloud.positions.positions);
      started.settleStart = Math.max(
        clock(),
        (started.burstStart ?? clock()) + TRANSITION_MIN_FLOAT_S,
      );
      started.cameraStart = started.settleStart;
      store.setState({ cloudLoading: false });
      describeCloud();
    };
    // The points and the positions arrive on their own, and the switch moves on with each
    let arrived: CloudResult | null = null;
    points
      .then((read) => {
        if (request !== latestRequest || transition !== started) {
          return;
        }
        const level = chooseCloudLevel(metadata, view);
        const selected = new Float32Array(read.count);
        const classes = new Uint8Array(2 * read.count);
        cloud = {
          points: read,
          data: buildCloudData(read, selected, classes),
          selected,
          classes,
          view,
          level,
          positions: arrived,
          texture: null,
          query,
          glide: null,
        };
        markPoints(cloud, shape);
        if (classesActive) {
          findClasses(cloud);
        }
        started.burstStart = clock();
        settleWhenReady();
        context.animate();
      })
      .catch((error: unknown) => fail(request, error));
    positions
      .then((result) => {
        if (request !== latestRequest) {
          return;
        }
        arrived = result;
        if (cloud) {
          cloud.positions = result;
        }
        settleWhenReady();
      })
      .catch((error: unknown) => fail(request, error));
  };

  /** Turn a switch to the cloud whose points have not settled yet back to the map. */
  const reverseToMap = () => {
    if (!transition || !mapCamera) {
      return;
    }
    const now = clock();
    latestRequest++;
    transition.toCloud = false;
    transition.endCloud = false;
    transition.settleStart =
      transition.burstStart === null
        ? now
        : Math.max(now, transition.burstStart + TRANSITION_MIN_FLOAT_S);
    // The camera hasn't left the map yet, so it stays where it is
    transition.fromCamera = camera.get();
    transition.toCamera = mapCamera;
    transition.cameraStart = transition.settleStart;
    store.setState({ cloudLoading: false });
    context.animate();
  };

  /** Switch from the cloud to the map on one eased timeline: the camera glides back while the points lift, swirl and land on their pixels, the map fades in under them and they fade out. */
  const hide = () => {
    if (!cloud || !mapCamera) {
      return;
    }
    const now = clock();
    latestRequest++;
    transition = {
      toCloud: false,
      returning: true,
      start: now,
      cameraStart: now,
      cameraDuration: TRANSITION_RETURN_S,
      fromCamera: camera.get(),
      toCamera: mapCamera,
      burstStart: now,
      settleStart: now,
      settleDuration: TRANSITION_RETURN_S,
      startCloud: true,
      endCloud: false,
      ...drawTransitionRandoms(),
    };
    hoveredPoint = -1;
    hoveredLabel = null;
    lines = [];
    store.setState({ transitioning: true, cloudLoading: false });
    context.animate();
  };

  /** End a switch: the camera rests where it was going, and leaving the cloud frees it. Then a view picked during the switch is shown. */
  const finish = () => {
    const finished = transition;
    if (!finished) {
      return;
    }
    transition = null;
    camera.set(finished.toCamera);
    if (!finished.endCloud) {
      if (cloud) {
        context.retire(cloud.texture);
        context.retire(cloud.glide?.texture);
      }
      cloud = null;
      store.setState({ cloud: null });
    }
    store.setState({ transitioning: false });
    context.animate();
    sync();
  };

  /** Show the view the store asks for, turning a switch to the cloud back while its points still float, or after a switch in progress. */
  const sync = (shape?: SelectionShape, classesActive = false) => {
    const wanted = store.getState().view;
    if (transition) {
      if (
        wanted === "map" &&
        transition.toCloud &&
        transition.settleStart === null
      ) {
        reverseToMap();
      }
      return;
    }
    if (wanted === "cloud" && !cloud && shape) {
      show(shape, classesActive);
    } else if (wanted === "map" && cloud) {
      hide();
    }
  };

  /** Ask the API for the cloud's positions again, after a new search or other active classes, and move the points to their new places. */
  const refresh = () => {
    const shown = cloud;
    const device = context.device;
    if (!shown?.positions || transition || !device) {
      return;
    }
    const request = ++latestRequest;
    const { query, positions } = requestPositions(shown.view);
    const summary = store.getState().cloud;
    store.setState({
      cloudLoading: true,
      cloud: summary && { ...summary, similarityRange: null },
    });
    positions
      .then((result) => {
        if (request !== latestRequest || cloud !== shown || !shown.texture) {
          return;
        }
        // The points glide from their old places, whose texture is freed once they arrive
        const now = clock();
        context.retire(shown.glide?.texture);
        shown.glide = {
          texture: shown.texture,
          centre: shown.positions?.centre ?? [0, 0, 0],
          start: now,
        };
        shown.positions = result;
        shown.texture = createPositionTexture(device, result.positions);
        shown.query = query;
        lines = [];
        hoveredLabel = null;
        store.setState({ cloudLoading: false });
        describeCloud();
        context.animate(now + CLOUD_REFRESH_S);
      })
      .catch((error: unknown) => {
        if (request === latestRequest) {
          store.setState({ cloudLoading: false });
          showToast(text.toasts.cloudFailed(describeError(error)));
        }
      });
  };

  /** Return what the switch looks like now, or the cloud at rest. */
  const describe = (now: number): TransitionState => {
    if (!transition) {
      return {
        settle: 1,
        burst: 0,
        swirl: 0,
        mapOpacity: cloud ? 0 : 1,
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
    // Back from a settled cloud, the camera and the points share one timeline. The points
    // run a little ahead of the camera and land at 80 % of it, so they never spread thin
    // over an empty screen. They lift into a mild burst and swirl that peaks halfway and
    // is gone when they land. The map fades in under them from a third of the way, and
    // they fade out as they land.
    if (transition.returning) {
      const t = clamp01((now - transition.start) / transition.settleDuration);
      const landing = easeInOut(clamp01(t / 0.8));
      const arc = Math.sin(Math.PI * landing);
      return {
        settle: landing,
        burst: 0.45 * arc,
        swirl: 0.6 * arc,
        mapOpacity: smoothstep(0.3, 0.75, t),
        pointOpacity: 1 - smoothstep(0.7, 0.95, t),
        axesOpacity: 1 - smoothstep(0, 0.25, t),
        colorMix: 1 - landing,
      };
    }
    const age =
      transition.burstStart === null
        ? 0
        : Math.max(now - transition.burstStart, 0);
    // The burst rises at once, peaks within a quarter second and eases to half its
    // strength while the points float. The swirls grow more slowly. Both fade as the
    // points settle.
    const burst =
      (1 - Math.exp(-age / 0.09)) *
      (1 - 0.45 * clamp01((age - 0.25) / 0.9)) *
      (1 - settle);
    const swirl = (1 - Math.exp(-age / 0.5)) * (1 - settle);
    // Leaving the map, the map fades as the points burst. A switch turned back on its way
    // fades the map in under the arriving points, which then fade out.
    const fadingOut =
      transition.burstStart === null ? 1 : 1 - clamp01(age / MAP_FADE_S);
    const fadingIn = transition.toCloud ? 0 : smoothstep(0.45, 0.9, settle);
    return {
      settle,
      burst,
      swirl,
      mapOpacity: Math.max(fadingOut, fadingIn),
      pointOpacity: transition.endCloud ? 1 : 1 - smoothstep(0.82, 1, settle),
      axesOpacity: transition.endCloud ? settle : 1 - settle,
      colorMix:
        Number(transition.startCloud) +
        (Number(transition.endCloud) - Number(transition.startCloud)) * settle,
    };
  };

  /** Return a point's place in the cloud in scene metres. */
  const getPointPlace = (shown: Cloud, positions: CloudResult, point: number) =>
    getCloudPlace(
      positions.positions,
      metadata.stage1_codes,
      [shown.points.codes[2 * point], shown.points.codes[2 * point + 1]],
      shown.points.inverseLengths[point],
      positions.centre,
      [
        shown.points.stackOffsets[3 * point],
        shown.points.stackOffsets[3 * point + 1],
        shown.points.stackOffsets[3 * point + 2],
      ],
      cloudHalfWidth,
    );

  /** Return the class labels of the cloud, the largest share first, those whose boxes would overlap on the screen joined into one. */
  const placeLabels = (positions: CloudResult): CloudLabel[] => {
    const viewport = camera.makeViewport(camera.get());
    const { release } = context;
    return mergeLabels(
      positions.classes.map((cloudClass) => {
        // The API places a class's mean like a pixel, around the cloud's centre
        const place = cloudClass.position.map(
          (value) => value * cloudHalfWidth,
        ) as Place;
        const [x, y] = viewport?.project(place) ?? [0, 0];
        const classId = release.classIds.get(cloudClass.key) ?? 0;
        return {
          key: cloudClass.key,
          name: release.labels.classes[classId].name,
          place,
          screen: [x, y],
        };
      }),
    );
  };

  /** Draw lines from a hovered label to the points that belong to its classes with at least CLOUD_LINE_MIN_PROBABILITY, at most CLOUD_LINE_MAX_POINTS of them. */
  const drawLines = async (label: CloudLabel) => {
    const shown = cloud;
    const positions = shown?.positions;
    if (!shown || !positions) {
      return;
    }
    const tables = await loadClassTables(label.keys);
    if (cloud !== shown || hoveredLabel?.[0] !== label.keys[0]) {
      return;
    }
    // Find each point's highest probability among the label's classes
    const { points } = shown;
    const candidates: { point: number; probability: number }[] = [];
    for (let point = 0; point < points.count; point++) {
      let probability = 0;
      for (const table of tables) {
        probability = Math.max(
          probability,
          getClassProbability(
            table,
            points.codes[2 * point],
            points.codes[2 * point + 1],
            points.inverseLengths[point],
          ),
        );
      }
      if (probability >= CLOUD_LINE_MIN_PROBABILITY) {
        candidates.push({ point, probability });
      }
    }
    // Every so many points, so the lines spread over all of the class's points
    const stride = Math.max(
      1,
      Math.ceil(candidates.length / CLOUD_LINE_MAX_POINTS),
    );
    lines = candidates
      .filter((_, i) => i % stride === 0)
      .map(({ point, probability }) => ({
        from: label.place,
        to: getPointPlace(shown, positions, point),
        probability,
      }));
    context.animate();
  };

  return {
    sync,
    refresh,
    describe,

    /** Return whether the cloud is shown or on its way, and whether a switch is running. */
    isShown: () => cloud !== null || transition !== null,
    isMoving: () => transition !== null,

    /** Start reading the cloud's points of the map's view, so they are often ready when the cloud is asked for. */
    prepare(): void {
      const view = getView();
      if (view && !cloud && !transition) {
        preparePoints(view).catch(() => {});
      }
    },

    /** Mark the selected points again after a change of the selection. */
    updateMarks(shape: SelectionShape): void {
      if (cloud) {
        markPoints(cloud, shape);
      }
    },

    /** Find the points' classes again with the class tables the workers hold, or forget them when no classes are shown. */
    updateClasses(classesActive: boolean): void {
      if (!cloud) {
        return;
      }
      if (classesActive) {
        findClasses(cloud);
      } else {
        cloud.classes = new Uint8Array(2 * cloud.points.count);
        rebuildData(cloud);
      }
    },

    /** Ask for the cloud's labels again after a change of the active classes, once the changes have stopped for a moment. */
    relabel(): void {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(refresh, 400);
    },

    /** Move the camera along the switch, end the switch once everything has arrived, and free the glide's old places once the points have arrived. */
    step(now: number): boolean {
      if (cloud?.glide && now - cloud.glide.start > CLOUD_REFRESH_S) {
        context.retire(cloud.glide.texture);
        cloud.glide = null;
      }
      if (!transition) {
        return false;
      }
      const cameraT = easeInOut(
        clamp01((now - transition.cameraStart) / transition.cameraDuration),
      );
      camera.set(
        interpolateCamera(transition.fromCamera, transition.toCamera, cameraT),
      );
      if (
        transition.settleStart !== null &&
        now - transition.settleStart >= transition.settleDuration &&
        cameraT >= 1
      ) {
        finish();
      }
      return true;
    },

    /** Return the cloud's layers at the switch's state, or at rest. */
    getLayers(
      state: TransitionState,
      search: SearchProps,
      overlayProps: OverlayUniforms,
      grey: number,
      now: number,
    ): Layer[] {
      const shown = cloud;
      const placeholders = context.placeholders;
      // The points appear once they exist, and only burst on the map once the switch begins
      if (
        !shown ||
        !placeholders ||
        (transition && transition.burstStart === null)
      ) {
        return [];
      }
      const { positions } = shown;
      const glide = shown.glide;
      const glideT = glide ? getFade(glide.start, CLOUD_REFRESH_S, now) : 1;
      const fallback = shown.texture ?? placeholders.positions;
      const centre = positions?.centre ?? [0, 0, 0];
      const props = {
        release: metadata,
        ...search,
        overlayProps,
        grey,
        startPositionTexture: glide?.texture ?? fallback,
        endPositionTexture: fallback,
        startCentre: glide?.centre ?? centre,
        endCentre: centre,
        startCloud: transition ? transition.startCloud : true,
        endCloud: transition ? transition.endCloud : true,
        settle: glide ? glideT : state.settle,
        burst: TRANSITION_BURST_PX * state.burst,
        swirl: TRANSITION_SWIRL_PX * state.swirl,
        // At zoom 0 one screen pixel is one metre, and each zoom step halves it
        scatterSize: 2 ** -(camera.get().zoom as number),
        time: transition ? now - transition.start : 0,
        seed: transition?.seed ?? [0, 0, 0, 0],
        swipe: transition?.swipe ?? [0, 0, 1],
        colorMix: state.colorMix,
        halfWidth: cloudHalfWidth,
        pixelSize: metadata.pixel_size_m * 2 ** shown.level,
      } satisfies Omit<Parameters<typeof cloudPointsLayer>[1], "halo">;
      const layers: Layer[] = [
        cloudPointsLayer(
          shown.data,
          { ...props, halo: true },
          state.pointOpacity,
          false,
        ),
        cloudPointsLayer(
          shown.data,
          { ...props, halo: false },
          state.pointOpacity,
          !transition,
        ),
      ];
      if (!positions) {
        return layers;
      }
      // The first axis is the similarity when the cloud follows a search. The latest
      // search's slider places the plane and the ticks when it is the cloud's search.
      const { search: latest, sliderPosition, overlay } = store.getState();
      const unit = positions.similarityUnit;
      const axisLabels = positions.explainedVariance.map((share, i) =>
        unit !== null && i === 0
          ? text.cloud.similarityAxis
          : text.cloud.principalAxis(i + (unit !== null ? 0 : 1), share),
      );
      const followsSearch =
        unit !== null && latest !== null && latest.query === shown.query;
      /** Return where a similarity lies on the first axis in scene metres. */
      const toAxis = (similarity: number) =>
        (similarity / (unit ?? 1) - positions.centre[0]) * cloudHalfWidth;
      const ticks = followsSearch
        ? Array.from(
            { length: Math.floor(100 / CLOUD_AXIS_TICK_POINTS) + 1 },
            (_, i) => (i * CLOUD_AXIS_TICK_POINTS * SLIDER_STEPS) / 100,
          )
            .map((position) => ({
              place: [
                toAxis(latest.slider.thresholds[position]),
                0,
                0,
              ] as Place,
              label: formatPoints(position).replace(".0", ""),
            }))
            .filter(({ place }) => Math.abs(place[0]) <= cloudHalfWidth)
        : [];
      layers.push(
        ...cloudAxesLayers(
          cloudHalfWidth,
          axisLabels,
          ticks,
          state.axesOpacity,
        ),
      );
      if (followsSearch && !glide) {
        layers.push(
          ...cloudPlaneLayers(
            toAxis(latest.slider.thresholds[sliderPosition]),
            cloudHalfWidth,
            OVERLAY_ACCENTS[overlay],
            formatPoints(sliderPosition),
            state.axesOpacity,
          ),
        );
      }
      if (!transition) {
        if (lines.length > 0) {
          layers.push(cloudLinesLayer(lines));
        }
        layers.push(
          cloudLabelsLayer(placeLabels(positions), hoveredLabel, 1, true),
        );
        if (hoveredPoint >= 0 && !glide) {
          layers.push(
            cloudHoverLayer(getPointPlace(shown, positions, hoveredPoint)),
          );
        }
      }
      return layers;
    },

    /** Select the pixel of a clicked point at the cloud's level, or remove it when it is selected. */
    click(info: PickingInfo): void {
      const shown = cloud;
      if (
        !shown ||
        transition ||
        info.layer?.id !== "cloud" ||
        info.index < 0
      ) {
        return;
      }
      const { positions } = shown.points;
      const cell = findCell(metadata, shown.level, [
        positions[3 * info.index],
        positions[3 * info.index + 1],
      ]);
      if (cell !== null) {
        toggleCell(shown.level, cell);
      }
    },

    /** Follow the pointer over the points and the class labels. */
    hover(info: PickingInfo): void {
      const point =
        cloud && !transition && info.layer?.id === "cloud" ? info.index : -1;
      const label =
        cloud && !transition && info.layer?.id === "cloud-labels"
          ? (info.object as CloudLabel)
          : null;
      if (point !== hoveredPoint) {
        hoveredPoint = point;
        context.animate();
      }
      if (label?.keys[0] !== hoveredLabel?.[0]) {
        hoveredLabel = label?.keys ?? null;
        lines = [];
        if (label) {
          drawLines(label).catch(context.onError);
        }
        context.animate();
      }
    },

    /** Return the pixel of a cloud point, as the tooltips read it. */
    describePoint(point: number): HoveredPixel | null {
      const shown = cloud;
      if (!shown || point < 0 || point >= shown.points.count) {
        return null;
      }
      const { codes, inverseLengths } = shown.points;
      const stage1Code = codes[2 * point];
      const stage2Code = codes[2 * point + 1];
      const { search } = store.getState();
      return {
        packedId: (stage1Code << metadata.stage2_bits) | stage2Code,
        stage1Code,
        stage2Code,
        inverseLengthByte: encodeInverseLength(inverseLengths[point], metadata),
        similarity: search
          ? getSimilarity(
              stage1Code,
              stage2Code,
              inverseLengths[point],
              search.scores,
              metadata,
            )
          : null,
      };
    },

    /** Return the middle and the spread (scene metres) of the cloud's points that lie in a shape, or null when none does. */
    async findShapePlaces(
      shape: SelectionShape,
    ): Promise<{ centre: Place; radius: number } | null> {
      const shown = cloud;
      const positions = shown?.positions;
      if (!shown || !positions) {
        return null;
      }
      const inside = await runInWorker("markPoints", {
        positions: shown.points.positions,
        codes: shown.points.codes,
        inverseLengths: shown.points.inverseLengths,
        level: shown.level,
        shape,
        metadata,
      });
      const places: Place[] = [];
      inside.forEach((flag, point) => {
        if (flag > 0) {
          places.push(getPointPlace(shown, positions, point));
        }
      });
      if (places.length === 0) {
        return null;
      }
      const centre = [0, 1, 2].map(
        (axis) =>
          places.reduce((sum, place) => sum + place[axis], 0) / places.length,
      ) as Place;
      // The distance within which nine in ten of the points lie
      const distances = places
        .map((place) =>
          Math.hypot(...place.map((value, axis) => value - centre[axis])),
        )
        .sort((a, b) => a - b);
      return {
        centre,
        radius: Math.max(
          distances[Math.floor(0.9 * (distances.length - 1))],
          1,
        ),
      };
    },
  };
}

/** What createCloud returns. */
export type CloudState = ReturnType<typeof createCloud>;

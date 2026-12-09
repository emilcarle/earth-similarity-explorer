import {
  Deck,
  type Layer,
  OrbitView,
  type OrbitViewState,
} from "@deck.gl/core";
import type { Texture } from "@luma.gl/core";
import { clamp01, clock, easeInOut, getFade } from "../animation";
import { type Bounds, getRingBounds, getTopVertex } from "../data/geometry";
import { createProjection } from "../data/imagery";
import { getCellsBounds, type SelectionShape } from "../data/selection";
import {
  CLOUD_HALF_WIDTH_SHARE,
  OVERLAY_FADE_S,
  type Overlay,
  SLIDER_STEPS,
  ZOOM_FIT_SHARE,
  ZOOM_GLIDE_S,
} from "../settings";
import { loadClassTables } from "../state/classScores";
import { getSelectionShape } from "../state/selection";
import {
  type AppState,
  describeError,
  type ItemRef,
  type Release,
  showToast,
  store,
} from "../state/store";
import { text } from "../theme/text";
import {
  fitCloudViewState,
  fitMapViewState,
  interpolateCamera,
  mapViewState,
  sceneBounds,
} from "./camera";
import { type CameraControl, createCloud } from "./cloud";
import { createPlaceholders, type SceneContext } from "./context";
import { createMap } from "./map";
import { createMasks } from "./masks";
import { createPointer } from "./pointer";
import { createSearchTextures } from "./searchTextures";
import { getOverlayGrey, getOverlayNumber } from "./shaders/overlay";
import { createTileClasses } from "./tileClasses";

// The 3D scene: one deck.gl canvas for the map and the cloud, drawn outside React. It
// follows the store and draws a frame whenever something changes or moves.

/** Return whether an overlay shows the pixels' classes. */
function showsClasses(overlay: Overlay): boolean {
  return overlay === "classes" || overlay === "association";
}

/** The scene's actions that the page's panels call. */
export type SceneActions = {
  zoomToItem: (item: ItemRef) => void;
  prepareCloud: () => void;
};

/** Start the scene in a container element, and return the actions the panels call. */
export function startScene(
  release: Release,
  container: HTMLDivElement,
): SceneActions {
  const { metadata } = release;
  const rasterBounds = sceneBounds(metadata);

  // FRAME LOOP. Textures no longer shown wait until the next frame has replaced the layers
  // that still bind them, since deck.gl would otherwise draw with a freed texture.
  let retired: Texture[] = [];
  let frame = 0;
  let animateUntil = 0;
  const context: SceneContext = {
    release,
    projection: createProjection(metadata),
    rasterBounds,
    cloudHalfWidth:
      ((metadata.width * metadata.pixel_size_m) / 2) * CLOUD_HALF_WIDTH_SHARE,
    device: null,
    placeholders: null,
    retire: (texture) => {
      if (texture) {
        retired.push(texture);
        context.animate();
      }
    },
    animate: (until) => {
      animateUntil = Math.max(animateUntil, until ?? 0);
      if (frame === 0) {
        frame = requestAnimationFrame(tick);
      }
    },
    onError: (error) => showToast(describeError(error)),
  };

  // CAMERA. The camera's latest view state, which the viewports are built from, since
  // deck.gl updates its own only in its next frame. A glide moves it to an item.
  const view = new OrbitView({ orbitAxis: "Z", fovy: 30 });
  let viewState: OrbitViewState = mapViewState(rasterBounds);
  let glide: {
    from: OrbitViewState;
    to: OrbitViewState;
    start: number;
  } | null = null;
  const camera: CameraControl = {
    get: () => viewState,
    // A new initial view state moves deck.gl's camera there
    set: (newViewState) => {
      viewState = newViewState;
      deck.setProps({ initialViewState: newViewState });
      followCamera();
    },
    makeViewport: (cameraViewState) =>
      view.makeViewport({
        width: deck.width,
        height: deck.height,
        viewState: cameraViewState,
      }),
  };

  // PARTS. The map's tiles read the masks and classes, which read the map's loaded tiles.
  const searchTextures = createSearchTextures(context);
  const tileClasses = createTileClasses(context);
  const map = createMap(
    context,
    () => masks,
    () => tileClasses,
  );
  const masks = createMasks(context, (key) => map.getTile(key));
  const cloud = createCloud(context, camera, () => map.getViewport());

  // OVERLAY. A new overlay fades in over the one before it.
  let overlay: Overlay = store.getState().overlay;
  let previousOverlay: Overlay = overlay;
  let overlayStart = Number.NEGATIVE_INFINITY;
  // The active classes whose tables the workers hold, as one key
  let loadedClasses: string | null = null;

  const deck: Deck<OrbitView> = new Deck({
    parent: container,
    views: view,
    initialViewState: viewState,
    controller: false,
    // The GPU is ready, so the placeholders can be made and the tiles loaded
    onDeviceInitialized: (device) => {
      context.device = device;
      context.placeholders = createPlaceholders(device, context);
      map.loadTiles();
    },
    onLoad: () => followCamera(),
    onResize: () => followCamera(),
    onClick: (info) => cloud.click(info),
    onHover: (info) => cloud.hover(info),
    // deck.gl moves the camera after this call, and the layers set for the new viewport
    // are drawn in the same frame
    onViewStateChange: ({ viewState: newViewState }) => {
      viewState = newViewState as OrbitViewState;
      glide = null;
      followCamera();
    },
  });
  const pointer = createPointer(context, deck, map, cloud);

  /** Hand the map the viewport of the latest camera, unless the cloud is shown, whose camera orbits it. */
  function followCamera(): void {
    const viewport = camera.makeViewport(viewState);
    if (viewport && !cloud.isShown()) {
      map.setViewport(viewport);
    }
    render();
  }

  /** Step the animations, redraw, and ask for another frame while anything moves. */
  function tick(): void {
    frame = 0;
    const now = clock();
    let moving = cloud.step(now);
    if (glide) {
      const t = easeInOut(clamp01((now - glide.start) / ZOOM_GLIDE_S));
      camera.set(interpolateCamera(glide.from, glide.to, t));
      glide = t < 1 ? glide : null;
      moving = true;
    }
    searchTextures.step(now);
    // The textures retired before this redraw are free to go once it has set new layers
    const freed = retired;
    retired = [];
    render();
    for (const texture of freed) {
      texture.destroy();
    }
    if (moving || now < animateUntil || retired.length > 0) {
      context.animate();
    } else {
      map.evict();
    }
    pointer.applyControls();
  }

  /** Hand everything the scene shows to deck.gl: the map while it is visible and the cloud's points while they exist. */
  function render(): void {
    const placeholders = context.placeholders;
    if (!placeholders) {
      return;
    }
    const now = clock();
    const state = store.getState();
    const transition = cloud.describe(now);
    const search = searchTextures.getProps(state.sliderPosition, now);
    // The overlay's values, crossfading from the previous overlay
    const overlayFade = getFade(overlayStart, OVERLAY_FADE_S, now);
    const grey =
      getOverlayGrey(previousOverlay) +
      (getOverlayGrey(overlay) - getOverlayGrey(previousOverlay)) * overlayFade;
    const thresholds = state.search?.slider.thresholds;
    const overlayProps = {
      overlay: getOverlayNumber(overlay),
      previousOverlay: getOverlayNumber(previousOverlay),
      overlayFade,
      similarityLow: thresholds?.[0] ?? 0,
      similarityHigh: thresholds?.[SLIDER_STEPS] ?? 1,
      classesKnown: tileClasses.isActive() ? 1 : 0,
    };
    const layers: Layer[] = [];
    if (transition.mapOpacity > 0) {
      layers.push(
        ...map.getLayers(
          {
            release: metadata,
            ...search,
            emptyMask: placeholders.mask,
            emptyClasses: placeholders.classes,
            edgeTexture: placeholders.edge,
            overlayProps,
          },
          state.polygons.map(({ ring }) => ring),
          transition.mapOpacity,
          grey,
          now,
        ),
        ...pointer.getLayers(),
      );
    }
    layers.push(
      ...cloud.getLayers(transition, search, overlayProps, grey, now),
    );
    deck.setProps({ layers });
    placePolygonLabels();
  }

  /** Label the drawn polygons on the map with their numbers, at their top vertex, or none in the cloud. */
  function placePolygonLabels(): void {
    const { polygons, polygonLabels } = store.getState();
    const viewport = camera.makeViewport(viewState);
    const labels =
      cloud.isShown() || !viewport
        ? []
        : polygons.map(({ id, ring }, i) => {
            const [x, y] = viewport.project([...getTopVertex(ring), 0]);
            return { id, number: i + 1, x, y };
          });
    // Only a real change reaches the store, which renders the labels again
    if (JSON.stringify(labels) !== JSON.stringify(polygonLabels)) {
      store.setState({ polygonLabels: labels });
    }
  }

  /** Load the tables of the active classes for the overlays that show classes, and hand them to the workers. */
  function syncClasses(state: AppState): void {
    const needed = showsClasses(state.overlay);
    tileClasses.setNeeded(needed);
    const key = state.activeClasses.join();
    if (!needed || key === loadedClasses) {
      return;
    }
    loadedClasses = key;
    loadClassTables(state.activeClasses)
      .then((tables) => {
        if (loadedClasses === key) {
          tileClasses.setTables(tables);
          cloud.updateClasses(true);
        }
      })
      .catch((error: unknown) => {
        loadedClasses = null;
        showToast(text.toasts.classesFailed(describeError(error)));
      });
  }

  /** Follow the store: draw a new search, selection, overlay, view or slider position. */
  store.subscribe((state, previous) => {
    if (state.search !== previous.search) {
      // The previous search fades out as it looked at its slider position
      const latestThreshold =
        previous.search?.slider.thresholds[previous.sliderPosition] ??
        Number.POSITIVE_INFINITY;
      searchTextures.update(state.search, latestThreshold);
      cloud.refresh();
    }
    if (
      state.polygons !== previous.polygons ||
      state.cells !== previous.cells ||
      state.similar !== previous.similar ||
      state.classParts !== previous.classParts
    ) {
      masks.update(state, previous);
      cloud.updateMarks(getSelectionShape(state));
    }
    if (state.overlay !== previous.overlay) {
      previousOverlay = overlay;
      overlay = state.overlay;
      overlayStart = clock();
      context.animate(overlayStart + OVERLAY_FADE_S);
    }
    if (
      state.overlay !== previous.overlay ||
      state.activeClasses !== previous.activeClasses
    ) {
      syncClasses(state);
      if (state.activeClasses !== previous.activeClasses) {
        cloud.relabel();
      }
    }
    if (state.view !== previous.view) {
      if (state.view === "map") {
        map.loadTiles();
      }
      cloud.sync(getSelectionShape(state), tileClasses.isActive());
    }
    if (
      state.sliderPosition !== previous.sliderPosition ||
      state.draft !== previous.draft ||
      state.tool !== previous.tool
    ) {
      context.animate();
    }
  });

  /** Return the rectangle a map zoom to a selection item fits into the window, at least a few hundred metres wide. */
  function getItemBounds(item: ItemRef): Bounds {
    const { polygons, cells } = store.getState();
    let bounds: Bounds | null = null;
    if (item.kind === "polygon") {
      const ring = polygons.find((polygon) => polygon.id === item.id)?.ring;
      bounds = ring ? getRingBounds([ring]) : null;
    } else if (item.kind === "pixels" && !store.getState().similar) {
      bounds = getCellsBounds(cells, metadata);
    }
    // Similar and class parts may lie anywhere, so the zoom shows the whole area
    if (!bounds) {
      return rasterBounds;
    }
    const [left, bottom, right, top] = bounds;
    const half = Math.max(right - left, top - bottom, 400) / 2;
    const [x, y] = [(left + right) / 2, (bottom + top) / 2];
    return [x - half, y - half, x + half, y + half];
  }

  /** Return the part of the selection that a selection item stands for. */
  function getItemShape(item: ItemRef): SelectionShape {
    const state = store.getState();
    if (item.kind === "polygon") {
      const ring = state.polygons.find(
        (polygon) => polygon.id === item.id,
      )?.ring;
      return { polygons: ring ? [ring] : [], cells: new Map(), highlights: [] };
    }
    if (item.kind === "pixels") {
      return {
        polygons: [],
        cells: state.cells,
        highlights: state.similar ? [state.similar] : [],
      };
    }
    const part = state.classParts.find(({ key }) => key === item.key);
    return { polygons: [], cells: new Map(), highlights: part ? [part] : [] };
  }

  return {
    /** Glide the camera to a selection item, on the map or among the cloud's points. */
    zoomToItem(item: ItemRef): void {
      if (cloud.isMoving()) {
        return;
      }
      if (!cloud.isShown()) {
        glide = {
          from: viewState,
          to: fitMapViewState(viewState, getItemBounds(item), ZOOM_FIT_SHARE),
          start: clock(),
        };
        context.animate();
        return;
      }
      cloud
        .findShapePlaces(getItemShape(item))
        .then((places) => {
          if (places) {
            glide = {
              from: viewState,
              to: fitCloudViewState(
                viewState,
                places.centre,
                places.radius,
                ZOOM_FIT_SHARE,
              ),
              start: clock(),
            };
            context.animate();
          }
        })
        .catch(context.onError);
    },

    /** Start reading the cloud's points, as when the pointer reaches the cloud's toggle. */
    prepareCloud: () => cloud.prepare(),
  };
}

import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/500.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/space-grotesk/600.css";
import "./style.css";
import { wakeApi } from "./api";
import {
  type App,
  animate,
  hasSelection,
  isOnMap,
  retire,
  type Tool,
} from "./app";
import { TileCache } from "./cache";
import { createPositionTexture } from "./cloud";
import { pickView, prepareCloudPoints } from "./cloudView";
import { createScoreTexture, createSelectionMask } from "./codes";
import {
  fillText,
  getElement,
  initAbout,
  initPressFeedback,
  showHint,
  showLoading,
  showSmallScreenNote,
  showToast,
  showUnavailableNote,
} from "./feedback";
import { draw, tick } from "./frame";
import {
  chooseBackdropZoom,
  createProjection,
  findImageryTiles,
  type ImageryTile,
} from "./imagery";
import { showTile, showViewport } from "./map";
import { initPanels, showPanels } from "./panels";
import { initPixelTooltip, showPixelTooltip } from "./pixelTooltip";
import {
  applyControls,
  createPointerHandlers,
  initPointer,
  setTool,
} from "./pointer";
import {
  fetchReleaseLabels,
  fetchReleaseMetadata,
  getClassesByKey,
  getSetNames,
  type ReleaseLabels,
  type ReleaseMetadata,
} from "./release";
import { createScene, type PointerHandlers, sceneBounds } from "./scene";
import {
  addClass,
  clearClasses,
  clearPolygons,
  clearSelection,
  removeClass,
  removePolygon,
  toggleActiveClass,
  zoomToClass,
  zoomToPolygon,
} from "./selected";
import {
  AREA_ID,
  CLOUD_AXIS_FONT,
  CLOUD_AXIS_LABEL_SIZE_PX,
  CLOUD_HALF_WIDTH_SHARE,
  DEFAULT_SLIDER_POSITION,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  type Overlay,
  SEARCH_HINT_S,
  SMALL_SCREEN_WIDTH_PX,
} from "./settings";
import { initSidebar, type SidebarHandlers, showSidebar } from "./sidebar";
import { TEXT } from "./text";
import { initThresholdSlider, showThresholdSlider } from "./thresholdSlider";
import { type CodeTile, getTileKey } from "./tiles";

let hintTimer: number | undefined;

function showHints(app: App): void {
  if (app.searchHint === "shown" && hintTimer === undefined) {
    hintTimer = window.setTimeout(() => {
      app.searchHint = "done";
      app.onChange();
    }, SEARCH_HINT_S * 1000);
  }
  const onMap = isOnMap(app);
  showHint(
    onMap && !hasSelection(app) && !app.draft && !app.search
      ? "start"
      : onMap && app.search && app.searchHint === "shown"
        ? "search"
        : null,
  );
}

function showTools(app: App): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#tools [data-tool]",
  )) {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.tool === app.tool),
    );
  }
  const polygon = getElement<HTMLButtonElement>("tool-polygon");
  polygon.disabled = app.view === "cloud";
  const tip = polygon.querySelector(".tip");
  if (tip) {
    tip.textContent =
      app.view === "cloud" ? TEXT.polygonCloudTip : TEXT.polygonTip;
  }
  getElement("dock").dataset.searched = String(app.search !== null);
}

function setOverlay(app: App, overlay: Overlay): void {
  if (overlay === "classes" && app.view !== "cloud") {
    return;
  }
  app.overlay = overlay;
  if (overlay !== "classes") {
    app.mapOverlay = overlay;
  }
  app.onChange();
  animate(app);
}

function createApp(metadata: ReleaseMetadata, labels: ReleaseLabels): App {
  const projection = createProjection(metadata);
  const rasterBounds = sceneBounds(metadata);
  const backdropZoom = chooseBackdropZoom(projection, rasterBounds);
  let app: App;
  const handlers: PointerHandlers = {
    onClick: (info) => pointerHandlers.onClick(info),
    onHover: (info) => pointerHandlers.onHover(info),
  };
  const scene = createScene(
    rasterBounds,
    (device) => {
      app.gpu = {
        device,
        neutralStage1: createScoreTexture(
          device,
          new Uint16Array(metadata.stage1_codes),
        ),
        neutralStage2: createScoreTexture(
          device,
          new Uint16Array(metadata.stage2_codes),
        ),
        emptyMask: createSelectionMask(device, new Uint8Array(1), 1, 1),
        emptyPositions: createPositionTexture(device, new Float32Array(3)),
      };
    },
    handlers,
    (viewport) => showViewport(app, viewport),
  );
  const onError = (error: unknown) =>
    showToast(error instanceof Error ? error.message : String(error));
  app = {
    metadata,
    labels,
    classesByKey: getClassesByKey(labels),
    setNames: getSetNames(labels),
    projection,
    rasterBounds,
    coarsestLevel: metadata.tiles.length - 1,
    releaseTiles: new Set(
      metadata.tiles.flatMap((tiles, level) =>
        tiles.map(([col, row]) => getTileKey(level, col, row)),
      ),
    ),
    backdropZoom,
    backdropTiles: findImageryTiles(
      projection,
      rasterBounds,
      rasterBounds,
      backdropZoom,
    ),
    cloudHalfWidth:
      ((metadata.width * metadata.pixel_size_m) / 2) * CLOUD_HALF_WIDTH_SHARE,
    scene,
    gpu: null,
    codeTiles: new TileCache<CodeTile>(
      MAX_CACHED_TILES,
      (tile) => showTile(app, tile),
      onError,
      (texture) => retire(app, texture),
    ),
    imageryTiles: new TileCache<ImageryTile>(
      MAX_CACHED_IMAGERY_TILES,
      (tile) => showTile(app, tile),
      onError,
      (texture) => retire(app, texture),
    ),
    map: {
      level: 0,
      neededCodeTiles: [],
      emptyTiles: [],
      imageryZoom: 0,
      neededImageryTiles: [],
      view: rasterBounds,
      viewport: null,
      loadTimer: undefined,
      revealTimer: undefined,
      fadesUntil: 0,
      waitingTiles: new Set(),
      viewShown: true,
    },
    overlay: "trueColour",
    mapOverlay: "trueColour",
    view: "map",
    tool: "inspect",
    polygons: [],
    classes: [],
    activeClasses: new Set(labels.classes.map(({ key }) => key)),
    draft: null,
    pointer: null,
    pointerScreen: null,
    press: null,
    masks: new Map(),
    latestMask: 0,
    search: null,
    previous: null,
    fadeStart: Number.NEGATIVE_INFINITY,
    latestSearch: 0,
    loading: null,
    sliderPosition: DEFAULT_SLIDER_POSITION,
    cloud: null,
    transition: null,
    pendingView: null,
    mapCamera: null,
    latestCloud: 0,
    preparedPoints: null,
    hoveredPoint: -1,
    hoveredClass: null,
    flight: null,
    inspection: null,
    latestInspection: 0,
    searchHint: "waiting",
    retired: [],
    frame: 0,
    onFrame: () => tick(app),
    draw: () => draw(app),
    onChange: () => {},
    onError,
  };
  const pointerHandlers = createPointerHandlers(app);
  return app;
}

async function main(): Promise<void> {
  fillText();
  wakeApi();
  if (
    window.matchMedia(
      `(width < ${SMALL_SCREEN_WIDTH_PX}px), not (any-pointer: fine)`,
    ).matches
  ) {
    showSmallScreenNote();
  }
  await document.fonts.load(`${CLOUD_AXIS_LABEL_SIZE_PX}px ${CLOUD_AXIS_FONT}`);
  let metadata: ReleaseMetadata;
  let labels: ReleaseLabels;
  try {
    [metadata, labels] = await Promise.all([
      fetchReleaseMetadata(AREA_ID),
      fetchReleaseLabels(AREA_ID),
    ]);
  } catch {
    showUnavailableNote();
    return;
  }
  initAbout(labels.label_sets);
  const app = createApp(metadata, labels);
  const sidebarHandlers: SidebarHandlers = {
    onZoomPolygon: (index) => zoomToPolygon(app, index),
    onRemovePolygon: (index) => removePolygon(app, index),
    onClearPolygons: () => clearPolygons(app),
    onZoomClass: (key) => zoomToClass(app, key),
    onRemoveClass: (key) => removeClass(app, key),
    onClearClasses: () => clearClasses(app),
    onToggleClass: (key) => toggleActiveClass(app, key),
    onAddClass: (key) => {
      addClass(app, key);
    },
  };
  app.onChange = () => {
    showLoading(app.loading !== null);
    showTools(app);
    showPanels(app);
    showSidebar(app, sidebarHandlers);
    showThresholdSlider(app);
    showPixelTooltip(app);
    showHints(app);
    applyControls(app);
  };
  initPressFeedback();
  initPointer(app);
  initSidebar(app, sidebarHandlers);
  initThresholdSlider(app);
  initPixelTooltip(app);
  initPanels(
    (overlay) => setOverlay(app, overlay),
    (view) => pickView(app, view),
    () => {
      if (isOnMap(app)) {
        prepareCloudPoints(app)?.catch(() => {});
      }
    },
  );
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#tools [data-tool]",
  )) {
    button.addEventListener("click", () =>
      setTool(app, button.dataset.tool as Tool),
    );
  }
  getElement("clear").addEventListener("click", () => clearSelection(app));
  app.onChange();
}

main().catch((error: unknown) => showToast(`${TEXT.loadFailed} ${error}`));

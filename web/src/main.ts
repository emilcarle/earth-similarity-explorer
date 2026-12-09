import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/500.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/space-grotesk/600.css";
import "./style.css";
import type { Layer, OrbitViewState, Viewport } from "@deck.gl/core";
import type { Device, Texture } from "@luma.gl/core";
import {
  type CloudResult,
  fetchCloud,
  fetchHighlightCloud,
  fetchSelectionSearch,
  type Scores,
  type SearchResult,
  wakeApi,
} from "./api";
import { TileCache } from "./cache";
import { createPositionTexture, getCloudPlace } from "./cloud";
import {
  type CodeExtensionProps,
  createScoreTexture,
  createSelectionMask,
} from "./codes";
import {
  initAboutPanel,
  initPressFeedback,
  initSearch,
  initShareSlider,
  initTools,
  initViewSwitch,
  type MapLabel,
  placeSlider,
  showCloudAvailable,
  showCloudInfo,
  showCloudTools,
  showHint,
  showLoading,
  showMapLabels,
  showQuery,
  showRipple,
  showSearchPanel,
  showSearchState,
  showSelectSimilar,
  showShareBreaks,
  showShareReadout,
  showSmallScreenNote,
  showToast,
  showTool,
  showUnavailableNote,
  showView,
  type Tool,
} from "./controls";
import {
  chooseBackdropZoom,
  chooseImageryZoom,
  createProjection,
  findImageryTiles,
  getImageryAncestorKeys,
  getImageryKey,
  type ImageryTile,
  loadImageryTile,
} from "./imagery";
import {
  buildCloudPoints,
  type CloudPoints,
  chooseCloudLevel,
  type SelectionShape,
} from "./points";
import { fetchReleaseMetadata, type ReleaseMetadata } from "./release";
import {
  areaViewState,
  type Bounds,
  backgroundLayer,
  buildCloudData,
  type CloudData,
  cloudAxesLayers,
  cloudHoverLayer,
  cloudLayer,
  codeTileLayer,
  createScene,
  type DragMode,
  draftLayers,
  drawnPolygonsLayer,
  getFrameAround,
  getMapPoint,
  getViewCorners,
  hoverCellLayers,
  imageryTileLayer,
  interpolateCamera,
  sceneBounds,
  setDragMode,
  standInLayer,
  visibleBounds,
} from "./scene";
import {
  addCell,
  buildSelection,
  type Cells,
  countCellPixels,
  countCells,
  type DrawnPolygon,
  fillRectangle,
  findCell,
  findClickedCell,
  findPolygonAt,
  findPolygonProblem,
  findSelectionParts,
  getCellBounds,
  getRingBounds,
  getViewRing,
  listCells,
  type Ring,
  type Selection,
  type SelectionPart,
  type SimilarSelection,
  traceCellPolygons,
} from "./selection";
import {
  AREA_ID,
  CLICK_MAX_MOVE_PX,
  CLOUD_AXIS_FONT,
  CLOUD_AXIS_LABEL_SIZE_PX,
  CLOUD_HALF_WIDTH_SHARE,
  CLOUD_ROTATION_X,
  HIGHLIGHT_FADE_S,
  MAP_FADE_S,
  MAP_LABEL_HEIGHT_PX,
  MAP_LABEL_WIDTH_PX,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  PIXEL_CURSOR,
  POLYGON_CLOSE_PX,
  POLYGON_CURSOR,
  SEARCH_HINT_S,
  SELECTION_LABEL_MAX,
  SELECTION_MAX_CELLS,
  SLIDER_GLIDE_MS,
  SLIDER_SHARE_POSITIONS,
  SMALL_SCREEN_WIDTH_PX,
  TILE_FADE_S,
  TILE_LOAD_DELAY_MS,
  TILE_REVEAL_WAIT_MS,
  TRANSITION_BURST_PX,
  TRANSITION_MIN_FLOAT_S,
  TRANSITION_RETURN_S,
  TRANSITION_SETTLE_S,
  TRANSITION_SWIRL_PX,
  VIEW_ACCENTS,
  VIEW_LABELS,
  type ViewName,
} from "./settings";
import {
  describeShare,
  formatShare,
  getThreshold,
  listSliderBreaks,
  type SliderTable,
} from "./slider";
import {
  type CodeTile,
  chooseLevel,
  findEmptyTiles,
  findVisibleTiles,
  getAncestorKeys,
  getChildTiles,
  getTileBounds,
  getTileKey,
  loadCodeTile,
} from "./tiles";
import { runInWorker } from "./workers";

/** A search's scores on the GPU and on the CPU, its slider table and its query, which a search of its highlight sends back. */
type Search = {
  stage1Texture: Texture;
  stage2Texture: Texture;
  scores: Scores;
  table: SliderTable;
  query: number[];
};

/** The search before the latest one, as its highlight looked when the latest arrived, kept while the latest fades in over it. */
type PreviousSearch = {
  stage1Texture: Texture;
  stage2Texture: Texture;
  threshold: number;
  rampTop: number;
};

/** A code tile's selection mask, drawn in a worker and kept on the GPU, with its pixels kept so clicked cells can be written into it. */
type SelectionMask = {
  tile: CodeTile;
  bounds: Bounds;
  // Null until the first drawing arrives, and the time it arrived (seconds on the page's
  // clock), from which the tile's selection fades in
  texture: Texture | null;
  selected: Uint8Array | null;
  readyAt: number;
  // The number of the latest drawing asked for, and of the latest that arrived
  requested: number;
  drawn: number;
};

/** The two clouds: of the pixels in view, and of the selected pixels. */
type CloudView = "viewCloud" | "selectionCloud";

/** A cloud's points and what the page knows about them. The positions arrive from the API after the points. */
type Cloud = {
  data: CloudData;
  points: CloudPoints;
  pixelSize: number;
  view: CloudView;
  positions: Uint16Array | null;
  positionTexture: Texture | null;
  explainedVariance: number[];
};

/** A switch between the map and a cloud, timed in seconds on the page's clock. */
type Transition = {
  // Whether the switch goes to a cloud, and whether it returns from a settled cloud to the
  // map, on one timeline for both
  toCloud: boolean;
  returning: boolean;
  start: number;
  // The camera glides from one view state to another from cameraStart on, for
  // cameraDuration seconds. On the way to a cloud it waits (an infinite start) until the
  // points settle.
  cameraStart: number;
  cameraDuration: number;
  fromCamera: OrbitViewState;
  toCamera: OrbitViewState;
  // The points burst once they exist, and settle once their end places are known, for
  // settleDuration seconds
  burstStart: number | null;
  settleStart: number | null;
  settleDuration: number;
  // Whether the points start and end in a cloud, and the positions of those clouds
  startCloud: boolean;
  endCloud: boolean;
  startTexture: Texture | null;
  endTexture: Texture | null;
  // Random numbers that make this switch's burst and swirls its own
  seed: [number, number, number, number];
  swipe: [number, number, number];
};

/** Return t (0 to 1) eased in and out, slow at both ends (cubic). */
function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

/** Return t clamped to 0 to 1. */
function clamp01(t: number): number {
  return Math.min(Math.max(t, 0), 1);
}

/** Return 0 below edge0, 1 above edge1 and a smooth step between them. */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Return whether a view shows a cloud. */
function isCloudView(view: ViewName): view is CloudView {
  return view === "viewCloud" || view === "selectionCloud";
}

/** Return the page's clock, seconds since the page loaded. */
function clock(): number {
  return performance.now() / 1000;
}

/** Load the area's release, draw the imagery and code tiles in view, search on every selection, and move between the map and the cloud of the selection or the view. */
async function main(): Promise<void> {
  // The search API may need a cold start, which runs while the area loads
  wakeApi();
  // A small screen, or one without a mouse or trackpad, gets a note first that the page is
  // made for desktop browsers. The area loads behind it.
  if (
    window.matchMedia(
      `(width < ${SMALL_SCREEN_WIDTH_PX}px), not (any-pointer: fine)`,
    ).matches
  ) {
    showSmallScreenNote();
  }
  // The cloud's axis labels are drawn on the GPU in the page's font for numbers, which
  // must be loaded first
  await document.fonts.load(`${CLOUD_AXIS_LABEL_SIZE_PX}px ${CLOUD_AXIS_FONT}`);
  // Without its release the area can't be shown, so a note takes the page's place
  let metadata: ReleaseMetadata;
  try {
    metadata = await fetchReleaseMetadata(AREA_ID);
  } catch {
    showUnavailableNote();
    return;
  }
  const projection = createProjection(metadata);
  const rasterBounds = sceneBounds(metadata);
  // The coarsest level's tiles stay loaded, so a missing tile always has a stand-in
  const coarsestLevel = metadata.tiles.length - 1;
  // Every tile the release has, to tell where the grid holds no pixel of the area
  const releaseTiles = new Set(
    metadata.tiles.flatMap((tiles, level) =>
      tiles.map(([col, row]) => getTileKey(level, col, row)),
    ),
  );
  // The imagery tiles of a coarse zoom over the whole area also stay loaded and are drawn
  // under all others, so a tile still loading never leaves a hole
  const backdropZoom = chooseBackdropZoom(projection, rasterBounds);
  const backdropTiles = findImageryTiles(
    projection,
    rasterBounds,
    rasterBounds,
    backdropZoom,
  );
  // Positions of ±1 in the cloud lie this far from its centre in scene metres
  const cloudHalfWidth =
    ((metadata.width * metadata.pixel_size_m) / 2) * CLOUD_HALF_WIDTH_SHARE;

  // GPU. The score textures for "no search yet", an empty selection mask and an empty
  // position texture fill the GPU's slots until there is something to show.
  let device: Device | null = null;
  let neutralStage1: Texture | null = null;
  let neutralStage2: Texture | null = null;
  let emptyMask: Texture | null = null;
  let emptyPositions: Texture | null = null;

  // SEARCH. Every search gets the next number, so the answer to an older one that arrives
  // late doesn't replace a newer highlight.
  let search: Search | null = null;
  let previous: PreviousSearch | null = null;
  let fadeStart = Number.NEGATIVE_INFINITY;
  let latestSearch = 0;
  let loading: "search" | "cloud" | null = null;

  // SELECTION. The drawn polygons, the clicked cells, the highlight that Select similar
  // made the selection, the polygon whose vertices are being placed, and the selections
  // as the labels count them. The version goes up with every change, which tells a
  // prepared cloud that it is out of date.
  let polygons: DrawnPolygon[] = [];
  let cells: Cells = new Map();
  let similar: SimilarSelection | null = null;
  let parts: SelectionPart[] = [];
  let draft: Ring | null = null;
  let selectionVersion = 0;
  // Which pixels of each code tile are selected and when, by the tile's key, for the tiles
  // drawn since the selection first reached them. Every drawing asked of a worker gets the
  // next number, so an older one that arrives late is dropped.
  const selectionMasks = new Map<string, SelectionMask>();
  let latestMask = 0;

  // TOOLS AND POINTER. The tool, a press in progress (a click unless it moves), and
  // where the pointer is on the map (scene coordinates) and on the screen.
  let tool: Tool = "pixel";
  let press: { screen: [number, number]; point: [number, number] } | null =
    null;
  let pointer: [number, number] | null = null;
  let pointerScreen: [number, number] | null = null;

  // VIEW AND TILES. Loaded tiles, and the pyramid level, imagery zoom and tiles the map's
  // view needs. The map's latest viewport places the labels and is the cloud's view.
  const onError = (error: unknown) => showToast(`${error}`);
  const codeTiles = new TileCache<CodeTile>(
    MAX_CACHED_TILES,
    showTile,
    onError,
    retire,
  );
  const imageryTiles = new TileCache<ImageryTile>(
    MAX_CACHED_IMAGERY_TILES,
    showTile,
    onError,
    retire,
  );
  let level = 0;
  let neededCodeTiles: [number, number][] = [];
  let emptyTiles: [number, number][] = [];
  let imageryZoom = 0;
  let neededImageryTiles: [number, number][] = [];
  // Tiles load once the camera has rested for TILE_LOAD_DELAY_MS
  let loadTimer: number | undefined;
  // The time until which newly loaded tiles fade in over their stand-ins
  let fadesUntil = 0;
  // Tiles that arrived and wait for the other tiles of the view, so that the imagery and
  // the code tiles of a view fade in together, and whether the view's tiles are shown
  const waitingTiles = new Set<CodeTile | ImageryTile>();
  let viewShown = true;
  let revealTimer: number | undefined;
  let view: Bounds = rasterBounds;
  let viewport: Viewport | null = null;

  // VIEWS AND CLOUD. The view shown (a map view or a cloud), the map view the cloud
  // returns to and the map's camera to return to. The cloud, the switch in progress, a
  // view picked during it, and the cloud point under the pointer and clicked. Every cloud
  // request gets the next number, like searches.
  let shownView: ViewName = "imagery";
  let mapView: ViewName = "imagery";
  let mapCamera: OrbitViewState | null = null;
  let cloud: Cloud | null = null;
  let transition: Transition | null = null;
  let pendingView: ViewName | null = null;
  let hoveredPoint = -1;
  let selectedPoint = -1;
  let latestCloud = 0;
  // The points prepared for the latest cloud (also when the pointer reaches a cloud's
  // button), by what they show
  let preparedPoints: { key: string; points: Promise<CloudPoints> } | null =
    null;

  // HINTS. The hint on what to do after a search shows once, from the first search until
  // its time is up or a visitor uses what it explains.
  let searchHint: "waiting" | "shown" | "done" = "waiting";

  // SLIDER. A move of the slider or a click on one of its breaks picks another threshold.
  let glideFrame = 0;
  const moveSlider = (position: number) => {
    sliderPosition = position;
    showReadout();
    render();
  };
  let sliderPosition = initShareSlider(moveSlider);
  /** Glide the slider to a position, an even pace from where it stands. */
  const glideSlider = (target: number) => {
    cancelAnimationFrame(glideFrame);
    const from = sliderPosition;
    const start = performance.now();
    const step = () => {
      const t = easeInOut(
        clamp01((performance.now() - start) / SLIDER_GLIDE_MS),
      );
      moveSlider(Math.round(from + (target - from) * t));
      if (t < 1) {
        glideFrame = requestAnimationFrame(step);
      }
    };
    step();
  };

  // DESCRIPTIONS

  /** Return how the query card names the selection, as polygons and pixels, or as the share of a similar selection. */
  function describeSelection(): string {
    if (similar) {
      return `Similar pixels · ${formatShare(similar.share)}`;
    }
    const pixelCount = countCellPixels(cells);
    const named = [
      polygons.length > 0
        ? `${polygons.length} ${polygons.length === 1 ? "Polygon" : "Polygons"}`
        : null,
      pixelCount > 0
        ? `${pixelCount.toLocaleString("en")} ${pixelCount === 1 ? "Pixel" : "Pixels"}`
        : null,
    ].filter((name) => name !== null);
    return named.length > 0 ? named.join(" · ") : "Nothing yet";
  }

  /** Return whether polygons are drawn or cells selected. */
  function hasShapes(): boolean {
    return polygons.length > 0 || [...cells.values()].some((c) => c.size > 0);
  }

  /** Return whether anything is selected, by shapes or by Select similar. */
  function hasSelection(): boolean {
    return hasShapes() || similar !== null;
  }

  /** Return why a cloud's button can't be used now, or null when it can. */
  function findCloudProblem(cloudView: CloudView): string | null {
    // The cloud shown keeps its button, and another cloud is reached from a map view
    if (shownView === cloudView) {
      return null;
    }
    if (cloud || transition) {
      return "back to a map view first";
    }
    if (cloudView === "selectionCloud" && !hasSelection()) {
      return "select something first";
    }
    return null;
  }

  /** Show in the dock what the slider highlights. */
  function showReadout(): void {
    const table = search?.table ?? null;
    const share = describeShare(sliderPosition, table);
    showShareReadout(share);
    placeSlider(sliderPosition, share);
  }

  /** Show in the query card what the search is based on, the loading bar, the hints, what the cloud holds and which tools can act. */
  function showControls(): void {
    const onMap = !cloud && !transition;
    showLoading(loading !== null);
    showSearchState(search !== null);
    showSelectSimilar(search !== null && onMap);
    showCloudAvailable("viewCloud", findCloudProblem("viewCloud"));
    showCloudAvailable("selectionCloud", findCloudProblem("selectionCloud"));
    // The first hint shows until something is selected, the second after the first search
    showHint(
      onMap && !hasSelection() && !draft && search === null
        ? "start"
        : onMap && search !== null && searchHint === "shown"
          ? "search"
          : null,
    );
    if (loading === "cloud") {
      showQuery(
        "Building the cloud of",
        shownView === "selectionCloud" ? describeSelection() : "The view",
      );
    } else if (loading === "search") {
      showQuery("Searching…", describeSelection());
    } else if (draft) {
      showQuery(
        "Drawing a polygon",
        `${draft.length} ${draft.length === 1 ? "vertex" : "vertices"} · Enter closes`,
      );
    } else {
      showQuery("Similarity based on", describeSelection());
    }
    // Under the view switch, how many points the cloud has and how much its axes explain
    const explained = cloud?.explainedVariance.reduce((a, b) => a + b, 0) ?? 0;
    showCloudInfo(
      isCloudView(shownView),
      cloud?.positions
        ? `${cloud.points.count.toLocaleString("en")} points · axes explain ${Math.round(explained * 100)} %`
        : "Reading the points…",
    );
  }

  /** Show the hint on what to do after a search, once, for SEARCH_HINT_S seconds. */
  function startSearchHint(): void {
    if (searchHint !== "waiting") {
      return;
    }
    searchHint = "shown";
    window.setTimeout(endSearchHint, SEARCH_HINT_S * 1000);
  }

  /** Hide the hint on what to do after a search for good. */
  function endSearchHint(): void {
    searchHint = "done";
    showControls();
  }

  // ANIMATION

  // Textures no longer shown wait here until the next redraw has replaced the layers that
  // still bind them, since deck.gl would otherwise draw with a freed texture
  let retired: Texture[] = [];
  /** Free a texture once the layers drawn next no longer use it. */
  function retire(texture: Texture | null | undefined): void {
    if (texture) {
      retired.push(texture);
      animate();
    }
  }

  let frame = 0;
  /** Ask for the next frame, in which the animations step and the scene redraws. */
  function animate(): void {
    if (frame === 0) {
      frame = requestAnimationFrame(tick);
    }
  }

  /** Step the switch and the camera, redraw, and ask for another frame while anything moves. */
  function tick(): void {
    frame = 0;
    const now = clock();
    if (transition) {
      const cameraT = easeInOut(
        clamp01((now - transition.cameraStart) / transition.cameraDuration),
      );
      scene.setCamera(
        interpolateCamera(transition.fromCamera, transition.toCamera, cameraT),
      );
      if (
        transition.settleStart !== null &&
        now - transition.settleStart >= transition.settleDuration &&
        cameraT >= 1
      ) {
        finishTransition();
      }
    }
    // Free the previous search's textures once the latest has faded in
    if (previous && now - fadeStart > HIGHLIGHT_FADE_S) {
      retire(previous.stage1Texture);
      retire(previous.stage2Texture);
      previous = null;
    }
    // The textures retired before this redraw are free to go once it has set new layers
    const freed = retired;
    retired = [];
    render();
    for (const texture of freed) {
      texture.destroy();
    }
    if (transition || previous || now < fadesUntil || retired.length > 0) {
      animate();
    } else if (viewShown) {
      // Older tiles stand in until the view's tiles have faded in, so tiles beyond the
      // cache's limit are freed only then
      codeTiles.evict();
      imageryTiles.evict();
    }
  }

  /** Return what a switch looks like now: how far the points have settled, the strength of their burst and swirls, and the opacity of the map, of the points and of the cloud's axes. */
  function describeTransition(now: number) {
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
    // over an empty screen. They lift into a mild burst and swirl that peaks halfway and is
    // gone when they land. The map fades in under them from a third of the way, and they
    // fade out as they land.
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
    const colorMix =
      Number(transition.startCloud) +
      (Number(transition.endCloud) - Number(transition.startCloud)) * settle;
    return {
      settle,
      burst,
      swirl,
      mapOpacity: Math.max(fadingOut, fadingIn),
      pointOpacity: transition.endCloud ? 1 : 1 - smoothstep(0.82, 1, settle),
      axesOpacity: transition.endCloud ? settle : 1 - settle,
      colorMix,
    };
  }

  // SELECTION MASKS

  /** Free every selection mask, which are drawn again from the selection when tiles are drawn. */
  function clearMasks(): void {
    for (const mask of selectionMasks.values()) {
      retire(mask.texture);
    }
    selectionMasks.clear();
  }

  /** Return whether two rectangles overlap. */
  function overlaps(a: Bounds, b: Bounds): boolean {
    return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  }

  /** Return whether a tile's square holds part of the selection. A similar selection may lie anywhere. */
  function reachesSelection(bounds: Bounds): boolean {
    return (
      similar !== null ||
      polygons.some(({ ring }) => overlaps(bounds, getRingBounds([ring]))) ||
      [...cells].some(([cellLevel, levelCells]) =>
        [...levelCells.keys()].some((index) =>
          overlaps(bounds, getCellBounds(metadata, cellLevel, index)),
        ),
      )
    );
  }

  /** Ask a worker to draw a tile's mask from the selection, and merge the drawing into the mask when it arrives. */
  function requestMask(mask: SelectionMask): void {
    const number = ++latestMask;
    mask.requested = number;
    const { tile } = mask;
    runInWorker("drawMask", {
      // Only a similar selection needs the tile's codes, and the worker gets a copy
      png: similar ? tile.png : new ArrayBuffer(0),
      area: tile.area,
      shape: { polygons, cells, similar },
      bounds: mask.bounds,
      metadata,
    })
      .then((fresh) => {
        const key = getTileKey(tile.level, tile.col, tile.row);
        if (
          selectionMasks.get(key) !== mask ||
          mask.requested !== number ||
          !device
        ) {
          return;
        }
        mask.drawn = number;
        showMask(device, mask, fresh);
        animate();
      })
      .catch(onError);
  }

  /** Show a fresh drawing of a tile's selection in its mask, in place of the drawing before it. The first drawing fades in. */
  function showMask(
    readyDevice: Device,
    mask: SelectionMask,
    selected: Uint8Array,
  ): void {
    mask.selected = selected;
    if (mask.texture) {
      mask.texture.writeData(selected);
      return;
    }
    const size = metadata.tile_size_px;
    mask.texture = createSelectionMask(readyDevice, selected, size, size);
    mask.readyAt = clock();
    fadesUntil = Math.max(fadesUntil, mask.readyAt + TILE_FADE_S);
  }

  /** Return a tile's selection mask, and start drawing it the first time the tile is drawn with a selection that reaches it. Null while nothing of the selection reaches the tile. */
  function getSelectionMask(tile: CodeTile): SelectionMask | null {
    const key = getTileKey(tile.level, tile.col, tile.row);
    const existing = selectionMasks.get(key);
    if (existing) {
      return existing;
    }
    const bounds = getTileBounds(metadata, tile.level, tile.col, tile.row);
    if (!reachesSelection(bounds)) {
      return null;
    }
    const mask: SelectionMask = {
      tile,
      bounds,
      texture: null,
      selected: null,
      readyAt: Number.POSITIVE_INFINITY,
      requested: 0,
      drawn: 0,
    };
    selectionMasks.set(key, mask);
    requestMask(mask);
    return mask;
  }

  /** Draw the masks that a rectangle reaches again from the selection, or all masks without a rectangle. */
  function redrawMasks(rectangle: Bounds | null): void {
    for (const mask of selectionMasks.values()) {
      if (!rectangle || overlaps(mask.bounds, rectangle)) {
        requestMask(mask);
      }
    }
  }

  /** Write a newly selected cell into the masks it reaches, so it shows in this frame. A mask whose drawing is still on its way is drawn again, so the drawing includes the cell. */
  function writeIntoMasks(cell: Bounds): void {
    const size = metadata.tile_size_px;
    for (const mask of selectionMasks.values()) {
      if (!overlaps(mask.bounds, cell)) {
        continue;
      }
      if (mask.selected && mask.texture) {
        fillRectangle(mask.selected, size, size, mask.bounds, cell);
        mask.texture.writeData(mask.selected);
      }
      if (mask.drawn !== mask.requested) {
        requestMask(mask);
      }
    }
  }

  /** Note a change of the selection: count its parts again, free the masks once nothing is selected, and show it. */
  function changeSelection(): void {
    selectionVersion++;
    parts = findSelectionParts(polygons, cells, metadata);
    if (!hasSelection()) {
      clearMasks();
    }
    showControls();
    animate();
  }

  // MAP LAYERS

  /** Return how far a tile that is shown from a time has faded in (0 to 1). */
  function getTileFade(shownAt: number, now: number): number {
    return easeInOut(clamp01((now - shownAt) / TILE_FADE_S));
  }

  /** Let a tile that arrived fade in, together with the view's other tiles once all have arrived. */
  function showTile(tile: CodeTile | ImageryTile): void {
    waitingTiles.add(tile);
    // A tile that arrives after the view's tiles were shown fades in on its own
    if (viewShown || isViewLoaded()) {
      revealTiles();
    }
  }

  /** Return whether every tile the view needs has arrived: the code tiles of its level and of the coarsest level, and the imagery tiles of its zoom and of the backdrop. */
  function isViewLoaded(): boolean {
    return (
      neededCodeTiles.every(([col, row]) =>
        codeTiles.get(getTileKey(level, col, row)),
      ) &&
      metadata.tiles[coarsestLevel].every(([col, row]) =>
        codeTiles.get(getTileKey(coarsestLevel, col, row)),
      ) &&
      neededImageryTiles.every(([x, y]) =>
        imageryTiles.get(getImageryKey(imageryZoom, x, y)),
      ) &&
      backdropTiles.every(([x, y]) =>
        imageryTiles.get(getImageryKey(backdropZoom, x, y)),
      )
    );
  }

  /** Fade in the tiles that have arrived, all from now. */
  function revealTiles(): void {
    const now = clock();
    for (const tile of waitingTiles) {
      tile.shownAt = now;
    }
    waitingTiles.clear();
    viewShown = true;
    window.clearTimeout(revealTimer);
    fadesUntil = Math.max(fadesUntil, now + TILE_FADE_S);
    animate();
  }

  /** Return the imagery layers over the backdrop, with loaded coarser tiles standing in under missing ones and under those still fading in. */
  function imageryLayers(opacity: number, now: number): Layer[] {
    // The code tiles cover the imagery outside the area, so none is drawn before the
    // coarsest tiles have loaded
    const coarsestLoaded = metadata.tiles[coarsestLevel].every(([col, row]) =>
      codeTiles.get(getTileKey(coarsestLevel, col, row)),
    );
    if (!coarsestLoaded) {
      return [];
    }
    const needed: ImageryTile[] = [];
    const standIns = new Map<string, ImageryTile>();
    for (const [x, y] of neededImageryTiles) {
      const tile = imageryTiles.get(getImageryKey(imageryZoom, x, y));
      if (tile) {
        needed.push(tile);
        if (getTileFade(tile.shownAt, now) >= 1) {
          continue;
        }
      }
      // The nearest shown coarser tile that contains the missing one
      const standIn = getImageryAncestorKeys(imageryZoom, x, y)
        .map((key) => imageryTiles.get(key))
        .find((ancestor) => ancestor && ancestor.shownAt <= now);
      if (standIn) {
        standIns.set(getImageryKey(standIn.z, standIn.x, standIn.y), standIn);
      }
    }
    // The loaded backdrop tiles under the stand-ins, coarsest first, and the needed tiles
    // on top, so finer tiles are drawn over coarser ones
    const backdrop = backdropTiles
      .map(([x, y]) => imageryTiles.get(getImageryKey(backdropZoom, x, y)))
      .filter((tile) => tile !== undefined);
    const ordered = [
      ...backdrop,
      ...[...standIns.values()].sort((a, b) => a.z - b.z),
      ...needed,
    ];
    // A backdrop tile can also be a stand-in or needed, and gets only one layer, at its
    // first place in the order (a Map keeps where a key was first set)
    const layers = new Map<string, Layer>();
    for (const tile of ordered) {
      const key = getImageryKey(tile.z, tile.x, tile.y);
      if (!layers.has(key)) {
        layers.set(
          key,
          imageryTileLayer(
            tile,
            projection,
            mapView === "heatmap",
            opacity * getTileFade(tile.shownAt, now),
          ),
        );
      }
    }
    return [...layers.values()];
  }

  /** Return the values the code tiles and the cloud share: the scores of the latest and the previous search, their thresholds and how far the latest has faded in. */
  function getSearchProps(now: number) {
    const table = search?.table ?? null;
    return {
      release: metadata,
      stage1ScoreTexture: search?.stage1Texture ?? neutralStage1,
      stage2ScoreTexture: search?.stage2Texture ?? neutralStage2,
      previousStage1ScoreTexture: previous?.stage1Texture ?? null,
      previousStage2ScoreTexture: previous?.stage2Texture ?? null,
      threshold: getThreshold(sliderPosition, table),
      previousThreshold: previous?.threshold ?? Number.POSITIVE_INFINITY,
      searched: search !== null,
      previousSearched: previous !== null,
      fade: easeInOut(clamp01((now - fadeStart) / HIGHLIGHT_FADE_S)),
      accentColor: VIEW_ACCENTS[shownView],
    };
  }

  /** Return the code tile layers, with loaded finer or coarser tiles standing in for missing ones. */
  function codeLayers(mapOpacity: number, now: number): Layer[] {
    const table = search?.table ?? null;
    const props = {
      ...getSearchProps(now),
      emptyMask,
      accentColor: VIEW_ACCENTS[mapView],
      heatmap: mapView === "heatmap",
      // The heatmap's ramp ends at the similarity of the smallest share the slider offers
      rampTop: getThreshold(SLIDER_SHARE_POSITIONS - 1, table),
      previousRampTop: previous?.rampTop ?? Number.POSITIVE_INFINITY,
    };
    const drawnMasks = new Set<SelectionMask>();
    /** Return the props that draw a tile's area faded in by fade, with the masks of the tile and of the eight tiles around it. */
    const getTileProps = (tile: CodeTile, fade: number): CodeExtensionProps => {
      const masks = [-1, 0, 1].flatMap((dy) =>
        [-1, 0, 1].map((dx) => {
          const around = codeTiles.get(
            getTileKey(tile.level, tile.col + dx, tile.row + dy),
          );
          return around ? getSelectionMask(around) : null;
        }),
      );
      for (const mask of masks) {
        if (mask) {
          drawnMasks.add(mask);
        }
      }
      // The selection fades in when the tile's own mask arrives
      const own = masks[4];
      return {
        ...props,
        selectionMasks: masks.map((mask) => mask?.texture ?? null),
        contentOpacity: mapOpacity * fade,
        selectionOpacity: own
          ? getTileFade(Math.max(tile.shownAt, own.readyAt), now)
          : 1,
      };
    };
    /** Return the layer of a loaded tile, drawn on its own square, faded in by fade. */
    const loadedLayer = (tile: CodeTile, fade = 1) =>
      codeTileLayer(
        tile,
        getTileBounds(metadata, tile.level, tile.col, tile.row),
        getTileProps(tile, fade),
      );
    /** Return the layers that stand in for a tile of the view's level: its finer tiles when all four are loaded, otherwise the nearest loaded coarser tile under the finer tiles that are. */
    const standInLayers = (col: number, row: number): Layer[] => {
      // Zoomed out from a finer level, the finer tiles that make up the tile are usually
      // loaded, and show its pixels without coarsening them. A finer tile the release
      // lacks would leave a hole, so all four must be there.
      const children = level > 0 ? getChildTiles(col, row) : [];
      const loadedChildren = children
        .map(([childCol, childRow]) =>
          codeTiles.get(getTileKey(level - 1, childCol, childRow)),
        )
        .filter(
          (child): child is CodeTile =>
            child !== undefined && child.shownAt <= now,
        );
      const childLayers = loadedChildren.map((child) =>
        loadedLayer(child, getTileFade(child.shownAt, now)),
      );
      if (children.length > 0 && loadedChildren.length === children.length) {
        return childLayers;
      }
      // The coarser tile's masks go with it, since the stand-in shows part of its texture
      const standIn = getAncestorKeys(metadata, level, col, row)
        .map((ancestorKey) => codeTiles.get(ancestorKey))
        .find((ancestor) => ancestor && ancestor.shownAt <= now);
      const coarser = standIn
        ? [
            standInLayer(
              standIn,
              level,
              col,
              row,
              getTileBounds(metadata, level, col, row),
              getTileProps(standIn, 1),
            ),
          ]
        : [];
      return [...coarser, ...childLayers];
    };
    const layers = neededCodeTiles.flatMap(([col, row]): Layer[] => {
      const tile = codeTiles.get(getTileKey(level, col, row));
      if (!tile) {
        return standInLayers(col, row);
      }
      // A tile that has just arrived fades in over its stand-ins
      const fade = getTileFade(tile.shownAt, now);
      const under = fade < 1 ? standInLayers(col, row) : [];
      return [...under, loadedLayer(tile, under.length > 0 ? fade : 1)];
    });
    // Free the masks of tiles no longer drawn once there are more than tiles on the GPU
    if (selectionMasks.size > MAX_CACHED_TILES) {
      for (const [key, mask] of selectionMasks) {
        if (!drawnMasks.has(mask) && mask.drawn === mask.requested) {
          retire(mask.texture);
          selectionMasks.delete(key);
        }
      }
    }
    return layers;
  }

  /** Return the map's layers: the imagery under the background, the code tiles, the drawn polygons, the polygon being drawn and the pixel under the pointer. */
  function mapLayers(opacity: number, now: number): Layer[] {
    // Outside the area the page's background covers the imagery, around the raster,
    // in the squares of the tile grid without area and in the code tiles' outside pixels.
    // The cover stays opaque while the map fades, so the imagery there never shows.
    const emptySquares = emptyTiles.map(([col, row]) =>
      getTileBounds(metadata, level, col, row),
    );
    const layers: Layer[] = [
      ...imageryLayers(opacity, now),
      backgroundLayer([...getFrameAround(rasterBounds), ...emptySquares], 1),
      ...codeLayers(opacity, now),
      drawnPolygonsLayer(
        polygons.map(({ ring }) => ring),
        opacity,
      ),
    ];
    // The tools draw only on the map at rest
    if (cloud || transition) {
      return layers;
    }
    if (draft) {
      layers.push(...draftLayers(draft, pointer, isNearFirstVertex()));
    }
    // The pixel tool lights the selected cell a click would remove, or the cell it would
    // select. The polygon tool shows nothing but its draft.
    if (pointer && tool === "pixel") {
      const cell = findHoveredCell(pointer);
      if (cell) {
        layers.push(...hoverCellLayers(cell));
      }
    }
    return layers;
  }

  /** Return a cloud's point layer at the switch's state, or at rest. */
  function pointLayer(
    id: string,
    shown: Cloud,
    state: ReturnType<typeof describeTransition>,
    now: number,
    opacity: number,
  ): Layer {
    const camera = scene.getCamera();
    const fallback = shown.positionTexture ?? emptyPositions;
    return cloudLayer(
      id,
      shown.data,
      {
        ...getSearchProps(now),
        startPositionTexture: transition?.startTexture ?? fallback,
        endPositionTexture: transition?.endTexture ?? fallback,
        startCloud: transition ? transition.startCloud : true,
        endCloud: transition ? transition.endCloud : true,
        settle: state.settle,
        burst: TRANSITION_BURST_PX * state.burst,
        swirl: TRANSITION_SWIRL_PX * state.swirl,
        // At zoom 0 one screen pixel is one metre, and each zoom step halves it
        scatterSize: 2 ** -(camera.zoom as number),
        time: transition ? now - transition.start : 0,
        seed: transition?.seed ?? [0, 0, 0, 0],
        swipe: transition?.swipe ?? [0, 0, 1],
        colorMix: state.colorMix,
        selectedPoint: id === "cloud" ? selectedPoint : -1,
        halfWidth: cloudHalfWidth,
        pixelSize: shown.pixelSize,
      },
      opacity,
      id === "cloud" && !transition,
    );
  }

  /** Hand everything the page shows to deck.gl: the map while it is visible, the cloud's points while they exist, and the labels on the selection. */
  function render(): void {
    const now = clock();
    const state = describeTransition(now);
    const layers: Layer[] = [];
    if (state.mapOpacity > 0) {
      layers.push(...mapLayers(state.mapOpacity, now));
    }
    // The points appear once they exist, and only burst on the map once the switch begins
    if (cloud && (!transition || transition.burstStart !== null)) {
      layers.push(pointLayer("cloud", cloud, state, now, state.pointOpacity));
      if (cloud.positions) {
        layers.push(
          ...cloudAxesLayers(
            cloudHalfWidth,
            cloud.explainedVariance,
            state.axesOpacity,
          ),
        );
      }
      // A ring marks the point under the pointer
      if (!transition && hoveredPoint >= 0 && cloud.positions) {
        const { points } = cloud;
        layers.push(
          cloudHoverLayer(
            getCloudPlace(
              cloud.positions,
              metadata.stage1_codes,
              [
                points.codes[2 * hoveredPoint],
                points.codes[2 * hoveredPoint + 1],
              ],
              [
                points.stackOffsets[3 * hoveredPoint],
                points.stackOffsets[3 * hoveredPoint + 1],
                points.stackOffsets[3 * hoveredPoint + 2],
              ],
              cloudHalfWidth,
            ),
          ),
        );
      }
    }
    deck.setProps({ layers });
    showSelectionLabels();
  }

  /** Label the largest selections on the map at their top, numbered in the order they were selected, or nothing in the cloud. */
  function showSelectionLabels(): void {
    const currentViewport = viewport;
    if (cloud || transition || !currentViewport) {
      showMapLabels([]);
      return;
    }
    // The label points at the top of the selection
    const candidates = parts.map((part, i) => {
      const [x, y] = currentViewport.project([part.top[0], part.top[1], 0]);
      return {
        x,
        y,
        text: `Selection ${i + 1}`,
        part,
        i,
      };
    });
    // Larger selections are labelled first, and a label that would cover one already
    // placed is left out
    const placed: typeof candidates = [];
    for (const candidate of candidates.sort(
      (a, b) => b.part.area - a.part.area,
    )) {
      const covers = placed.some(
        (label) =>
          Math.abs(label.x - candidate.x) < MAP_LABEL_WIDTH_PX &&
          Math.abs(label.y - candidate.y) < MAP_LABEL_HEIGHT_PX,
      );
      if (!covers && placed.length < SELECTION_LABEL_MAX) {
        placed.push(candidate);
      }
    }
    // The labels keep the order of the selections, so each keeps its element on the page
    const labels: MapLabel[] = placed
      .sort((a, b) => a.i - b.i)
      .map(({ x, y, text }) => ({ x, y, text }));
    showMapLabels(labels);
  }

  // TILES

  /** Find the level, the imagery zoom and the tiles that a map viewport needs. */
  function setMapViewport(newViewport: Viewport): void {
    viewport = newViewport;
    view = visibleBounds(viewport);
    // Code tiles of the pyramid level that suits the zoom, and the squares of its grid
    // without pixels of the area
    level = chooseLevel(metadata, viewport.zoom);
    neededCodeTiles = findVisibleTiles(metadata, level, view);
    emptyTiles = findEmptyTiles(metadata, level, view);
    // Imagery tiles of the EOX zoom that suits the zoom, over the code raster's extent
    imageryZoom = chooseImageryZoom(projection, viewport.zoom);
    neededImageryTiles = findImageryTiles(
      projection,
      rasterBounds,
      view,
      imageryZoom,
    );
  }

  /** Find the tiles a new view needs, redraw at once with those loaded and load the others once the camera rests. */
  function showViewport(newViewport: Viewport): void {
    // The cloud's camera orbits around the cloud, which needs no tiles, and a switch keeps
    // the map's view it started from or returns to
    if (cloud || transition) {
      return;
    }
    setMapViewport(newViewport);
    // Redraw in the same frame as the camera, so the mask covers every part of the area
    // that comes into view, with stand-ins until the tiles load
    render();
    // Each camera move restarts the wait, so a zoom or pan loads only the tiles of the view
    // it ends in and not those of the levels and places it passes
    window.clearTimeout(loadTimer);
    loadTimer = window.setTimeout(loadTiles, TILE_LOAD_DELAY_MS);
  }

  /** Load the missing tiles the view needs, with the coarsest code tiles and the backdrop, and stop loading the others. */
  function loadTiles(): void {
    // The tiles load onto the GPU, so wait until it's ready
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    const requestCodeTile = (tileLevel: number, col: number, row: number) => ({
      key: getTileKey(tileLevel, col, row),
      load: (signal: AbortSignal) =>
        loadCodeTile(readyDevice, AREA_ID, tileLevel, col, row, signal),
    });
    codeTiles.need([
      ...neededCodeTiles.map(([col, row]) => requestCodeTile(level, col, row)),
      ...metadata.tiles[coarsestLevel].map(([col, row]) =>
        requestCodeTile(coarsestLevel, col, row),
      ),
    ]);
    const requestImageryTile = (z: number, x: number, y: number) => ({
      key: getImageryKey(z, x, y),
      load: (signal: AbortSignal) =>
        loadImageryTile(readyDevice, z, x, y, signal),
    });
    imageryTiles.need([
      ...neededImageryTiles.map(([x, y]) =>
        requestImageryTile(imageryZoom, x, y),
      ),
      ...backdropTiles.map(([x, y]) => requestImageryTile(backdropZoom, x, y)),
    ]);
    // The view's tiles wait for each other, but at most TILE_REVEAL_WAIT_MS, so a slow
    // tile doesn't hold back the others
    viewShown = false;
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(revealTiles, TILE_REVEAL_WAIT_MS);
    if (isViewLoaded()) {
      revealTiles();
    }
  }

  // SEARCH

  /** Show a search's scores, fading its highlight in over the previous one's, and its natural breaks with a flash. */
  function showScores(readyDevice: Device, result: SearchResult): void {
    const now = clock();
    // The latest search becomes the one it fades from, as it looks at the slider's
    // position. A search still fading out gives way at once.
    if (previous) {
      retire(previous.stage1Texture);
      retire(previous.stage2Texture);
    }
    previous = search
      ? {
          stage1Texture: search.stage1Texture,
          stage2Texture: search.stage2Texture,
          threshold: getThreshold(sliderPosition, search.table),
          rampTop: getThreshold(SLIDER_SHARE_POSITIONS - 1, search.table),
        }
      : null;
    search = {
      stage1Texture: createScoreTexture(readyDevice, result.scores.stage1),
      stage2Texture: createScoreTexture(readyDevice, result.scores.stage2),
      scores: result.scores,
      table: result.slider,
      query: result.query,
    };
    fadeStart = now;
    // Keep drawing frames until the highlight has faded in. The first search has no
    // previous one fading out, which would keep the frames coming otherwise.
    fadesUntil = Math.max(fadesUntil, now + HIGHLIGHT_FADE_S);
    // The slider keeps its position, which now stands for this search's thresholds
    showReadout();
    showShareBreaks(listSliderBreaks(search.table), glideSlider, true);
    startSearchHint();
    showControls();
    animate();
  }

  /** Fade the highlight out and forget the search. */
  function clearSearch(): void {
    latestSearch++;
    if (loading === "search") {
      loading = null;
    }
    if (previous) {
      retire(previous.stage1Texture);
      retire(previous.stage2Texture);
    }
    previous = search
      ? {
          stage1Texture: search.stage1Texture,
          stage2Texture: search.stage2Texture,
          threshold: getThreshold(sliderPosition, search.table),
          rampTop: getThreshold(SLIDER_SHARE_POSITIONS - 1, search.table),
        }
      : null;
    search = null;
    fadeStart = clock();
    showReadout();
    showShareBreaks([], glideSlider, false);
    showControls();
    animate();
  }

  /** Return the outlines of all selected cells, level by level. */
  function traceAllCells() {
    return [...cells].flatMap(([cellLevel, levelCells]) =>
      traceCellPolygons(metadata, cellLevel, levelCells),
    );
  }

  /** Search for the mean of the selected pixels, or forget the search when nothing is selected. */
  async function searchSelection(): Promise<void> {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    if (!hasShapes()) {
      clearSearch();
      return;
    }
    // The drawn polygons stay within the API's caps while they are drawn, so none drop
    const drawn = buildSelection(
      polygons.map(({ ring }) => ring),
      [],
      metadata,
    ).polygons;
    const selection: Selection = {
      cells: listCells(cells, metadata),
      polygons: drawn.coordinates.length > 0 ? drawn : null,
      similar: similar
        ? [{ query: similar.query, threshold: similar.threshold }]
        : [],
      classes: [],
    };
    const searchNumber = ++latestSearch;
    loading = "search";
    showControls();
    try {
      const result = await fetchSelectionSearch(AREA_ID, selection, metadata);
      if (searchNumber === latestSearch) {
        showScores(readyDevice, result);
      }
    } catch (error) {
      if (searchNumber === latestSearch) {
        showToast(
          `Search failed. ${error instanceof Error ? error.message : error}`,
        );
      }
    } finally {
      if (searchNumber === latestSearch) {
        loading = null;
        showControls();
      }
    }
  }

  // SELECTION ACTIONS

  /** Return whether a point lies on a pixel of the area, judged by the finest loaded code tile under it, or true while none there has loaded. */
  function isInArea(point: [number, number]): boolean {
    const [left, bottom, right, top] = rasterBounds;
    if (
      point[0] < left ||
      point[0] >= right ||
      point[1] <= bottom ||
      point[1] > top
    ) {
      return false;
    }
    const size = metadata.tile_size_px;
    for (let tileLevel = level; tileLevel <= coarsestLevel; tileLevel++) {
      // The pixel's column east of the raster's west edge and row south of its north edge
      const pixelSize = metadata.pixel_size_m * 2 ** tileLevel;
      const col = Math.floor((point[0] - left) / pixelSize);
      const row = Math.floor((top - point[1]) / pixelSize);
      const key = getTileKey(
        tileLevel,
        Math.floor(col / size),
        Math.floor(row / size),
      );
      // The release has no tile where the grid holds no pixel of the area
      if (!releaseTiles.has(key)) {
        return false;
      }
      const tile = codeTiles.get(key);
      if (tile) {
        return tile.area[(row % size) * size + (col % size)] === 1;
      }
    }
    return true;
  }

  /** Return the square a click with the pixel tool would act on: a selected cell it would remove, or the cell it would select. Inside a drawn polygon, whose click removes the whole polygon, and outside the area there is none. */
  function findHoveredCell(point: [number, number]): Bounds | null {
    const clicked = findClickedCell(cells, metadata, point);
    if (clicked) {
      return getCellBounds(metadata, clicked.level, clicked.index);
    }
    if (
      findPolygonAt(
        polygons.map(({ ring }) => ring),
        point,
      ) >= 0 ||
      !isInArea(point)
    ) {
      return null;
    }
    const index = findCell(metadata, 0, point);
    return index === null ? null : getCellBounds(metadata, 0, index);
  }

  /** Act on a click with the pixel tool, and return whether the selection changed. A click on a selected cell removes it, a click inside a drawn polygon removes the polygon, and a click elsewhere in the area selects the full-resolution pixel under it. A click replaces a similar selection. */
  function clickPixel(point: [number, number]): boolean {
    // A click replaces a similar selection
    const replaced = similar !== null;
    if (replaced) {
      similar = null;
      redrawMasks(null);
    }
    const clicked = findClickedCell(cells, metadata, point);
    const polygonIndex = findPolygonAt(
      polygons.map(({ ring }) => ring),
      point,
    );
    if (clicked) {
      cells.get(clicked.level)?.delete(clicked.index);
      redrawMasks(getCellBounds(metadata, clicked.level, clicked.index));
    } else if (polygonIndex >= 0) {
      const removed = polygons[polygonIndex];
      polygons = polygons.filter((_, i) => i !== polygonIndex);
      redrawMasks(getRingBounds([removed.ring]));
    } else {
      const index = isInArea(point) ? findCell(metadata, 0, point) : null;
      // The API reads at most SELECTION_MAX_CELLS clicked cells
      const isFull = countCells(cells) >= SELECTION_MAX_CELLS;
      if (index !== null && isFull) {
        showToast(
          `At most ${SELECTION_MAX_CELLS} clicked pixels. Draw a polygon to select more`,
        );
      }
      if (
        index !== null &&
        !isFull &&
        addCell(cells, metadata, 0, index, clock())
      ) {
        writeIntoMasks(getCellBounds(metadata, 0, index));
      } else if (!replaced) {
        return false;
      }
    }
    selectedPoint = -1;
    changeSelection();
    return true;
  }

  /** Return whether the pointer lies close enough to the first vertex of the polygon being drawn to close it. */
  function isNearFirstVertex(): boolean {
    if (!draft || draft.length < 3 || !pointerScreen || !viewport) {
      return false;
    }
    const [x, y] = viewport.project([draft[0][0], draft[0][1], 0]);
    return (
      Math.hypot(x - pointerScreen[0], y - pointerScreen[1]) < POLYGON_CLOSE_PX
    );
  }

  /** Close the polygon being drawn and search on the selection, or explain why it can't be added. */
  function closeDraft(): void {
    const finished = draft;
    if (!finished) {
      return;
    }
    const problem = findPolygonProblem(
      polygons.map(({ ring }) => ring),
      finished,
    );
    if (problem) {
      showToast(problem);
      return;
    }
    draft = null;
    if (similar) {
      similar = null;
      redrawMasks(null);
    }
    polygons = [...polygons, { ring: finished, time: clock() }];
    // The masks the polygon reaches are drawn again, and the other tiles it reaches get
    // theirs when they are drawn next
    redrawMasks(getRingBounds([finished]));
    selectedPoint = -1;
    changeSelection();
    applyControls();
    searchSelection();
  }

  /** Remove the selection and its highlight. */
  function clearSelection(): void {
    polygons = [];
    cells = new Map();
    similar = null;
    draft = null;
    selectedPoint = -1;
    if (searchHint === "shown") {
      searchHint = "done";
    }
    changeSelection();
    clearSearch();
    applyControls();
  }

  /** Make the pixels the slider highlights across the whole area the selection, and search on the mean of those pixels. */
  async function selectSimilar(): Promise<void> {
    const current = search;
    const readyDevice = device;
    if (!current || !readyDevice || cloud || transition) {
      return;
    }
    if (searchHint === "shown") {
      searchHint = "done";
    }
    const threshold = getThreshold(sliderPosition, current.table);
    const share = current.table.shares[sliderPosition];
    const searchNumber = ++latestSearch;
    loading = "search";
    showControls();
    try {
      const result = await fetchSelectionSearch(
        AREA_ID,
        {
          cells: [],
          polygons: null,
          similar: [{ query: current.query, threshold }],
          classes: [],
        },
        metadata,
      );
      if (searchNumber !== latestSearch) {
        return;
      }
      // The highlight as it looked when the button was pressed replaces the polygons and
      // cells
      similar = {
        scores: current.scores,
        threshold,
        query: current.query,
        share,
      };
      polygons = [];
      cells = new Map();
      draft = null;
      selectedPoint = -1;
      redrawMasks(null);
      changeSelection();
      showScores(readyDevice, result);
    } catch (error) {
      if (searchNumber === latestSearch) {
        showToast(
          `Could not select. ${error instanceof Error ? error.message : error}`,
        );
      }
    } finally {
      if (searchNumber === latestSearch) {
        loading = null;
        showControls();
      }
    }
  }

  // CONTROLS

  // The drag mode and cursor last handed to deck.gl
  let lastControls = "";
  /** Set what a drag does and the cursor, from the view and the tool. */
  function applyControls(): void {
    let mode: DragMode = "pan";
    let cursor = PIXEL_CURSOR;
    if (transition) {
      mode = "off";
      cursor = "default";
    } else if (cloud) {
      mode = "orbit";
      cursor = "grab";
    } else if (tool === "polygon") {
      cursor = isNearFirstVertex() ? "pointer" : POLYGON_CURSOR;
    }
    // deck.gl sets up its controller again on every change, so only a real change is
    // handed on
    const controls = `${mode} ${cursor}`;
    if (controls !== lastControls) {
      lastControls = controls;
      setDragMode(deck, mode, cursor);
    }
  }

  /** Switch the tool, and drop a polygon whose vertices were being placed. */
  function setTool(newTool: Tool): void {
    tool = newTool;
    if (tool !== "polygon") {
      draft = null;
    }
    showTool(tool);
    applyControls();
    showControls();
    render();
  }

  // CLOUD

  /** Return the ground a cloud shows, and the selection its points are marked by. */
  function getCloudShape(cloudView: CloudView): {
    shape: SelectionShape;
    marks: SelectionShape | null;
    key: string;
  } | null {
    if (cloudView === "selectionCloud") {
      return hasSelection()
        ? {
            shape: { polygons, cells, similar },
            marks: null,
            key: `selection:${selectionVersion}`,
          }
        : null;
    }
    const viewRing = viewport
      ? getViewRing(getViewCorners(viewport), rasterBounds)
      : null;
    if (!viewRing) {
      return null;
    }
    return {
      shape: {
        polygons: [{ ring: viewRing, time: 1 }],
        cells: new Map(),
        similar: null,
      },
      marks: hasSelection() ? { polygons, cells, similar } : null,
      key: `view:${JSON.stringify(viewRing)}:${selectionVersion}`,
    };
  }

  /** Return the points of a cloud, read again only when what they show has changed. */
  function prepareCloudPoints(
    cloudView: CloudView,
  ): Promise<CloudPoints> | null {
    const cloudShape = getCloudShape(cloudView);
    if (!cloudShape) {
      return null;
    }
    if (preparedPoints?.key !== cloudShape.key) {
      const points = buildCloudPoints(
        metadata,
        projection,
        rasterBounds,
        AREA_ID,
        cloudShape.shape,
        cloudShape.marks,
        chooseCloudLevel(metadata, cloudShape.shape),
      );
      // A failed read is read again next time
      points.catch(() => {
        if (preparedPoints?.points === points) {
          preparedPoints = null;
        }
      });
      preparedPoints = { key: cloudShape.key, points };
    }
    return preparedPoints.points;
  }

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

  /** Free a cloud's positions on the GPU. */
  function freeCloud(oldCloud: Cloud): void {
    retire(oldCloud.positionTexture);
  }

  /** Switch from the map to a cloud at once: the points burst as soon as they are read and float while the API places them. Then they settle in the cloud while the camera glides to it. */
  function showCloud(cloudView: CloudView): void {
    const readyDevice = device;
    const problem = findCloudProblem(cloudView);
    if (!readyDevice || cloud || transition) {
      return;
    }
    if (problem) {
      showToast(`${VIEW_LABELS[cloudView]}: ${problem}`);
      return;
    }
    const points = prepareCloudPoints(cloudView);
    if (!points) {
      showToast(
        cloudView === "viewCloud"
          ? "Move the area into view to see its cloud"
          : "Select something to see its cloud",
      );
      return;
    }
    const cloudShape = getCloudShape(cloudView);
    // The API finds the pixels of a similar selection from its search, and reads the
    // pixels of the view or of the polygons and cells from the code tiles
    const cloudSimilar = cloudView === "selectionCloud" ? similar : null;
    const positionsRequest = cloudSimilar
      ? fetchHighlightCloud(
          AREA_ID,
          cloudSimilar.query,
          cloudSimilar.threshold,
          metadata,
        )
      : fetchCloud(
          AREA_ID,
          cloudView === "viewCloud" && cloudShape
            ? buildSelection([cloudShape.shape.polygons[0].ring], [], metadata)
                .polygons
            : buildSelection(
                polygons.map(({ ring }) => ring),
                traceAllCells(),
                metadata,
              ).polygons,
          metadata,
        );
    const request = ++latestCloud;
    const now = clock();
    mapCamera = scene.getCamera();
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
      startTexture: null,
      endTexture: null,
      ...drawTransitionRandoms(),
    };
    transition = started;
    hoveredPoint = -1;
    selectedPoint = -1;
    shownView = cloudView;
    loading = "cloud";
    showView(shownView);
    showCloudTools(true);
    applyControls();
    showControls();
    animate();
    // The points and the positions arrive on their own, and the switch moves on with each
    let positions: CloudResult | null = null;
    let readPoints: CloudPoints | null = null;
    /** Settle the points once both have arrived, after at least a short float. */
    const settleWhenReady = () => {
      if (transition !== started || !positions || !readPoints || !cloud) {
        return;
      }
      const texture = createPositionTexture(readyDevice, positions.positions);
      cloud.positions = positions.positions;
      cloud.positionTexture = texture;
      cloud.explainedVariance = positions.explainedVariance;
      started.endTexture = texture;
      started.settleStart = Math.max(
        clock(),
        (started.burstStart ?? clock()) + TRANSITION_MIN_FLOAT_S,
      );
      started.cameraStart = started.settleStart;
      loading = null;
      showControls();
    };
    points
      .then((result) => {
        if (request !== latestCloud || transition !== started) {
          return;
        }
        readPoints = result;
        cloud = {
          data: buildCloudData(result),
          points: result,
          pixelSize:
            metadata.pixel_size_m *
            2 **
              chooseCloudLevel(
                metadata,
                cloudShape?.shape ?? { polygons, cells, similar },
              ),
          view: cloudView,
          positions: null,
          positionTexture: null,
          explainedVariance: [],
        };
        started.burstStart = clock();
        settleWhenReady();
        showControls();
        animate();
      })
      .catch((error: unknown) => failCloud(request, started, error));
    positionsRequest
      .then((result) => {
        if (request !== latestCloud) {
          return;
        }
        positions = result;
        settleWhenReady();
      })
      .catch((error: unknown) => failCloud(request, started, error));
  }

  /** Return from a cloud that failed to the map it left, the points settling back on the map. */
  function failCloud(
    request: number,
    failed: Transition,
    error: unknown,
  ): void {
    if (request !== latestCloud || transition !== failed) {
      return;
    }
    showToast(`No cloud. ${error instanceof Error ? error.message : error}`);
    loading = null;
    reverseToMap(mapView);
  }

  /** Turn a switch to the cloud whose points have not settled yet back to the map. */
  function reverseToMap(newView: ViewName): void {
    if (!transition || !mapCamera) {
      return;
    }
    const now = clock();
    latestCloud++;
    transition.toCloud = false;
    transition.endCloud = false;
    transition.endTexture = null;
    transition.settleStart =
      transition.burstStart === null
        ? now
        : Math.max(now, transition.burstStart + TRANSITION_MIN_FLOAT_S);
    // The camera hasn't left the map yet, so it stays where it is
    transition.fromCamera = scene.getCamera();
    transition.toCamera = mapCamera;
    transition.cameraStart = transition.settleStart;
    shownView = newView;
    mapView = newView;
    showView(shownView);
    showCloudTools(false);
    showControls();
    animate();
  }

  /** Switch from the cloud to a map view on one eased timeline: the camera glides back while the points lift, swirl and land on their pixels, the map fades in under them and they fade out. */
  function showMap(newView: ViewName): void {
    shownView = newView;
    mapView = newView;
    showView(shownView);
    showCloudTools(false);
    if (!cloud || !mapCamera) {
      showControls();
      render();
      return;
    }
    const now = clock();
    latestCloud++;
    loading = null;
    transition = {
      toCloud: false,
      returning: true,
      start: now,
      cameraStart: now,
      cameraDuration: TRANSITION_RETURN_S,
      fromCamera: scene.getCamera(),
      toCamera: mapCamera,
      burstStart: now,
      settleStart: now,
      settleDuration: TRANSITION_RETURN_S,
      startCloud: true,
      endCloud: false,
      startTexture: cloud.positionTexture,
      endTexture: null,
      ...drawTransitionRandoms(),
    };
    hoveredPoint = -1;
    // The map's tiles start loading for the view the camera returns to
    const mapViewport = scene.makeViewport(mapCamera);
    if (mapViewport) {
      setMapViewport(mapViewport);
      loadTiles();
    }
    applyControls();
    showControls();
    animate();
  }

  /** End a switch: the camera rests where it was going, and leaving the cloud frees it. Then a view picked during the switch is shown. */
  function finishTransition(): void {
    const finished = transition;
    if (!finished) {
      return;
    }
    transition = null;
    scene.setCamera(finished.toCamera);
    if (!finished.endCloud) {
      if (cloud) {
        freeCloud(cloud);
      }
      cloud = null;
      // The camera rests on the map again, which reports its view and loads its tiles
      if (mapCamera) {
        scene.setCamera(mapCamera);
      }
    }
    applyControls();
    showControls();
    render();
    const next = pendingView;
    pendingView = null;
    if (next && next !== shownView) {
      pickView(next);
    }
  }

  /** Show the view a visitor picks, turning a switch to a cloud back while its points still float, or after a switch in progress. Another cloud is reached only from a map view. */
  function pickView(newView: ViewName): void {
    if (newView === shownView && !transition) {
      return;
    }
    if (isCloudView(newView) && (cloud || transition)) {
      return;
    }
    if (transition) {
      if (
        transition.toCloud &&
        transition.settleStart === null &&
        !isCloudView(newView)
      ) {
        reverseToMap(newView);
      } else {
        pendingView = newView;
      }
      return;
    }
    if (isCloudView(newView)) {
      showCloud(newView);
    } else {
      showMap(newView);
    }
  }

  // SCENE AND POINTER

  const scene = createScene(
    sceneBounds(metadata),
    // The GPU is ready, so the textures that fill empty slots can be made
    (readyDevice) => {
      device = readyDevice;
      neutralStage1 = createScoreTexture(
        readyDevice,
        new Uint16Array(metadata.stage1_codes),
      );
      neutralStage2 = createScoreTexture(
        readyDevice,
        new Uint16Array(metadata.stage2_codes),
      );
      emptyMask = createSelectionMask(readyDevice, new Uint8Array(1), 1, 1);
      emptyPositions = createPositionTexture(readyDevice, new Uint16Array(3));
    },
    {
      // A click on a cloud point selects its pixel, a cell of the cloud's level
      onClick: (info) => {
        if (
          !cloud ||
          transition ||
          info.layer?.id !== "cloud" ||
          info.index < 0
        ) {
          return;
        }
        showRipple(info.x, info.y);
        const index = info.index;
        const { points } = cloud;
        const pointLevel = Math.round(
          Math.log2(cloud.pixelSize / metadata.pixel_size_m),
        );
        const cell = findCell(metadata, pointLevel, [
          points.positions[3 * index],
          points.positions[3 * index + 1],
        ]);
        if (cell === null) {
          return;
        }
        polygons = [];
        cells = new Map([[pointLevel, new Map([[cell, clock()]])]]);
        similar = null;
        clearMasks();
        changeSelection();
        selectedPoint = index;
        searchSelection();
      },
      onHover: (info) => {
        const point =
          cloud && !transition && info.layer?.id === "cloud" ? info.index : -1;
        if (point !== hoveredPoint) {
          hoveredPoint = point;
          render();
        }
      },
    },
    showViewport,
  );
  const deck = scene.deck;

  /** Return the point on the map plane under a point on the screen. */
  const toMap = (x: number, y: number): [number, number] | null => {
    if (!viewport) {
      return null;
    }
    return getMapPoint(viewport, x, y);
  };

  // The pixel and the polygon tool listen to the pointer on the map's canvas directly, and
  // act on a click. A press that moves pans the map. Clicks on the cloud go through deck.gl.
  window.addEventListener("pointerdown", (event) => {
    if (
      event.target !== deck.getCanvas() ||
      event.button !== 0 ||
      cloud ||
      transition
    ) {
      return;
    }
    showSearchPanel(false);
    const point = toMap(event.clientX, event.clientY);
    if (point) {
      press = { screen: [event.clientX, event.clientY], point };
    }
  });
  window.addEventListener("pointermove", (event) => {
    const onCanvas = event.target === deck.getCanvas();
    pointer = onCanvas ? toMap(event.clientX, event.clientY) : null;
    pointerScreen = onCanvas ? [event.clientX, event.clientY] : null;
    if (!cloud && !transition) {
      if (tool === "polygon") {
        applyControls();
      }
      animate();
    }
  });
  window.addEventListener("pointerup", (event) => {
    const ended = press;
    press = null;
    if (!ended || cloud || transition) {
      return;
    }
    // A press that moved panned the map
    const moved = Math.hypot(
      event.clientX - ended.screen[0],
      event.clientY - ended.screen[1],
    );
    if (moved >= CLICK_MAX_MOVE_PX) {
      return;
    }
    if (tool === "pixel") {
      if (clickPixel(ended.point)) {
        showRipple(event.clientX, event.clientY);
        searchSelection();
      }
      return;
    }
    // A click on the first vertex closes the polygon, and so does a second click on the
    // last vertex (a double click)
    const last = draft?.at(-1);
    const lastScreen = last && viewport?.project([last[0], last[1], 0]);
    if (
      isNearFirstVertex() ||
      (draft &&
        draft.length >= 3 &&
        lastScreen &&
        Math.hypot(
          lastScreen[0] - event.clientX,
          lastScreen[1] - event.clientY,
        ) < POLYGON_CLOSE_PX)
    ) {
      showRipple(event.clientX, event.clientY);
      closeDraft();
      return;
    }
    showRipple(event.clientX, event.clientY, true);
    draft = [...(draft ?? []), ended.point];
    showControls();
    render();
  });
  window.addEventListener("keydown", (event) => {
    // Keys typed into the search field belong to it
    const current = draft;
    if (event.target instanceof HTMLInputElement || !current) {
      return;
    }
    // Enter closes the polygon, Escape drops it and Backspace takes its last vertex back
    if (event.key === "Enter") {
      closeDraft();
    } else if (event.key === "Escape" || event.key === "Backspace") {
      draft =
        event.key === "Backspace" && current.length > 1
          ? current.slice(0, -1)
          : null;
      showControls();
      render();
    }
  });

  initPressFeedback();
  initTools({
    onTool: setTool,
    onSelectSimilar: () => {
      selectSimilar();
    },
    onClear: clearSelection,
    // The edit button leaves the cloud for the map it came from
    onEdit: () => pickView(mapView),
  });
  initSearch((category) =>
    showToast(`Search by category (${category}) is coming soon`),
  );
  // Reading a cloud's points starts when the pointer reaches its button, so they are
  // often ready when it is clicked
  initViewSwitch(pickView, (cloudView) => {
    if (!cloud && !transition && isCloudView(cloudView)) {
      prepareCloudPoints(cloudView)?.catch(() => {});
    }
  });
  initAboutPanel();
  showView(shownView);
  showTool(tool);
  applyControls();
  showReadout();
  showControls();
}

// Show a failed load on the page instead of only in the browser console
main().catch((error: unknown) =>
  showToast(`Could not load the area. ${error}`),
);

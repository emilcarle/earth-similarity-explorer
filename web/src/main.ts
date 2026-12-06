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
  fetchSelectionSearch,
  type Scores,
  type SearchResult,
} from "./api";
import { TileCache } from "./cache";
import { createPositionTexture, getCloudPlace } from "./cloud";
import { createScoreTexture, createSelectionMask } from "./codes";
import {
  type CloudSource,
  initAboutPanel,
  initCloudSource,
  initPressFeedback,
  initSearch,
  initShareSlider,
  initTools,
  initViewSwitch,
  type MapLabel,
  placeSlider,
  showCloudSource,
  showCloudTools,
  showLoading,
  showMapLabels,
  showQuery,
  showRipple,
  showSearchPanel,
  showSearchState,
  showSelectSimilar,
  showShareBreaks,
  showShareReadout,
  showToast,
  showTool,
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
import { fetchReleaseMetadata } from "./release";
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
  countPaintedPixels,
  type DrawnPolygon,
  drawSelectionMask,
  fillRectangle,
  findCell,
  findCellsOnLine,
  findPolygonProblem,
  findSelectionParts,
  getCellBounds,
  getCellLevel,
  getViewRing,
  type Ring,
  removeCell,
  type SelectionPart,
  traceCellPolygons,
} from "./selection";
import {
  AREA_ID,
  BRUSH_CURSOR,
  CLICK_MAX_MOVE_PX,
  CLOUD_AXIS_FONT,
  CLOUD_AXIS_LABEL_SIZE_PX,
  CLOUD_HALF_WIDTH_SHARE,
  CLOUD_ROTATION_X,
  ERASER_CURSOR,
  HIGHLIGHT_FADE_S,
  MAP_FADE_S,
  MAP_LABEL_HEIGHT_PX,
  MAP_LABEL_WIDTH_PX,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  POLYGON_CLOSE_PX,
  POLYGON_CURSOR,
  SELECTION_LABEL_MAX,
  SELECTION_LIFT_PX,
  SELECTION_RISE_S,
  SLIDER_GLIDE_MS,
  SLIDER_SHARE_POSITIONS,
  TILE_LOAD_DELAY_MS,
  TRANSITION_BURST_PX,
  TRANSITION_CAMERA_S,
  TRANSITION_MIN_FLOAT_S,
  TRANSITION_SETTLE_S,
  TRANSITION_SWIRL_PX,
  VIEW_ACCENTS,
  type ViewName,
} from "./settings";
import {
  describeShare,
  describeThreshold,
  getThreshold,
  listSliderBreaks,
  type SliderTable,
} from "./slider";
import {
  type CodeTile,
  chooseLevel,
  fetchCodeTile,
  findEmptyTiles,
  findHighlightedPixels,
  findVisibleTiles,
  getAncestorKeys,
  getChildTiles,
  getTileBounds,
  getTileKey,
  loadCodeTile,
} from "./tiles";

/** A search's scores on the GPU and on the CPU, and its slider table. */
type Search = {
  stage1Texture: Texture;
  stage2Texture: Texture;
  scores: Scores;
  table: SliderTable;
};

/** The search before the latest one, as its highlight looked when the latest arrived, kept while the latest fades in over it. */
type PreviousSearch = {
  stage1Texture: Texture;
  stage2Texture: Texture;
  threshold: number;
  rampTop: number;
};

/** A selection mask on the GPU, with its values kept so painted cells can be written into it. */
type SelectionMask = {
  texture: Texture;
  values: Float32Array;
  bounds: Bounds;
  width: number;
  height: number;
};

/** A cloud's points and what the page knows about them. The positions arrive from the API after the points. */
type Cloud = {
  data: CloudData;
  points: CloudPoints;
  pixelSize: number;
  source: CloudSource;
  positions: Uint16Array | null;
  positionTexture: Texture | null;
  explainedVariance: number[];
};

/** A switch between the map and the cloud, or between two clouds, timed in seconds on the page's clock. */
type Transition = {
  // Whether the switch goes to a cloud, and whether the map was shown when it began
  toCloud: boolean;
  fromMap: boolean;
  start: number;
  // The camera glides from one view state to another from cameraStart on
  cameraStart: number;
  fromCamera: OrbitViewState;
  toCamera: OrbitViewState;
  // The points burst once they exist, and settle once their end places are known
  burstStart: number | null;
  settleStart: number | null;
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

/** Return the page's clock, seconds since the page loaded. */
function clock(): number {
  return performance.now() / 1000;
}

/** Load the area's release, draw the imagery and code tiles in view, search on every selection, and move between the map and the cloud of the selection or the view. */
async function main(): Promise<void> {
  // The cloud's axis labels are drawn on the GPU in the page's font for numbers, which
  // must be loaded first
  await document.fonts.load(`${CLOUD_AXIS_LABEL_SIZE_PX}px ${CLOUD_AXIS_FONT}`);
  const metadata = await fetchReleaseMetadata(AREA_ID);
  const projection = createProjection(metadata);
  const rasterBounds = sceneBounds(metadata);
  // The coarsest level's tiles stay loaded, so a missing tile always has a stand-in
  const coarsestLevel = metadata.tiles.length - 1;
  // Every tile the release has, to find the finer tiles that can stand in for a missing one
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

  // SELECTION. The drawn polygons, the painted cells, the polygon whose vertices are being
  // placed, and the selections as the labels count them. The version goes up with every
  // change, which tells a prepared cloud that it is out of date.
  let polygons: DrawnPolygon[] = [];
  let cells: Cells = new Map();
  let parts: SelectionPart[] = [];
  let draft: Ring | null = null;
  let selectionVersion = 0;
  // The time until which selected pixels are still rising or sinking
  let liftsUntil = 0;
  // Which pixels of each code tile are selected and when, made when a tile is first drawn
  // with a selection, by the tile's key
  const selectionMasks = new Map<string, SelectionMask>();

  // TOOLS AND POINTER. The tool, the keys held, a brush stroke or press in progress, and
  // where the pointer is on the map (scene coordinates) and on the screen.
  let tool: Tool = "brush";
  let spaceHeld = false;
  let altHeld = false;
  let press: {
    screen: [number, number];
    last: [number, number];
    painted: boolean;
  } | null = null;
  let pointer: [number, number] | null = null;
  let pointerScreen: [number, number] | null = null;

  // VIEW AND TILES. Loaded tiles, and the pyramid level, imagery zoom and tiles the map's
  // view needs. The map's latest viewport places the labels and is the cloud's view.
  const onError = (error: unknown) => showToast(`${error}`);
  const codeTiles = new TileCache<CodeTile>(MAX_CACHED_TILES, render, onError);
  const imageryTiles = new TileCache<ImageryTile>(
    MAX_CACHED_IMAGERY_TILES,
    render,
    onError,
  );
  let level = 0;
  let zoom = 0;
  let neededCodeTiles: [number, number][] = [];
  let emptyTiles: [number, number][] = [];
  let imageryZoom = 0;
  let neededImageryTiles: [number, number][] = [];
  let loadTimer: number | undefined;
  let view: Bounds = rasterBounds;
  let viewport: Viewport | null = null;

  // VIEWS AND CLOUD. The view shown, the map view the cloud returns to and the map's
  // camera to return to. The cloud, a cloud that dissolves while a new one forms, the
  // switch in progress, a view picked during it, and the cloud point under the pointer and
  // clicked. Every cloud request gets the next number, like searches.
  let shownView: ViewName = "imagery";
  let mapView: ViewName = "imagery";
  let mapCamera: OrbitViewState | null = null;
  let cloud: Cloud | null = null;
  // Where the points of the cloud shown or being built come from
  let cloudSource: CloudSource = "view";
  let dissolving: { cloud: Cloud; start: number } | null = null;
  let transition: Transition | null = null;
  let pendingView: ViewName | null = null;
  let hoveredPoint = -1;
  let selectedPoint = -1;
  let latestCloud = 0;
  // The points prepared for the latest cloud (also when the pointer reaches the cloud's
  // button), by what they show
  let preparedPoints: { key: string; points: Promise<CloudPoints> } | null =
    null;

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

  /** Return how the query card names the selection, as polygons and pixels. */
  function describeSelection(): string {
    const pixelCount = countPaintedPixels(cells);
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

  /** Return whether anything is selected. */
  function hasSelection(): boolean {
    return polygons.length > 0 || [...cells.values()].some((c) => c.size > 0);
  }

  /** Show in the dock what the slider highlights. */
  function showReadout(): void {
    const table = search?.table ?? null;
    const share = describeShare(sliderPosition, table);
    showShareReadout(share, describeThreshold(sliderPosition, table));
    placeSlider(sliderPosition, share);
  }

  /** Show in the query card what the search is based on, the loading bar, the hint, the cloud's source switch and which tools can act. */
  function showControls(): void {
    showLoading(loading !== null);
    showSearchState(
      search !== null,
      search === null && !cloud && !transition && !hasSelection() && !draft,
    );
    showSelectSimilar(search !== null && !cloud && !transition);
    if (loading === "cloud") {
      showQuery(
        "Building the cloud of",
        cloudSource === "view" || !hasSelection()
          ? "The view"
          : describeSelection(),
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
    showCloudSource(shownView === "cloud", cloudSource, hasSelection());
    const countLabel = document.querySelector("#cloud-source > span");
    if (countLabel) {
      countLabel.textContent = cloud
        ? `${cloud.points.count.toLocaleString("en")} points from`
        : "Points from";
    }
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
        clamp01((now - transition.cameraStart) / TRANSITION_CAMERA_S),
      );
      scene.setCamera(
        interpolateCamera(transition.fromCamera, transition.toCamera, cameraT),
      );
      if (
        transition.settleStart !== null &&
        now - transition.settleStart >= TRANSITION_SETTLE_S &&
        cameraT >= 1
      ) {
        finishTransition();
      }
    }
    if (dissolving && now - dissolving.start > TRANSITION_SETTLE_S) {
      freeCloud(dissolving.cloud);
      dissolving = null;
    }
    // Free the previous search's textures once the latest has faded in
    if (previous && now - fadeStart > HIGHLIGHT_FADE_S) {
      retire(previous.stage1Texture);
      retire(previous.stage2Texture);
      previous = null;
    }
    // Free the masks once sunk pixels lie flat and nothing is selected any more
    if (now > liftsUntil && !hasSelection() && selectionMasks.size > 0) {
      clearMasks();
    }
    // The textures retired before this redraw are free to go once it has set new layers
    const freed = retired;
    retired = [];
    render();
    for (const texture of freed) {
      texture.destroy();
    }
    if (
      transition ||
      dissolving ||
      previous ||
      now < liftsUntil ||
      retired.length > 0
    ) {
      animate();
    }
  }

  /** Return what a switch looks like now: how far the points have settled, the strength of their burst and swirls, and the opacity of the map and of the cloud's axes. */
  function describeTransition(now: number) {
    if (!transition) {
      return {
        settle: 1,
        burst: 0,
        swirl: 0,
        mapOpacity: cloud ? 0 : 1,
        axesOpacity: 1,
        colorMix: 1,
      };
    }
    const settle =
      transition.settleStart === null
        ? 0
        : easeInOut(
            clamp01((now - transition.settleStart) / TRANSITION_SETTLE_S),
          );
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
    // Leaving the map, the map fades as the points burst. Going to the map, it fades in
    // as they arrive. A switch turned back on its way does both.
    const fadingOut = !transition.fromMap
      ? 0
      : transition.burstStart === null
        ? 1
        : 1 - clamp01(age / MAP_FADE_S);
    const fadingIn = transition.toCloud ? 0 : clamp01((settle - 0.6) / 0.4);
    const mapOpacity = Math.max(fadingOut, fadingIn);
    const colorMix =
      Number(transition.startCloud) +
      (Number(transition.endCloud) - Number(transition.startCloud)) * settle;
    return {
      settle,
      burst,
      swirl,
      mapOpacity,
      axesOpacity: transition.endCloud ? settle : 1 - settle,
      colorMix,
    };
  }

  // SELECTION MASKS

  /** Free every selection mask, which are made again from the selection when tiles are drawn. */
  function clearMasks(): void {
    for (const mask of selectionMasks.values()) {
      retire(mask.texture);
    }
    selectionMasks.clear();
  }

  /** Return which pixels of a code tile are selected and when, made the first time the tile is drawn with a selection, or null without one. */
  function getSelectionMask(tile: CodeTile): Texture | null {
    const key = getTileKey(tile.level, tile.col, tile.row);
    const existing = selectionMasks.get(key);
    if (existing) {
      return existing.texture;
    }
    if (!hasSelection() || !device) {
      return null;
    }
    const { width, height } = tile.texture;
    const bounds = getTileBounds(metadata, tile.level, tile.col, tile.row);
    const values = drawSelectionMask(
      polygons,
      cells,
      metadata,
      bounds,
      width,
      height,
    );
    const texture = createSelectionMask(device, values, width, height);
    selectionMasks.set(key, { texture, values, bounds, width, height });
    return texture;
  }

  /** Write rectangles of selection times into every mask they reach, which keeps the times of all other pixels. */
  function writeIntoMasks(rectangles: [Bounds, number][]): void {
    for (const mask of selectionMasks.values()) {
      const [left, bottom, right, top] = mask.bounds;
      let changed = false;
      for (const [rectangle, time] of rectangles) {
        if (
          rectangle[0] < right &&
          rectangle[2] > left &&
          rectangle[1] < top &&
          rectangle[3] > bottom
        ) {
          fillRectangle(
            mask.values,
            mask.width,
            mask.height,
            mask.bounds,
            rectangle,
            time,
          );
          changed = true;
        }
      }
      if (changed) {
        mask.texture.writeData(mask.values);
      }
    }
  }

  /** Note a change of the selection: count its parts again, keep animating while pixels rise or sink, and show it. */
  function changeSelection(): void {
    selectionVersion++;
    parts = findSelectionParts(polygons, cells, metadata);
    liftsUntil = clock() + SELECTION_RISE_S + 0.4;
    showControls();
    animate();
  }

  // MAP LAYERS

  /** Return the imagery layers over the backdrop, with loaded coarser tiles standing in under missing ones. */
  function imageryLayers(opacity: number): Layer[] {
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
        continue;
      }
      // The nearest loaded coarser tile that contains the missing one
      const standIn = getImageryAncestorKeys(imageryZoom, x, y)
        .map((key) => imageryTiles.get(key))
        .find((ancestor) => ancestor !== undefined);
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
          imageryTileLayer(tile, projection, mapView === "heatmap", opacity),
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
  function codeLayers(opacity: number, now: number): Layer[] {
    const table = search?.table ?? null;
    const props = {
      ...getSearchProps(now),
      emptyMask,
      now,
      accentColor: VIEW_ACCENTS[mapView],
      heatmap: mapView === "heatmap",
      // The heatmap's ramp ends at the similarity of the smallest share the slider offers
      rampTop: getThreshold(SLIDER_SHARE_POSITIONS - 1, table),
      previousRampTop: previous?.rampTop ?? Number.POSITIVE_INFINITY,
    };
    /** Return the layer of a loaded tile, drawn on its own square. */
    const loadedLayer = (tile: CodeTile) =>
      codeTileLayer(
        tile,
        getTileBounds(metadata, tile.level, tile.col, tile.row),
        { ...props, selectionMask: getSelectionMask(tile) },
        opacity,
      );
    const layers = neededCodeTiles.flatMap(([col, row]): Layer[] => {
      const tile = codeTiles.get(getTileKey(level, col, row));
      if (tile) {
        return [loadedLayer(tile)];
      }
      // Zoomed out from a finer level, the finer tiles that make up the missing one are
      // usually loaded, and show its pixels without coarsening them
      const children =
        level > 0
          ? getChildTiles(col, row)
              .filter(([childCol, childRow]) =>
                releaseTiles.has(getTileKey(level - 1, childCol, childRow)),
              )
              .map(([childCol, childRow]) =>
                codeTiles.get(getTileKey(level - 1, childCol, childRow)),
              )
          : [];
      const loadedChildren = children.filter((child) => child !== undefined);
      if (children.length > 0 && loadedChildren.length === children.length) {
        return loadedChildren.map(loadedLayer);
      }
      // Otherwise the nearest loaded coarser tile that contains the missing one, with the
      // mask of that tile since the stand-in shows part of its texture, under the finer
      // tiles that are loaded
      const standIn = getAncestorKeys(metadata, level, col, row)
        .map((ancestorKey) => codeTiles.get(ancestorKey))
        .find((ancestor) => ancestor !== undefined);
      const standInLayers = standIn
        ? [
            standInLayer(
              standIn,
              level,
              col,
              row,
              getTileBounds(metadata, level, col, row),
              { ...props, selectionMask: getSelectionMask(standIn) },
              opacity,
            ),
          ]
        : [];
      return [...standInLayers, ...loadedChildren.map(loadedLayer)];
    });
    // Free the masks of tiles no longer drawn once there are more than tiles on the GPU
    if (selectionMasks.size > MAX_CACHED_TILES) {
      const drawn = new Set(
        layers.map(
          (layer) =>
            (layer.props as { selectionMask?: Texture | null }).selectionMask,
        ),
      );
      for (const [key, mask] of selectionMasks) {
        if (!drawn.has(mask.texture)) {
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
    // in the squares of the tile grid without area and in the code tiles' outside pixels
    const emptySquares = emptyTiles.map(([col, row]) =>
      getTileBounds(metadata, level, col, row),
    );
    const layers: Layer[] = [
      ...imageryLayers(opacity),
      backgroundLayer(
        [...getFrameAround(rasterBounds), ...emptySquares],
        opacity,
      ),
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
    // The brush lights the cell it would paint, the polygon tool nothing but its draft
    if (pointer && tool === "brush" && !spaceHeld) {
      const cellLevel = getCellLevel(metadata, zoom);
      const index = findCell(metadata, cellLevel, pointer);
      if (index !== null) {
        layers.push(
          ...hoverCellLayers(getCellBounds(metadata, cellLevel, index)),
        );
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
    // A cloud that gives way to a new one bursts apart and fades
    if (dissolving) {
      const age = now - dissolving.start;
      layers.push(
        cloudLayer(
          "dissolving-cloud",
          dissolving.cloud.data,
          {
            ...getSearchProps(now),
            startPositionTexture:
              dissolving.cloud.positionTexture ?? emptyPositions,
            endPositionTexture:
              dissolving.cloud.positionTexture ?? emptyPositions,
            startCloud: true,
            endCloud: true,
            settle: 0,
            burst: TRANSITION_BURST_PX * 2 * clamp01(age / 0.5),
            swirl: TRANSITION_SWIRL_PX * clamp01(age / 0.8),
            scatterSize: 2 ** -(scene.getCamera().zoom as number),
            time: age,
            seed: [0.3, 0.6, 0.9, 0.1],
            swipe: [0, 0, 0.4],
            colorMix: 1,
            selectedPoint: -1,
            halfWidth: cloudHalfWidth,
            pixelSize: dissolving.cloud.pixelSize,
          },
          1 - clamp01(age / 0.7),
          false,
        ),
      );
    }
    // The points appear once they exist, and only burst on the map once the switch begins
    if (cloud && (!transition || transition.burstStart !== null)) {
      layers.push(pointLayer("cloud", cloud, state, now, 1));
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
    // The label points at the raised top of the selection, a lift above the ground
    const candidates = parts.map((part, i) => {
      const [x, y] = currentViewport.project([part.top[0], part.top[1], 0]);
      return {
        x,
        y: y - SELECTION_LIFT_PX,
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
    zoom = viewport.zoom;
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

  /** Find the tiles a new view needs, redraw at once with those loaded and schedule loading the others. */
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
    };
    fadeStart = now;
    // The slider keeps its position, which now stands for this search's thresholds
    showReadout();
    showShareBreaks(listSliderBreaks(search.table), glideSlider, true);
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

  /** Return the outlines of all painted cells, level by level. */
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
    if (!hasSelection()) {
      clearSearch();
      return;
    }
    const built = buildSelection(
      polygons.map(({ ring }) => ring),
      traceAllCells(),
      metadata,
    );
    if (built.droppedParts > 0) {
      showToast(
        `Searching from the ${built.selection.coordinates.length} largest parts of the selection`,
      );
    }
    const searchNumber = ++latestSearch;
    loading = "search";
    showControls();
    try {
      const result = await fetchSelectionSearch(
        AREA_ID,
        built.selection,
        metadata,
      );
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

  /** Paint or erase the cells a stroke passes from one point to the next, and show them rise or sink at once. */
  function paintStroke(
    from: [number, number],
    to: [number, number],
    erase: boolean,
  ): boolean {
    const cellLevel = getCellLevel(metadata, zoom);
    const now = clock();
    const changed: [Bounds, number][] = [];
    for (const index of findCellsOnLine(metadata, cellLevel, from, to)) {
      const bounds = getCellBounds(metadata, cellLevel, index);
      if (erase) {
        // An erased pixel sinks from now on, which a negative time tells the GPU
        if (removeCell(cells, metadata, cellLevel, index)) {
          changed.push([bounds, -now]);
        }
      } else if (addCell(cells, metadata, cellLevel, index, now)) {
        changed.push([bounds, now]);
      }
    }
    if (changed.length === 0) {
      return false;
    }
    // The pixels go straight into the masks drawn now, so they rise in this frame
    writeIntoMasks(changed);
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
    polygons = [...polygons, { ring: finished, time: clock() }];
    // A new polygon reaches many tiles, so the masks are made again from the selection
    clearMasks();
    selectedPoint = -1;
    changeSelection();
    applyControls();
    searchSelection();
  }

  /** Remove the selection, which sinks back onto the map, and its highlight. */
  function clearSelection(): void {
    const now = clock();
    // Every selected pixel sinks from now on, which a negative time tells the GPU
    for (const mask of selectionMasks.values()) {
      for (let pixel = 0; pixel < mask.values.length; pixel++) {
        if (mask.values[pixel] > 0) {
          mask.values[pixel] = -now;
        }
      }
      mask.texture.writeData(mask.values);
    }
    polygons = [];
    cells = new Map();
    draft = null;
    selectedPoint = -1;
    changeSelection();
    clearSearch();
    applyControls();
  }

  /** Make the pixels the slider highlights in view the selection, as cells of the brush's coarseness, and search on them. */
  async function selectSimilar(): Promise<void> {
    const current = search;
    if (!current || cloud || transition) {
      return;
    }
    const cellLevel = getCellLevel(metadata, zoom);
    const threshold = getThreshold(sliderPosition, current.table);
    const tiles = findVisibleTiles(metadata, cellLevel, view);
    loading = "search";
    showControls();
    const pngs = await Promise.all(
      tiles.map(([col, row]) => fetchCodeTile(AREA_ID, cellLevel, col, row)),
    );
    // The highlighted pixels of each tile in view, as cells of the same level. A tile's
    // pixel at column c and row r is the cell at column tile column × tile size + c.
    const now = clock();
    const levelCells = new Map<number, number>();
    const columns = Math.ceil(metadata.width / 2 ** cellLevel);
    pngs.forEach((png, i) => {
      const [tileCol, tileRow] = tiles[i];
      for (const [col, row] of findHighlightedPixels(
        png,
        current.scores,
        threshold,
        metadata,
      )) {
        const index =
          (tileRow * metadata.tile_size_px + row) * columns +
          tileCol * metadata.tile_size_px +
          col;
        // Keep the cells in view, which rise one after the other within a quarter second
        const [left, bottom, right, top] = getCellBounds(
          metadata,
          cellLevel,
          index,
        );
        if (
          right > view[0] &&
          left < view[2] &&
          top > view[1] &&
          bottom < view[3]
        ) {
          levelCells.set(index, now + Math.random() * 0.25);
        }
      }
    });
    loading = null;
    if (levelCells.size === 0) {
      showToast("Nothing highlighted in view");
      showControls();
      return;
    }
    polygons = [];
    cells = new Map([[cellLevel, levelCells]]);
    draft = null;
    clearMasks();
    selectedPoint = -1;
    changeSelection();
    searchSelection();
  }

  // CONTROLS

  /** Set what a drag does and the cursor, from the view, the tool and the keys held. */
  function applyControls(): void {
    let mode: DragMode = "paint";
    let cursor = BRUSH_CURSOR;
    if (transition) {
      mode = "off";
      cursor = "default";
    } else if (cloud) {
      mode = "orbit";
      cursor = "grab";
    } else if (spaceHeld) {
      mode = "pan";
      cursor = "grab";
    } else if (tool === "polygon") {
      mode = "pan";
      cursor = isNearFirstVertex() ? "pointer" : POLYGON_CURSOR;
    } else if (altHeld) {
      // A drag with Alt erases, so it mustn't tilt the camera as modifier keys do
      mode = "off";
      cursor = ERASER_CURSOR;
    }
    setDragMode(deck, mode, cursor);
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

  /** Return the ground a cloud of a source shows, and the selection its points are marked by. */
  function getCloudShape(source: CloudSource): {
    shape: SelectionShape;
    marks: SelectionShape | null;
    key: string;
  } | null {
    if (source === "selection") {
      return hasSelection()
        ? {
            shape: { polygons, cells },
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
      shape: { polygons: [{ ring: viewRing, time: 1 }], cells: new Map() },
      marks: hasSelection() ? { polygons, cells } : null,
      key: `view:${JSON.stringify(viewRing)}:${selectionVersion}`,
    };
  }

  /** Return the points of a cloud of a source, read again only when what they show has changed. */
  function prepareCloudPoints(
    source: CloudSource,
  ): Promise<CloudPoints> | null {
    const cloudShape = getCloudShape(source);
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

  /** Return the cloud's source for a switch to the cloud: the selection when it is large enough for a cloud, otherwise the view. */
  function chooseCloudSource(): CloudSource {
    // A cloud needs pixels of many different kinds, which a few painted pixels lack
    return polygons.length > 0 || countPaintedPixels(cells) >= 400
      ? "selection"
      : "view";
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

  /** Switch to the cloud of a source at once: the camera starts to glide, the points burst as soon as they are read, float while the API places them and then settle in the cloud. From another cloud, that cloud dissolves. */
  function showCloud(source: CloudSource): void {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    const points = prepareCloudPoints(source);
    if (!points) {
      showToast(
        source === "view"
          ? "Move the area into view to see its cloud"
          : "Select something to see its cloud",
      );
      return;
    }
    const cloudShape = getCloudShape(source);
    const built =
      source === "view" && cloudShape
        ? buildSelection([cloudShape.shape.polygons[0].ring], [], metadata)
        : buildSelection(
            polygons.map(({ ring }) => ring),
            traceAllCells(),
            metadata,
          );
    const request = ++latestCloud;
    const now = clock();
    const fromCloud = cloud !== null;
    cloudSource = source;
    if (cloud) {
      // The cloud shown dissolves while the new one forms
      if (dissolving) {
        freeCloud(dissolving.cloud);
      }
      dissolving = { cloud, start: now };
      cloud = null;
    } else {
      mapCamera = scene.getCamera();
    }
    const camera = scene.getCamera();
    const started: Transition = {
      toCloud: true,
      fromMap: !fromCloud,
      start: now,
      cameraStart: now,
      fromCamera: camera,
      toCamera: fromCloud
        ? camera
        : areaViewState(rasterBounds, CLOUD_ROTATION_X),
      burstStart: null,
      settleStart: null,
      startCloud: false,
      endCloud: true,
      startTexture: null,
      endTexture: null,
      ...drawTransitionRandoms(),
    };
    transition = started;
    hoveredPoint = -1;
    selectedPoint = -1;
    shownView = "cloud";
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
                cloudShape?.shape ?? { polygons, cells },
              ),
          source,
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
    fetchCloud(AREA_ID, built.selection, metadata)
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
    transition.fromCamera = scene.getCamera();
    transition.toCamera = mapCamera;
    transition.cameraStart = now;
    transition.settleStart =
      transition.burstStart === null
        ? now
        : Math.max(now, transition.burstStart + TRANSITION_MIN_FLOAT_S);
    shownView = newView;
    mapView = newView;
    showView(shownView);
    showCloudTools(false);
    showControls();
    animate();
  }

  /** Switch from the cloud to a map view: the points burst, float a moment and settle on the map as it fades in, while the camera glides back. */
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
      fromMap: false,
      start: now,
      cameraStart: now,
      fromCamera: scene.getCamera(),
      toCamera: mapCamera,
      burstStart: now,
      settleStart: now + TRANSITION_MIN_FLOAT_S,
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

  /** Show the view a visitor picks, turning a switch to the cloud back while its points still float, or after a switch in progress. */
  function pickView(newView: ViewName): void {
    if (newView === shownView && !transition) {
      return;
    }
    if (transition) {
      if (
        transition.toCloud &&
        transition.settleStart === null &&
        newView !== "cloud"
      ) {
        reverseToMap(newView);
      } else {
        pendingView = newView;
      }
      return;
    }
    if (newView === "cloud") {
      showCloud(chooseCloudSource());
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
      emptyMask = createSelectionMask(readyDevice, new Float32Array(1), 1, 1);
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

  // The brush and the polygon tool listen to the pointer on the map's canvas directly, so
  // a press shows at once and a drag paints. Clicks on the cloud go through deck.gl.
  window.addEventListener("pointerdown", (event) => {
    // A drag with Shift, Ctrl or Cmd tilts the camera instead
    if (
      event.target !== deck.getCanvas() ||
      event.button !== 0 ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      cloud ||
      transition ||
      spaceHeld
    ) {
      return;
    }
    showSearchPanel(false);
    const point = toMap(event.clientX, event.clientY);
    if (!point) {
      return;
    }
    press = {
      screen: [event.clientX, event.clientY],
      last: point,
      painted: false,
    };
    if (tool === "brush") {
      // The ring and the selected pixel show in the frame of the press
      showRipple(event.clientX, event.clientY);
      press.painted = paintStroke(point, point, altHeld);
    }
  });
  window.addEventListener("pointermove", (event) => {
    const onCanvas = event.target === deck.getCanvas();
    const point = onCanvas ? toMap(event.clientX, event.clientY) : null;
    pointer = point;
    pointerScreen = onCanvas ? [event.clientX, event.clientY] : null;
    if (press && tool === "brush" && point) {
      if (paintStroke(press.last, point, altHeld)) {
        press.painted = true;
      }
      press.last = point;
    }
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
    if (tool === "brush") {
      // A stroke that changed the selection searches once it ends
      if (ended.painted) {
        searchSelection();
      }
      return;
    }
    // The polygon tool places a vertex on a click, and a drag pans the map
    const moved = Math.hypot(
      event.clientX - ended.screen[0],
      event.clientY - ended.screen[1],
    );
    if (moved >= CLICK_MAX_MOVE_PX) {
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
    draft = [...(draft ?? []), ended.last];
    showControls();
    render();
  });
  // The right button tilts the map, so its menu stays closed over the map
  window.addEventListener("contextmenu", (event) => {
    if (event.target === deck.getCanvas()) {
      event.preventDefault();
    }
  });
  window.addEventListener("keydown", (event) => {
    // Keys typed into the search field belong to it
    if (event.target instanceof HTMLInputElement) {
      return;
    }
    if (event.key === " " && !spaceHeld) {
      spaceHeld = true;
      event.preventDefault();
      // A focused button would take the released space as a click
      if (document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
      }
      applyControls();
      render();
    }
    if (event.key === "Alt") {
      altHeld = true;
      applyControls();
    }
    if (draft && event.key === "Enter") {
      closeDraft();
    }
    if (draft && event.key === "Escape") {
      draft = null;
      showControls();
      render();
    }
    if (draft && event.key === "Backspace") {
      draft = draft.length > 1 ? draft.slice(0, -1) : null;
      showControls();
      render();
    }
  });
  window.addEventListener("keyup", (event) => {
    if (event.key === " ") {
      spaceHeld = false;
      applyControls();
      render();
    }
    if (event.key === "Alt") {
      altHeld = false;
      applyControls();
    }
  });
  // Keys let go of while the page had no focus would stay held
  window.addEventListener("blur", () => {
    spaceHeld = false;
    altHeld = false;
    applyControls();
  });

  initPressFeedback();
  initTools({
    onTool: setTool,
    onSelectSimilar: () => {
      selectSimilar().catch((error: unknown) => {
        loading = null;
        showControls();
        showToast(`Could not select. ${error}`);
      });
    },
    onClear: clearSelection,
    // The edit button leaves the cloud for the map it came from
    onEdit: () => pickView(mapView),
  });
  initSearch((category) =>
    showToast(`Search by category (${category}) is coming soon`),
  );
  initCloudSource((source) => {
    if (!transition && cloud && source !== cloud.source) {
      showCloud(source);
    }
  });
  // Reading a cloud's points starts when the pointer reaches the cloud's button, so they
  // are often ready when it is clicked
  initViewSwitch(pickView, () => {
    if (!cloud && !transition) {
      prepareCloudPoints(chooseCloudSource())?.catch(() => {});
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

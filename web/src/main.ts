import "./style.css";
import type {
  Layer,
  OrbitViewState,
  PickingInfo,
  Viewport,
} from "@deck.gl/core";
import type { BitmapLayerPickingInfo } from "@deck.gl/layers";
import type { Device, Texture } from "@luma.gl/core";
import {
  fetchCloud,
  fetchPixelSearch,
  fetchSelectionSearch,
  type SearchResult,
} from "./api";
import { TileCache } from "./cache";
import { createPositionTexture } from "./cloud";
import { createScoreTexture } from "./codes";
import {
  enableDrawButton,
  initCloudButton,
  initDrawButtons,
  initShareSlider,
  showCloudButton,
  showShareBreaks,
  showShareLabel,
  showStatus,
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
import { buildCloudPoints } from "./points";
import { fetchReleaseMetadata } from "./release";
import {
  areaViewState,
  type Bounds,
  backgroundLayer,
  buildCloudData,
  type CloudData,
  cloudAxesLayers,
  cloudLayer,
  codeTileLayer,
  createScene,
  drawnPolygonsLayer,
  getFrameAround,
  imageryTileLayer,
  lassoLayer,
  sceneBounds,
  setDragMode,
  standInLayer,
  visibleBounds,
} from "./scene";
import {
  addLassoPoint,
  buildSelection,
  findLassoProblem,
  getViewRing,
  type Ring,
} from "./selection";
import {
  AREA_ID,
  CLOUD_HALF_WIDTH_SHARE,
  CLOUD_ROTATION_X,
  LASSO_MIN_STEP_PX,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  TILE_LOAD_DELAY_MS,
} from "./settings";
import {
  describePosition,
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
  getTileBounds,
  getTileKey,
  loadCodeTile,
  readCodePair,
} from "./tiles";

// What the status line suggests on the map and in the cloud
const MAP_HINT = "Click a place or draw polygons to find similar ones";
const CLOUD_HINT =
  "Click a point to find similar places. Drag to turn the cloud";

/** Load the area's release, draw the imagery and code tiles in view, search on every click and every drawn polygon, and switch to the cloud of the polygons or the view. */
async function main(): Promise<void> {
  const metadata = await fetchReleaseMetadata(AREA_ID);
  const projection = createProjection(metadata);
  const rasterBounds = sceneBounds(metadata);
  // The coarsest level's tiles stay loaded, so a missing tile always has a stand-in
  const coarsestLevel = metadata.tiles.length - 1;
  // The imagery tiles of a coarse zoom over the whole area also stay loaded and are drawn
  // under all others, so a tile still loading never leaves a hole
  const backdropZoom = chooseBackdropZoom(projection, rasterBounds);
  const backdropTiles = findImageryTiles(
    projection,
    rasterBounds,
    rasterBounds,
    backdropZoom,
  );

  // What the page shows. Clicks, drawing, the slider and the camera change it, then
  // render() redraws.
  let device: Device | null = null;
  let stage1ScoreTexture: Texture | null = null;
  let stage2ScoreTexture: Texture | null = null;
  let searched = false;
  let queryCodes: [number, number] | null = null;
  // The draw mode, the drawn polygons and the lasso while it is drawn
  let drawing = false;
  let rings: Ring[] = [];
  let lasso: Ring | null = null;
  // Every search gets the next number, so the answer to an older one that arrives late
  // doesn't replace a newer highlight
  let latestSearch = 0;
  // The slider's position, and the latest search's threshold and share at every position
  let sliderTable: SliderTable | null = null;
  // A move of the slider or a click on one of its breaks picks another threshold
  const moveSlider = (position: number) => {
    sliderPosition = position;
    showShareLabel(describePosition(sliderPosition, sliderTable));
    render();
  };
  let sliderPosition = initShareSlider(moveSlider);
  showShareLabel(describePosition(sliderPosition, sliderTable));
  // Loaded tiles, and the pyramid level, imagery zoom and tiles the current view needs
  const onError = (error: unknown) => showStatus(`${error}`);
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
  // The part of the map plane in view, the cloud's selection when nothing is drawn
  let view: Bounds = rasterBounds;
  // The cloud while it is shown, its points, the position of every code, the width of its
  // pixels and its axes' explained variance, and the map's camera to return to. Every
  // cloud request gets the next number, like searches.
  let cloud: {
    data: CloudData;
    codes: Float32Array;
    positionTexture: Texture;
    pixelSize: number;
    explainedVariance: number[];
  } | null = null;
  let mapCamera: OrbitViewState | null = null;
  let latestCloud = 0;
  // Positions of ±1 in the cloud lie this far from its centre in scene metres
  const cloudHalfWidth =
    ((metadata.width * metadata.pixel_size_m) / 2) * CLOUD_HALF_WIDTH_SHARE;

  /** Return the imagery layers over the backdrop, with loaded coarser tiles standing in under missing ones. */
  function imageryLayers(): Layer[] {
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
        layers.set(key, imageryTileLayer(tile, projection));
      }
    }
    return [...layers.values()];
  }

  /** Return the code tile layers, with loaded coarser tiles standing in for missing ones. */
  function codeLayers(): Layer[] {
    const props = {
      release: metadata,
      stage1ScoreTexture,
      stage2ScoreTexture,
      threshold: getThreshold(sliderPosition, sliderTable),
      searched,
      queryCodes,
    };
    return neededCodeTiles.flatMap(([col, row]) => {
      const key = getTileKey(level, col, row);
      const bounds = getTileBounds(metadata, level, col, row);
      const tile = codeTiles.get(key);
      if (tile) {
        return codeTileLayer(tile, bounds, props);
      }
      // The nearest loaded coarser tile that contains the missing one
      const standIn = getAncestorKeys(metadata, level, col, row)
        .map((ancestorKey) => codeTiles.get(ancestorKey))
        .find((ancestor) => ancestor !== undefined);
      if (!standIn) {
        return [];
      }
      return standInLayer(standIn, level, col, row, bounds, props);
    });
  }

  /** Hand the loaded tiles and the search state to deck.gl, the imagery under the background and the code tiles, or the cloud's points while the cloud is shown. */
  function render(): void {
    if (cloud) {
      deck.setProps({
        layers: [
          cloudLayer(cloud.data, {
            release: metadata,
            positionTexture: cloud.positionTexture,
            stage1ScoreTexture,
            stage2ScoreTexture,
            threshold: getThreshold(sliderPosition, sliderTable),
            searched,
            queryCodes,
            halfWidth: cloudHalfWidth,
            pixelSize: cloud.pixelSize,
          }),
          ...cloudAxesLayers(cloudHalfWidth, cloud.explainedVariance),
        ],
      });
      return;
    }
    // Outside the area the page's background covers the imagery, around the raster,
    // in the squares of the tile grid without area and in the code tiles' outside pixels
    const emptySquares = emptyTiles.map(([col, row]) =>
      getTileBounds(metadata, level, col, row),
    );
    deck.setProps({
      layers: [
        ...imageryLayers(),
        backgroundLayer([...getFrameAround(rasterBounds), ...emptySquares]),
        ...codeLayers(),
        drawnPolygonsLayer(rings),
        ...(lasso ? [lassoLayer(lasso)] : []),
      ],
    });
  }

  /** Find the tiles a new view needs, redraw at once with those loaded and schedule loading the others. */
  function showView(viewport: Viewport): void {
    // The cloud's camera orbits around the cloud, which needs no tiles
    if (cloud) {
      return;
    }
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

  /** Colour the map by a search's scores at the slider's share, with the clicked code pair in its own colour if there is one. */
  function showScores(
    readyDevice: Device,
    result: SearchResult,
    codes: [number, number] | null,
  ): void {
    // Replace the score textures and free the GPU memory of the old ones
    stage1ScoreTexture?.destroy();
    stage2ScoreTexture?.destroy();
    stage1ScoreTexture = createScoreTexture(readyDevice, result.scores.stage1);
    stage2ScoreTexture = createScoreTexture(readyDevice, result.scores.stage2);
    // The slider keeps its position, which now stands for this search's thresholds
    sliderTable = result.slider;
    showShareLabel(describePosition(sliderPosition, sliderTable));
    showShareBreaks(listSliderBreaks(sliderTable), moveSlider);
    searched = true;
    queryCodes = codes;
    render();
  }

  /** Return the code pair of the clicked map pixel or cloud point, or null for a click elsewhere or while drawing. */
  function readClickedCodes(info: PickingInfo): [number, number] | null {
    // A point of the cloud keeps its codes in the cloud's arrays, in point order
    if (cloud) {
      return info.layer?.id === "cloud" && info.index >= 0
        ? [cloud.codes[2 * info.index], cloud.codes[2 * info.index + 1]]
        : null;
    }
    // In draw mode a click belongs to drawing
    if (drawing) {
      return null;
    }
    // Tile layers are named after their tile, and picking reports the clicked tile pixel
    const tile = codeTiles.get(info.layer?.id.replace("codes-", "") ?? "");
    const pixel = (info as BitmapLayerPickingInfo).bitmap?.pixel;
    if (!tile || !pixel) {
      return null;
    }
    return readCodePair(tile.png, pixel[0], pixel[1], metadata.stage2_bits);
  }

  /** Search for the code pair of a clicked pixel or point. A click on the map also removes the drawn polygons. */
  async function searchCodePair(codes: [number, number]): Promise<void> {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }

    // On the map the click becomes the query, so the polygons of an earlier search go. In
    // the cloud they stay, since the cloud shows their pixels and the next cloud is theirs.
    if (!cloud) {
      rings = [];
    }
    const search = ++latestSearch;
    showStatus(`Searching code pair ${codes[0]}, ${codes[1]}…`);
    render();
    const result = await fetchPixelSearch(
      AREA_ID,
      codes[0],
      codes[1],
      metadata,
    );
    if (search !== latestSearch) {
      return;
    }
    showScores(readyDevice, result, codes);
    showStatus(`Code pair ${codes[0]}, ${codes[1]} · tiles at level ${level}`);
  }

  /** Search for the mean of the pixels in all drawn polygons. */
  async function searchPolygons(): Promise<void> {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    const search = ++latestSearch;
    const polygonCount = `${rings.length} polygon${rings.length > 1 ? "s" : ""}`;
    showStatus(`Searching the mean of ${polygonCount}…`);
    const result = await fetchSelectionSearch(
      AREA_ID,
      buildSelection(rings, metadata),
      metadata,
    );
    if (search !== latestSearch) {
      return;
    }
    showScores(readyDevice, result, null);
    // A level-L pixel is 2^L full-resolution pixels wide
    const pixelSize = metadata.pixel_size_m * 2 ** result.level;
    showStatus(`Mean of ${polygonCount} · read at ${pixelSize} m`);
  }

  /** Close the lasso into a polygon and search on all drawn polygons, or explain why it can't be added. */
  function finishLasso(): void {
    const finished = lasso;
    lasso = null;
    if (!finished) {
      return;
    }
    const problem = findLassoProblem(rings, finished);
    if (problem) {
      showStatus(problem);
      render();
      return;
    }
    rings = [...rings, finished];
    render();
    searchPolygons().catch((error: unknown) => {
      // A polygon without a pixel of the area has no mean, so it goes again
      rings = rings.filter((ring) => ring !== finished);
      render();
      showStatus(`Search failed. ${error}`);
    });
  }

  /** Remove the drawn polygons and the highlight. */
  function clearPolygons(): void {
    // Drop the answer of a search still on its way
    latestSearch++;
    rings = [];
    lasso = null;
    searched = false;
    queryCodes = null;
    sliderTable = null;
    showShareLabel(describePosition(sliderPosition, sliderTable));
    showShareBreaks(listSliderBreaks(sliderTable), moveSlider);
    render();
    if (cloud) {
      showStatus(CLOUD_HINT);
    } else {
      showStatus(drawing ? "Drag to draw a polygon" : MAP_HINT);
    }
  }

  /** Show the cloud of the drawn polygons, or of the part of the area in view if none are drawn. */
  async function showCloud(): Promise<void> {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    const viewRing = getViewRing(view, rasterBounds);
    const selectionRings =
      rings.length > 0 ? rings : viewRing ? [viewRing] : [];
    if (selectionRings.length === 0) {
      showStatus("Move the area into view to see its cloud");
      return;
    }
    const request = ++latestCloud;
    const what =
      rings.length > 0
        ? `${rings.length} polygon${rings.length > 1 ? "s" : ""}`
        : "the view";
    showStatus(`Building the cloud of ${what}…`);
    // The position of every code from the API, then the selected pixels as points from
    // the code tiles at the level the API read
    const result = await fetchCloud(
      AREA_ID,
      buildSelection(selectionRings, metadata),
      metadata,
    );
    const points = await buildCloudPoints(
      metadata,
      projection,
      rasterBounds,
      AREA_ID,
      selectionRings,
      result.level,
    );
    if (request !== latestCloud) {
      return;
    }

    // Keep the map's camera to return to, stop drawing, and look at the cloud from the
    // side, turning it with a drag. A level-L pixel is 2^L full-resolution pixels wide.
    const pixelSize = metadata.pixel_size_m * 2 ** result.level;
    cloud = {
      data: buildCloudData(points),
      codes: points.codes,
      positionTexture: createPositionTexture(readyDevice, result.positions),
      pixelSize,
      explainedVariance: result.explainedVariance,
    };
    mapCamera = scene.getCamera();
    drawing = false;
    lasso = null;
    enableDrawButton(false);
    showCloudButton(true);
    setDragMode(deck, "orbit");
    scene.setCamera(areaViewState(rasterBounds, CLOUD_ROTATION_X));
    render();
    const variance = result.explainedVariance
      .map((share) => `${Math.round(share * 100)} %`)
      .join(", ");
    showStatus(
      `Cloud of ${what} · ${points.count.toLocaleString("en")} points at ${pixelSize} m · axes explain ${variance}. ${CLOUD_HINT}`,
    );
  }

  /** Leave the cloud for the map, back at the camera it had, and free the cloud's positions on the GPU. */
  function showMap(): void {
    // Drop a cloud still on its way
    latestCloud++;
    cloud?.positionTexture.destroy();
    cloud = null;
    enableDrawButton(true);
    showCloudButton(false);
    setDragMode(deck, "pan");
    // The camera's move reports the map's view again, which loads its tiles
    if (mapCamera) {
      scene.setCamera(mapCamera);
    }
    render();
    showStatus(MAP_HINT);
  }

  const scene = createScene(
    sceneBounds(metadata),
    // The GPU is ready, so the score textures for "no search yet" can be made
    (readyDevice) => {
      device = readyDevice;
      stage1ScoreTexture = createScoreTexture(
        readyDevice,
        new Uint16Array(metadata.stage1_codes),
      );
      stage2ScoreTexture = createScoreTexture(
        readyDevice,
        new Uint16Array(metadata.stage2_codes),
      );
    },
    {
      onClick: (info) => {
        const codes = readClickedCodes(info);
        if (codes) {
          searchCodePair(codes).catch((error: unknown) =>
            showStatus(`Search failed. ${error}`),
          );
        }
      },
      // In draw mode a drag draws a lasso through the pointer's positions on the map plane
      onDragStart: (info) => {
        if (drawing && info.coordinate) {
          lasso = [[info.coordinate[0], info.coordinate[1]]];
          render();
        }
      },
      onDrag: (info) => {
        if (drawing && lasso && info.coordinate) {
          // At zoom 0 one screen pixel is one metre, and each zoom step halves it
          addLassoPoint(
            lasso,
            [info.coordinate[0], info.coordinate[1]],
            LASSO_MIN_STEP_PX * 2 ** -zoom,
          );
          render();
        }
      },
      onDragEnd: () => {
        if (drawing) {
          finishLasso();
        }
      },
    },
    showView,
  );
  const deck = scene.deck;
  initDrawButtons((isDrawing) => {
    drawing = isDrawing;
    lasso = null;
    setDragMode(deck, isDrawing ? "draw" : "pan");
    showStatus(
      isDrawing ? "Drag to draw a polygon. The wheel still zooms" : MAP_HINT,
    );
  }, clearPolygons);
  initCloudButton(() => {
    if (cloud) {
      showMap();
      return;
    }
    showCloud().catch((error: unknown) =>
      showStatus(`No cloud. ${error instanceof Error ? error.message : error}`),
    );
  });
  showStatus(MAP_HINT);
}

// Show a failed load on the page instead of only in the browser console
main().catch((error: unknown) =>
  showStatus(`Could not load the area. ${error}`),
);

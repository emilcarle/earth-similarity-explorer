import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/500.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/space-grotesk/600.css";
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
import { createScoreTexture, createSelectionMask } from "./codes";
import {
  initAboutPanel,
  initDrawButtons,
  initEditButton,
  initShareSlider,
  initViewSwitch,
  type MapLabel,
  showCloudTools,
  showDrawing,
  showLoading,
  showMapLabels,
  showQuery,
  showRipple,
  showSearchState,
  showShareBreaks,
  showShareReadout,
  showToast,
  showView,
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
  findPixelsInRings,
  getViewRing,
  type Ring,
} from "./selection";
import {
  AREA_ID,
  CLOUD_AXIS_FONT,
  CLOUD_AXIS_LABEL_SIZE_PX,
  CLOUD_HALF_WIDTH_SHARE,
  CLOUD_ROTATION_X,
  LASSO_MIN_STEP_PX,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  SLIDER_SHARE_POSITIONS,
  TILE_LOAD_DELAY_MS,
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
  findEmptyTiles,
  findVisibleTiles,
  getAncestorKeys,
  getTileBounds,
  getTileKey,
  loadCodeTile,
  readCodePair,
} from "./tiles";

/** Load the area's release, draw the imagery and code tiles in view, search on every click and every drawn polygon, and switch to the cloud of the polygons or the view. */
async function main(): Promise<void> {
  // The cloud's axis labels are drawn on the GPU in the page's font for numbers, which
  // must be loaded first
  await document.fonts.load(`${CLOUD_AXIS_LABEL_SIZE_PX}px ${CLOUD_AXIS_FONT}`);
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
  // Where the clicked pixel lies in scene coordinates, for its label on the map
  let clickedPoint: [number, number] | null = null;
  // The view shown, and the map view (imagery or heatmap) that the cloud returns to
  let shownView: ViewName = "imagery";
  let mapView: ViewName = "imagery";
  // A search or a cloud on its way, for the query card and the loading bar
  let loading: "search" | "cloud" | null = null;
  // The draw mode, the drawn polygons and the lasso while it is drawn
  let drawing = false;
  let rings: Ring[] = [];
  let lasso: Ring | null = null;
  // Which pixels of each code tile lie inside the drawn polygons, made when a tile is
  // first drawn with polygons, by the tile's key. A texture of one empty pixel stands in
  // without polygons.
  const selectionMasks = new Map<string, Texture>();
  let emptyMask: Texture | null = null;
  // Every search gets the next number, so the answer to an older one that arrives late
  // doesn't replace a newer highlight
  let latestSearch = 0;
  // The slider's position, and the latest search's threshold and share at every position
  let sliderTable: SliderTable | null = null;
  // A move of the slider or a click on one of its breaks picks another threshold
  const moveSlider = (position: number) => {
    sliderPosition = position;
    showReadout();
    render();
  };
  let sliderPosition = initShareSlider(moveSlider);
  // Loaded tiles, and the pyramid level, imagery zoom and tiles the current view needs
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
  // The part of the map plane in view, the cloud's selection when nothing is drawn, and
  // the camera's latest viewport, which places the labels on the map
  let view: Bounds = rasterBounds;
  let viewport: Viewport | null = null;
  // The cloud while it is shown, its points, the position of every code, the width of its
  // pixels, its axes' explained variance and what it shows (with its number of points),
  // and the map's camera to return to. Every cloud request gets the next number, like
  // searches.
  let cloud: {
    data: CloudData;
    codes: Float32Array;
    positionTexture: Texture;
    pixelSize: number;
    explainedVariance: number[];
    what: string;
    count: number;
  } | null = null;
  let mapCamera: OrbitViewState | null = null;
  let latestCloud = 0;
  // Positions of ±1 in the cloud lie this far from its centre in scene metres
  const cloudHalfWidth =
    ((metadata.width * metadata.pixel_size_m) / 2) * CLOUD_HALF_WIDTH_SHARE;

  /** Return how the query card names the drawn polygons. */
  function describePolygons(): string {
    return rings.length === 1
      ? "Your polygon"
      : `Your ${rings.length} polygons`;
  }

  /** Show in the dock what the slider highlights. */
  function showReadout(): void {
    showShareReadout(
      describeShare(sliderPosition, sliderTable),
      describeThreshold(sliderPosition, sliderTable),
    );
  }

  /** Show in the query card what the search or the cloud is based on, the loading bar while one is on its way, and the first-visit hint until a selection exists. */
  function showControls(): void {
    showLoading(loading !== null);
    showSearchState(
      searched,
      !searched && !drawing && !cloud && rings.length === 0 && loading === null,
    );
    if (loading === "cloud") {
      showQuery(
        "Building the cloud of",
        rings.length > 0 ? describePolygons() : "The view",
      );
    } else if (cloud) {
      showQuery(
        loading === "search" ? "Searching…" : "Cloud of",
        `${cloud.what} · ${cloud.count.toLocaleString("en")} points`,
      );
    } else if (drawing && rings.length === 0) {
      showQuery("Draw mode", "Drag on the map to draw");
    } else if (loading === "search") {
      showQuery(
        "Searching…",
        rings.length > 0 ? describePolygons() : "The clicked pixel",
      );
    } else if (searched) {
      showQuery(
        "Searching from",
        queryCodes ? "The clicked pixel" : describePolygons(),
      );
    } else {
      showQuery("Searching from", "Nothing yet");
    }
  }

  /** Replace the drawn polygons, and free the selection masks made for the old ones. */
  function setRings(newRings: Ring[]): void {
    rings = newRings;
    for (const mask of selectionMasks.values()) {
      mask.destroy();
    }
    selectionMasks.clear();
  }

  /** Return which pixels of a code tile lie inside the drawn polygons, made the first time the tile is drawn with them, or null without polygons. */
  function getSelectionMask(tile: CodeTile): Texture | null {
    if (rings.length === 0 || !device) {
      return null;
    }
    const key = getTileKey(tile.level, tile.col, tile.row);
    let mask = selectionMasks.get(key);
    if (!mask) {
      const { width, height } = tile.texture;
      const bounds = getTileBounds(metadata, tile.level, tile.col, tile.row);
      mask = createSelectionMask(
        device,
        findPixelsInRings(rings, bounds, width, height),
        width,
        height,
      );
      selectionMasks.set(key, mask);
    }
    return mask;
  }

  /** Label each drawn polygon at its top vertex and the clicked pixel at its point, in screen pixels, or nothing in the cloud. */
  function showSelectionLabels(): void {
    const currentViewport = viewport;
    if (cloud || !currentViewport) {
      showMapLabels([]);
      return;
    }
    const toLabel = ([x, y]: [number, number], text: string): MapLabel => {
      const [screenX, screenY] = currentViewport.project([x, y, 0]);
      return { x: screenX, y: screenY, text };
    };
    // The top vertex of a polygon has the largest y, since y points north
    const labels = rings.map((ring, i) =>
      toLabel(
        ring.reduce((top, vertex) => (vertex[1] > top[1] ? vertex : top)),
        `Selection · ${i + 1}`,
      ),
    );
    if (queryCodes && clickedPoint) {
      labels.push(toLabel(clickedPoint, "Selected pixel"));
    }
    showMapLabels(labels);
  }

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
        layers.set(
          key,
          imageryTileLayer(tile, projection, shownView === "heatmap"),
        );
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
      emptyMask,
      accentColor: VIEW_ACCENTS[shownView],
      heatmap: shownView === "heatmap",
      // The heatmap's ramp ends at the similarity of the smallest share the slider offers
      rampTop: getThreshold(SLIDER_SHARE_POSITIONS - 1, sliderTable),
    };
    const layers = neededCodeTiles.flatMap(([col, row]) => {
      const key = getTileKey(level, col, row);
      const bounds = getTileBounds(metadata, level, col, row);
      const tile = codeTiles.get(key);
      if (tile) {
        return codeTileLayer(tile, bounds, {
          ...props,
          selectionMask: getSelectionMask(tile),
        });
      }
      // The nearest loaded coarser tile that contains the missing one, with the mask of
      // that tile, since the stand-in shows part of its texture
      const standIn = getAncestorKeys(metadata, level, col, row)
        .map((ancestorKey) => codeTiles.get(ancestorKey))
        .find((ancestor) => ancestor !== undefined);
      if (!standIn) {
        return [];
      }
      return standInLayer(standIn, level, col, row, bounds, {
        ...props,
        selectionMask: getSelectionMask(standIn),
      });
    });
    // Free the masks of tiles no longer drawn once there are more than tiles on the GPU
    if (selectionMasks.size > MAX_CACHED_TILES) {
      const drawn = new Set(layers.map((layer) => layer.props.selectionMask));
      for (const [key, mask] of selectionMasks) {
        if (!drawn.has(mask)) {
          mask.destroy();
          selectionMasks.delete(key);
        }
      }
    }
    return layers;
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
            accentColor: VIEW_ACCENTS[shownView],
            halfWidth: cloudHalfWidth,
            pixelSize: cloud.pixelSize,
          }),
          ...cloudAxesLayers(cloudHalfWidth, cloud.explainedVariance),
        ],
      });
      showSelectionLabels();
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
    showSelectionLabels();
  }

  /** Find the tiles a new view needs, redraw at once with those loaded and schedule loading the others. */
  function showViewport(newViewport: Viewport): void {
    // The cloud's camera orbits around the cloud, which needs no tiles
    if (cloud) {
      return;
    }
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

  /** Colour the map by a search's scores at the slider's share, with the clicked code pair selected if there is one. */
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
    showReadout();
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
  async function searchCodePair(
    codes: [number, number],
    point: [number, number] | null,
  ): Promise<void> {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    // On the map the click becomes the query, so the polygons of an earlier search go. In
    // the cloud they stay, since the cloud shows their pixels and the next cloud is theirs.
    if (!cloud) {
      setRings([]);
      clickedPoint = point;
    }
    const search = ++latestSearch;
    loading = "search";
    showControls();
    render();
    try {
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
    } finally {
      if (search === latestSearch) {
        loading = null;
        showControls();
      }
    }
  }

  /** Search for the mean of the pixels in all drawn polygons. */
  async function searchPolygons(): Promise<void> {
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    const search = ++latestSearch;
    loading = "search";
    showControls();
    try {
      const result = await fetchSelectionSearch(
        AREA_ID,
        buildSelection(rings, metadata),
        metadata,
      );
      if (search !== latestSearch) {
        return;
      }
      showScores(readyDevice, result, null);
    } finally {
      if (search === latestSearch) {
        loading = null;
        showControls();
      }
    }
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
      showToast(problem);
      render();
      return;
    }
    // The polygons now make the query, so a clicked pixel no longer does
    queryCodes = null;
    clickedPoint = null;
    setRings([...rings, finished]);
    render();
    searchPolygons().catch((error: unknown) => {
      // A polygon without a pixel of the area has no mean, so it goes again
      setRings(rings.filter((ring) => ring !== finished));
      render();
      showControls();
      showToast(`Search failed. ${error}`);
    });
  }

  /** Remove the drawn polygons, the clicked pixel and the highlight. */
  function clearSelection(): void {
    // Drop the answer of a search still on its way
    latestSearch++;
    if (loading === "search") {
      loading = null;
    }
    setRings([]);
    lasso = null;
    searched = false;
    queryCodes = null;
    clickedPoint = null;
    sliderTable = null;
    showReadout();
    showShareBreaks(listSliderBreaks(sliderTable), moveSlider);
    showControls();
    render();
  }

  /** Switch the draw mode on or off, where a drag draws a lasso instead of panning. */
  function setDrawing(isDrawing: boolean): void {
    drawing = isDrawing;
    lasso = null;
    showDrawing(isDrawing);
    setDragMode(deck, isDrawing ? "draw" : "pan");
    showControls();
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
      showToast("Move the area into view to see its cloud");
      return;
    }
    const request = ++latestCloud;
    const what = rings.length > 0 ? describePolygons() : "The view";
    loading = "cloud";
    showControls();
    try {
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
      cloud = {
        data: buildCloudData(points),
        codes: points.codes,
        positionTexture: createPositionTexture(readyDevice, result.positions),
        pixelSize: metadata.pixel_size_m * 2 ** result.level,
        explainedVariance: result.explainedVariance,
        what,
        count: points.count,
      };
      mapCamera = scene.getCamera();
      setDrawing(false);
      shownView = "cloud";
      showView(shownView);
      showCloudTools(true);
      setDragMode(deck, "orbit");
      scene.setCamera(areaViewState(rasterBounds, CLOUD_ROTATION_X));
      render();
    } finally {
      if (request === latestCloud) {
        loading = null;
        showControls();
      }
    }
  }

  /** Leave the cloud for a map view, back at the camera the map had, and free the cloud's positions on the GPU. */
  function showMap(newView: ViewName): void {
    // Drop a cloud still on its way
    latestCloud++;
    if (loading === "cloud") {
      loading = null;
    }
    const leavingCloud = cloud !== null;
    cloud?.positionTexture.destroy();
    cloud = null;
    shownView = newView;
    mapView = newView;
    showView(shownView);
    showCloudTools(false);
    if (leavingCloud) {
      setDragMode(deck, drawing ? "draw" : "pan");
      // The camera's move reports the map's view again, which loads its tiles
      if (mapCamera) {
        scene.setCamera(mapCamera);
      }
    }
    showControls();
    render();
  }

  const scene = createScene(
    sceneBounds(metadata),
    // The GPU is ready, so the score textures for "no search yet" and the empty selection
    // mask can be made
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
      emptyMask = createSelectionMask(readyDevice, new Uint8Array(1), 1, 1);
    },
    {
      onClick: (info) => {
        const codes = readClickedCodes(info);
        if (!codes) {
          return;
        }
        // A ring goes out from the click, which searches for the clicked code pair
        showRipple(info.x, info.y);
        const point: [number, number] | null = info.coordinate
          ? [info.coordinate[0], info.coordinate[1]]
          : null;
        searchCodePair(codes, point).catch((error: unknown) =>
          showToast(`Search failed. ${error}`),
        );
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
    showViewport,
  );
  const deck = scene.deck;
  initDrawButtons(setDrawing, clearSelection);
  // The edit button leaves the cloud for the map it came from, ready to draw
  initEditButton(() => {
    showMap(mapView);
    setDrawing(true);
  });
  initViewSwitch((newView) => {
    if (newView === shownView) {
      return;
    }
    if (newView !== "cloud") {
      showMap(newView);
      return;
    }
    showCloud().catch((error: unknown) =>
      showToast(`No cloud. ${error instanceof Error ? error.message : error}`),
    );
  });
  initAboutPanel();
  showView(shownView);
  showReadout();
  showControls();
}

// Show a failed load on the page instead of only in the browser console
main().catch((error: unknown) =>
  showToast(`Could not load the area. ${error}`),
);

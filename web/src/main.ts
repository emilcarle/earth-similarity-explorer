import "./style.css";
import type { Layer, PickingInfo, Viewport } from "@deck.gl/core";
import type { BitmapLayerPickingInfo } from "@deck.gl/layers";
import type { Device, Texture } from "@luma.gl/core";
import { fetchScores } from "./api";
import { TileCache } from "./cache";
import { createScoreTexture } from "./codes";
import { initThresholdSlider, showStatus } from "./controls";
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
import { fetchReleaseMetadata } from "./release";
import {
  backgroundLayer,
  codeTileLayer,
  createDeck,
  getFrameAround,
  imageryTileLayer,
  sceneBounds,
  standInLayer,
  visibleBounds,
} from "./scene";
import {
  AREA_ID,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  TILE_LOAD_DELAY_MS,
} from "./settings";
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

/** Load the area's release, draw the imagery and code tiles in view and search on every click. */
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

  // What the page shows. Clicks, the slider and the camera change it, then render() redraws.
  let device: Device | null = null;
  let stage1ScoreTexture: Texture | null = null;
  let stage2ScoreTexture: Texture | null = null;
  let queryCodes: [number, number] | null = null;
  let threshold = initThresholdSlider((value) => {
    threshold = value;
    render();
  });
  // Loaded tiles, and the pyramid level, imagery zoom and tiles the current view needs
  const onError = (error: unknown) => showStatus(`${error}`);
  const codeTiles = new TileCache<CodeTile>(MAX_CACHED_TILES, render, onError);
  const imageryTiles = new TileCache<ImageryTile>(
    MAX_CACHED_IMAGERY_TILES,
    render,
    onError,
  );
  let level = 0;
  let neededCodeTiles: [number, number][] = [];
  let emptyTiles: [number, number][] = [];
  let imageryZoom = 0;
  let neededImageryTiles: [number, number][] = [];
  let loadTimer: number | undefined;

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
      threshold,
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

  /** Hand the loaded tiles and the search state to deck.gl, the imagery under the background and the code tiles. */
  function render(): void {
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
      ],
    });
  }

  /** Find the tiles a new view needs, redraw at once with those loaded and schedule loading the others. */
  function showView(viewport: Viewport): void {
    const view = visibleBounds(viewport);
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

  /** Search for the code pair of the clicked pixel and colour the map by its scores. */
  async function search(info: PickingInfo): Promise<void> {
    // Tile layers are named after their tile, and picking reports the clicked tile pixel
    const tile = codeTiles.get(info.layer?.id.replace("codes-", "") ?? "");
    const pixel = (info as BitmapLayerPickingInfo).bitmap?.pixel;
    if (!tile || !pixel || !device) {
      return;
    }
    const codes = readCodePair(
      tile.png,
      pixel[0],
      pixel[1],
      metadata.stage2_bits,
    );
    if (!codes) {
      return;
    }

    showStatus(`Searching code pair ${codes[0]}, ${codes[1]}…`);
    const scores = await fetchScores(
      AREA_ID,
      codes[0],
      codes[1],
      metadata.stage1_codes,
    );
    // Replace the score textures and free the GPU memory of the old ones
    stage1ScoreTexture?.destroy();
    stage2ScoreTexture?.destroy();
    stage1ScoreTexture = createScoreTexture(device, scores.stage1);
    stage2ScoreTexture = createScoreTexture(device, scores.stage2);
    queryCodes = codes;
    showStatus(`Code pair ${codes[0]}, ${codes[1]} · tiles at level ${level}`);
    render();
  }

  const deck = createDeck(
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
    (info) => {
      search(info).catch((error: unknown) =>
        showStatus(`Search failed. ${error}`),
      );
    },
    showView,
  );
  showStatus("Click a place to find similar ones");
}

// Show a failed load on the page instead of only in the browser console
main().catch((error: unknown) =>
  showStatus(`Could not load the area. ${error}`),
);

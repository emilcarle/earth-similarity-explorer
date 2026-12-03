import "./style.css";
import type { Layer, PickingInfo } from "@deck.gl/core";
import type { BitmapLayerPickingInfo } from "@deck.gl/layers";
import type { Device, Texture } from "@luma.gl/core";
import { fetchScores } from "./api";
import { TileCache } from "./cache";
import { createScoreTexture } from "./codes";
import { initThresholdSlider, showStatus } from "./controls";
import {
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
  codeTileLayer,
  createDeck,
  imageryTileLayer,
  sceneBounds,
  standInLayer,
  visibleBounds,
} from "./scene";
import {
  AREA_ID,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  TILE_UPDATE_DELAY_MS,
} from "./settings";
import {
  type CodeTile,
  chooseLevel,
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
  let imageryZoom = 0;
  let neededImageryTiles: [number, number][] = [];
  let updateTimer: number | undefined;

  /** Return the imagery layers, with loaded coarser tiles standing in under missing ones. */
  function imageryLayers(): Layer[] {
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
    // Coarsest first, so finer tiles are drawn on top
    return [...[...standIns.values()].sort((a, b) => a.z - b.z), ...needed].map(
      (tile) => imageryTileLayer(tile, projection),
    );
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
      return standInLayer(
        standIn,
        getTileBounds(metadata, standIn.level, standIn.col, standIn.row),
        key,
        bounds,
        props,
      );
    });
  }

  /** Hand the loaded tiles and the search state to deck.gl, the imagery under the code tiles. */
  function render(): void {
    deck.setProps({ layers: [...imageryLayers(), ...codeLayers()] });
  }

  /** Find the code and imagery tiles the view needs, load the missing ones and redraw. */
  function updateTiles(): void {
    // The tiles load onto the GPU, so wait until it's ready
    const readyDevice = device;
    if (!readyDevice) {
      return;
    }
    const viewport = deck.getViewports()[0];
    const view = visibleBounds(deck);

    // Code tiles of the pyramid level that suits the zoom
    level = chooseLevel(metadata, viewport.zoom);
    const codeLevel = level;
    neededCodeTiles = findVisibleTiles(metadata, codeLevel, view);
    codeTiles.need(
      neededCodeTiles.map(([col, row]) => ({
        key: getTileKey(codeLevel, col, row),
        load: (signal) =>
          loadCodeTile(readyDevice, AREA_ID, codeLevel, col, row, signal),
      })),
    );

    // Imagery tiles of the EOX zoom that suits the zoom, over the code raster's extent
    imageryZoom = chooseImageryZoom(projection, viewport.zoom);
    const z = imageryZoom;
    neededImageryTiles = findImageryTiles(
      projection,
      sceneBounds(metadata),
      view,
      z,
    );
    imageryTiles.need(
      neededImageryTiles.map(([x, y]) => ({
        key: getImageryKey(z, x, y),
        load: (signal) => loadImageryTile(readyDevice, z, x, y, signal),
      })),
    );
    render();
  }

  /** Look for the tiles in view once the camera has rested for TILE_UPDATE_DELAY_MS. */
  function scheduleTileUpdate(): void {
    window.clearTimeout(updateTimer);
    updateTimer = window.setTimeout(updateTiles, TILE_UPDATE_DELAY_MS);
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
    // The GPU is ready, so the score textures for "no search yet" and the tiles can load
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
      scheduleTileUpdate();
    },
    (info) => {
      search(info).catch((error: unknown) =>
        showStatus(`Search failed. ${error}`),
      );
    },
    scheduleTileUpdate,
  );
  showStatus("Click a place to find similar ones");
}

// Show a failed load on the page instead of only in the browser console
main().catch((error: unknown) =>
  showStatus(`Could not load the area. ${error}`),
);

import "./style.css";
import type { Layer, PickingInfo } from "@deck.gl/core";
import type { BitmapLayerPickingInfo } from "@deck.gl/layers";
import type { Device, Texture } from "@luma.gl/core";
import { fetchScores } from "./api";
import { createScoreTexture } from "./codes";
import { initThresholdSlider, showStatus } from "./controls";
import { fetchReleaseMetadata } from "./release";
import { codeTileLayer, createDeck, sceneBounds, visibleBounds } from "./scene";
import { AREA_ID, MAX_CACHED_TILES, TILE_UPDATE_DELAY_MS } from "./settings";
import {
  type CodeTile,
  chooseLevel,
  findVisibleTiles,
  getTileBounds,
  getTileKey,
  loadCodeTile,
  readCodePair,
} from "./tiles";

/** Load the area's release, draw the code tiles in view and search on every click. */
async function main(): Promise<void> {
  const metadata = await fetchReleaseMetadata(AREA_ID);

  // What the page shows. Clicks, the slider and the camera change it, then render() redraws.
  let device: Device | null = null;
  let stage1ScoreTexture: Texture | null = null;
  let stage2ScoreTexture: Texture | null = null;
  let queryCodes: [number, number] | null = null;
  let threshold = initThresholdSlider((value) => {
    threshold = value;
    render();
  });
  // Loaded tiles by key, the least recently needed first, and the tiles being loaded
  const tiles = new Map<string, CodeTile>();
  const loading = new Set<string>();
  // The level and tiles the current view needs
  let level = 0;
  let neededKeys: string[] = [];
  let updateTimer: number | undefined;

  /** Hand the loaded tiles and the search state to deck.gl. */
  function render(): void {
    const needed = neededKeys.flatMap((key) => tiles.get(key) ?? []);
    // While tiles of the level are missing, loaded coarser tiles stand in under them,
    // coarsest first so finer ones are drawn on top
    const standIns =
      needed.length < neededKeys.length
        ? [...tiles.values()]
            .filter((tile) => tile.level > level)
            .sort((a, b) => b.level - a.level)
        : [];
    const props = {
      release: metadata,
      stage1ScoreTexture,
      stage2ScoreTexture,
      threshold,
      queryCodes,
    };
    const layers: Layer[] = [...standIns, ...needed].map((tile) =>
      codeTileLayer(
        tile,
        getTileBounds(metadata, tile.level, tile.col, tile.row),
        props,
      ),
    );
    deck.setProps({ layers });
  }

  /** Free the GPU memory of the least recently needed tiles beyond MAX_CACHED_TILES. */
  function evictTiles(): void {
    for (const [key, tile] of tiles) {
      if (tiles.size <= MAX_CACHED_TILES) {
        break;
      }
      if (!neededKeys.includes(key)) {
        tile.texture.destroy();
        tiles.delete(key);
      }
    }
  }

  /** Find the level and tiles the view needs, load the missing ones and redraw. */
  function updateTiles(): void {
    if (!device) {
      return;
    }
    const viewport = deck.getViewports()[0];
    level = chooseLevel(metadata, viewport.zoom);
    const visible = findVisibleTiles(metadata, level, visibleBounds(deck));
    neededKeys = visible.map(([col, row]) => getTileKey(level, col, row));

    for (const [col, row] of visible) {
      const key = getTileKey(level, col, row);
      // Move a loaded tile to the end of the map, the most recently needed
      const tile = tiles.get(key);
      if (tile) {
        tiles.delete(key);
        tiles.set(key, tile);
        continue;
      }
      if (loading.has(key)) {
        continue;
      }
      // Load the tile and draw it once it's on the GPU
      loading.add(key);
      loadCodeTile(device, AREA_ID, level, col, row)
        .then((loaded) => {
          tiles.set(key, loaded);
          evictTiles();
          render();
        })
        .catch((error: unknown) => showStatus(`${error}`))
        .finally(() => loading.delete(key));
    }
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
    const tile = tiles.get(info.layer?.id.replace("codes-", "") ?? "");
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

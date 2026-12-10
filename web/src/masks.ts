import { type App, animate, clock, retire, type SelectionMask } from "./app";
import { createSelectionMask } from "./codes";
import type { Bounds } from "./scene";
import { getRingBounds } from "./selection";
import { MAX_CACHED_TILES, TILE_FADE_S } from "./settings";
import { type CodeTile, getTileBounds, getTileKey, overlaps } from "./tiles";
import { runInWorker } from "./workers";

export function clearMasks(app: App): void {
  for (const mask of app.masks.values()) {
    retire(app, mask.texture);
  }
  app.masks.clear();
}

function reachesSelection(app: App, bounds: Bounds): boolean {
  return (
    app.classes.length > 0 ||
    app.polygons.some((ring) => overlaps(bounds, getRingBounds([ring])))
  );
}

function requestMask(app: App, mask: SelectionMask): void {
  const number = ++app.latestMask;
  mask.requested = number;
  const { tile } = mask;
  const classes = app.classes.map(({ scores }) => ({
    scores: scores.scores,
    threshold: scores.threshold,
  }));
  runInWorker("drawMask", {
    png: classes.length > 0 ? tile.png : new ArrayBuffer(0),
    area: tile.area,
    rings: app.polygons,
    classes,
    bounds: mask.bounds,
    metadata: app.metadata,
  })
    .then((selected) => {
      const key = getTileKey(tile.level, tile.col, tile.row);
      if (
        app.masks.get(key) !== mask ||
        mask.requested !== number ||
        !app.gpu
      ) {
        return;
      }
      mask.drawn = number;
      if (mask.texture) {
        mask.texture.writeData(selected);
      } else {
        const size = app.metadata.tile_size_px;
        mask.texture = createSelectionMask(
          app.gpu.device,
          selected,
          size,
          size,
        );
        mask.readyAt = clock();
        app.map.fadesUntil = Math.max(
          app.map.fadesUntil,
          mask.readyAt + TILE_FADE_S,
        );
      }
      animate(app);
    })
    .catch(() => {});
}

export function getSelectionMask(
  app: App,
  tile: CodeTile,
): SelectionMask | null {
  const key = getTileKey(tile.level, tile.col, tile.row);
  const existing = app.masks.get(key);
  if (existing) {
    return existing;
  }
  const bounds = getTileBounds(app.metadata, tile.level, tile.col, tile.row);
  if (!reachesSelection(app, bounds)) {
    return null;
  }
  const mask: SelectionMask = {
    tile,
    bounds,
    texture: null,
    readyAt: Number.POSITIVE_INFINITY,
    requested: 0,
    drawn: 0,
  };
  app.masks.set(key, mask);
  requestMask(app, mask);
  return mask;
}

export function redrawMasks(app: App): void {
  for (const mask of app.masks.values()) {
    requestMask(app, mask);
  }
}

export function freeUnusedMasks(app: App, drawn: Set<SelectionMask>): void {
  if (app.masks.size <= MAX_CACHED_TILES) {
    return;
  }
  for (const [key, mask] of app.masks) {
    if (!drawn.has(mask) && mask.drawn === mask.requested) {
      retire(app, mask.texture);
      app.masks.delete(key);
    }
  }
}

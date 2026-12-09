import type { Texture } from "@luma.gl/core";
import { clock, getFade } from "../animation";
import { type Bounds, getRingBounds, overlaps } from "../data/geometry";
import {
  type Cells,
  fillRectangle,
  getCellBounds,
  type SelectionShape,
} from "../data/selection";
import { type CodeTile, getTileBounds, getTileKey } from "../data/tiles";
import { runInWorker } from "../data/workers";
import { MAX_CACHED_TILES, TILE_FADE_S } from "../settings";
import { getSelectionShape, hasSelection } from "../state/selection";
import type { AppState } from "../state/store";
import type { SceneContext } from "./context";
import { createSelectionMask } from "./layers/codes";

// Which pixels of each code tile are selected, drawn in a worker and kept on the GPU, for
// the tiles drawn since the selection first reached them. Every drawing asked of a worker
// gets the next number, so an older one that arrives late is dropped.

/** A code tile's selection mask, with its pixels kept so clicked cells can be written into it. */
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

/** Return the rectangles of the clicked cells that one set has and another hasn't. */
function listMissingCells(
  from: Cells,
  to: Cells,
  getBounds: (level: number, index: number) => Bounds,
): Bounds[] {
  return [...from].flatMap(([level, levelCells]) =>
    [...levelCells]
      .filter((index) => !to.get(level)?.has(index))
      .map((index) => getBounds(level, index)),
  );
}

/** Keep the selection masks of the code tiles. getTile returns a loaded tile by its key. */
export function createMasks(
  context: SceneContext,
  getTile: (key: string) => CodeTile | undefined,
) {
  const { metadata } = context.release;
  const size = metadata.tile_size_px;
  const masks = new Map<string, SelectionMask>();
  let shape: SelectionShape = {
    polygons: [],
    cells: new Map(),
    highlights: [],
  };
  let selected = false;
  let latestMask = 0;

  /** Return whether a tile's square holds part of the selection. Similar and class parts may lie anywhere. */
  const reachesSelection = (bounds: Bounds) =>
    shape.highlights.length > 0 ||
    shape.polygons.some((ring) => overlaps(bounds, getRingBounds([ring]))) ||
    [...shape.cells].some(([level, levelCells]) =>
      [...levelCells].some((index) =>
        overlaps(bounds, getCellBounds(metadata, level, index)),
      ),
    );

  /** Ask a worker to draw a tile's mask from the selection, and show the drawing when it arrives. */
  const request = (mask: SelectionMask) => {
    const number = ++latestMask;
    mask.requested = number;
    const { tile } = mask;
    // The worker gets a copy of the tile's bytes, which stay with the tile here
    runInWorker("drawMask", {
      rgba: tile.rgba,
      shape,
      bounds: mask.bounds,
      metadata,
    })
      .then((fresh) => {
        const device = context.device;
        const key = getTileKey(tile.level, tile.col, tile.row);
        if (masks.get(key) !== mask || mask.requested !== number || !device) {
          return;
        }
        mask.drawn = number;
        mask.selected = fresh;
        if (mask.texture) {
          mask.texture.writeData(fresh);
        } else {
          // The first drawing fades in
          mask.texture = createSelectionMask(device, fresh, size, size);
          mask.readyAt = clock();
        }
        context.animate(clock() + TILE_FADE_S);
      })
      .catch(context.onError);
  };

  /** Return a tile's mask, and start drawing it the first time the tile is drawn with a selection that reaches it. Null while nothing of the selection reaches the tile. */
  const getMask = (tile: CodeTile): SelectionMask | null => {
    const key = getTileKey(tile.level, tile.col, tile.row);
    const existing = masks.get(key);
    if (existing || !selected) {
      return existing ?? null;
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
    masks.set(key, mask);
    request(mask);
    return mask;
  };

  /** Free every mask. */
  const clear = () => {
    for (const mask of masks.values()) {
      context.retire(mask.texture);
    }
    masks.clear();
  };

  return {
    /** Return the masks of a tile and the eight tiles around it (row by row from the north-west one), and how far the tile's own selection has faded in. */
    getTileMasks(
      tile: CodeTile,
      now: number,
      drawn: Set<string>,
    ): { textures: (Texture | null)[]; opacity: number } {
      const around = [-1, 0, 1].flatMap((dy) =>
        [-1, 0, 1].map((dx) => {
          const neighbour = getTile(
            getTileKey(tile.level, tile.col + dx, tile.row + dy),
          );
          return neighbour ? getMask(neighbour) : null;
        }),
      );
      for (const mask of around) {
        if (mask) {
          drawn.add(getTileKey(mask.tile.level, mask.tile.col, mask.tile.row));
        }
      }
      // The selection fades in when the tile's own mask arrives
      const own = around[4];
      return {
        textures: around.map((mask) => mask?.texture ?? null),
        opacity: own
          ? getFade(Math.max(tile.shownAt, own.readyAt), TILE_FADE_S, now)
          : 1,
      };
    },

    /** Draw the masks again after a change of the selection. Only the masks where it changed are drawn again, and newly clicked cells show at once. */
    update(state: AppState, previous: AppState): void {
      shape = getSelectionShape(state);
      selected = hasSelection(state);
      if (!selected) {
        clear();
        return;
      }
      // Similar and class parts may change pixels anywhere
      const everywhere =
        state.similar !== previous.similar ||
        state.classParts !== previous.classParts;
      const getBounds = (level: number, index: number) =>
        getCellBounds(metadata, level, index);
      const added = listMissingCells(state.cells, previous.cells, getBounds);
      const removed = listMissingCells(previous.cells, state.cells, getBounds);
      const changedPolygons = [
        ...state.polygons.filter(
          (polygon) => !previous.polygons.includes(polygon),
        ),
        ...previous.polygons.filter(
          (polygon) => !state.polygons.includes(polygon),
        ),
      ].map(({ ring }) => getRingBounds([ring]));
      const changed = [...added, ...removed, ...changedPolygons];
      // Write newly clicked cells into the masks they reach, so they show in this frame
      for (const mask of masks.values()) {
        for (const cell of added) {
          if (mask.selected && mask.texture && overlaps(mask.bounds, cell)) {
            fillRectangle(mask.selected, size, size, mask.bounds, cell);
            mask.texture.writeData(mask.selected);
          }
        }
        if (
          everywhere ||
          changed.some((bounds) => overlaps(mask.bounds, bounds))
        ) {
          request(mask);
        }
      }
      context.animate();
    },

    /** Free the masks of tiles no longer drawn once there are more than tiles on the GPU. */
    prune(drawn: Set<string>): void {
      if (masks.size <= MAX_CACHED_TILES) {
        return;
      }
      for (const [key, mask] of masks) {
        if (!drawn.has(key) && mask.drawn === mask.requested) {
          context.retire(mask.texture);
          masks.delete(key);
        }
      }
    },
  };
}

/** What createMasks returns. */
export type Masks = ReturnType<typeof createMasks>;

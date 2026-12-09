import type { Texture } from "@luma.gl/core";
import { clock } from "../animation";
import type { ClassTable } from "../data/classes";
import { type CodeTile, getTileKey } from "../data/tiles";
import { runInWorker, setClassTables } from "../data/workers";
import { MAX_CACHED_TILES, TILE_FADE_S } from "../settings";
import type { SceneContext } from "./context";
import { createClassTexture } from "./layers/codes";

// Each code tile's most probable active class per pixel, found in a worker and kept on
// the GPU for the Classes and Association overlays. A new set of active classes starts
// over, and an answer for an earlier set is dropped.

/** Keep the class textures of the code tiles. */
export function createTileClasses(context: SceneContext) {
  const { metadata } = context.release;
  const textures = new Map<string, Texture | null>();
  let tables: ClassTable[] | null = null;
  let version = 0;
  // Whether an overlay shows the classes, without which no new tile's classes are found
  let needed = false;

  /** Free every texture. */
  const clear = () => {
    for (const texture of textures.values()) {
      context.retire(texture);
    }
    textures.clear();
  };

  return {
    /** Use the tables of the active classes from now on, or none to stop finding classes. */
    setTables(newTables: ClassTable[] | null): void {
      tables = newTables;
      version++;
      if (newTables) {
        setClassTables(newTables);
      }
      clear();
      context.animate();
    },

    /** Return whether the classes are known, so the overlays can show them. */
    isActive(): boolean {
      return tables !== null;
    },

    /** Start or stop finding the classes of newly drawn tiles. */
    setNeeded(isNeeded: boolean): void {
      needed = isNeeded;
    },

    /** Return a tile's class texture, and start finding its classes the first time it is drawn. Null until they are known. */
    get(tile: CodeTile): Texture | null {
      const key = getTileKey(tile.level, tile.col, tile.row);
      if (!tables || !needed || textures.has(key)) {
        return textures.get(key) ?? null;
      }
      // Null marks a tile whose classes are on their way
      textures.set(key, null);
      const started = version;
      runInWorker("findTileClasses", { rgba: tile.rgba, metadata })
        .then((classes) => {
          const device = context.device;
          if (started !== version || !device || !textures.has(key)) {
            return;
          }
          const size = metadata.tile_size_px;
          textures.set(key, createClassTexture(device, classes, size, size));
          context.animate(clock() + TILE_FADE_S);
        })
        .catch(context.onError);
      return null;
    },

    /** Free the textures of tiles no longer drawn once there are more than tiles on the GPU. */
    prune(drawn: Set<string>): void {
      if (textures.size <= MAX_CACHED_TILES) {
        return;
      }
      for (const [key, texture] of textures) {
        if (!drawn.has(key) && texture) {
          context.retire(texture);
          textures.delete(key);
        }
      }
    },
  };
}

/** What createTileClasses returns. */
export type TileClasses = ReturnType<typeof createTileClasses>;

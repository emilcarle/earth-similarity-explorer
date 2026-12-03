import type { Texture } from "@luma.gl/core";

/** A tile the view needs, by its key and how to load it. The load stops when the signal is aborted. */
export type TileRequest<T> = {
  key: string;
  load: (signal: AbortSignal) => Promise<T>;
};

/** Tiles on the GPU, loaded when first needed and freed beyond a limit, the least recently needed first. */
export class TileCache<T extends { texture: Texture }> {
  // Loaded tiles by key, the least recently needed first (a Map keeps insertion order)
  readonly #tiles = new Map<string, T>();
  // Tiles being loaded, each with the controller that stops its load
  readonly #loading = new Map<string, AbortController>();
  #neededKeys = new Set<string>();
  readonly #maxTiles: number;
  readonly #onLoad: () => void;
  readonly #onError: (error: unknown) => void;

  /** Keep at most maxTiles tiles, and call onLoad after each tile that arrives. */
  constructor(
    maxTiles: number,
    onLoad: () => void,
    onError: (error: unknown) => void,
  ) {
    this.#maxTiles = maxTiles;
    this.#onLoad = onLoad;
    this.#onError = onError;
  }

  /** Return a loaded tile, or undefined if it isn't loaded. */
  get(key: string): T | undefined {
    return this.#tiles.get(key);
  }

  /** Mark the tiles the view needs as the most recently needed, load those missing and stop loading the others. */
  need(requests: TileRequest<T>[]): void {
    this.#neededKeys = new Set(requests.map(({ key }) => key));
    // Stop loading tiles the view no longer needs, so they don't hold up the needed ones
    for (const [key, controller] of this.#loading) {
      if (!this.#neededKeys.has(key)) {
        controller.abort();
        this.#loading.delete(key);
      }
    }
    for (const { key, load } of requests) {
      // Move a loaded tile to the end of the map, the most recently needed
      const tile = this.#tiles.get(key);
      if (tile) {
        this.#tiles.delete(key);
        this.#tiles.set(key, tile);
        continue;
      }
      if (this.#loading.has(key)) {
        continue;
      }
      // Load the tile and report it once it's on the GPU
      const controller = new AbortController();
      this.#loading.set(key, controller);
      load(controller.signal)
        .then((loaded) => {
          // A tile that arrives after its load was stopped is freed again
          if (controller.signal.aborted) {
            loaded.texture.destroy();
            return;
          }
          this.#tiles.set(key, loaded);
          this.#evict();
          this.#onLoad();
        })
        .catch((error: unknown) => {
          // A stopped load is not an error
          if (!controller.signal.aborted) {
            this.#onError(error);
          }
        })
        .finally(() => {
          // A stopped load may have been started again with a new controller, which stays
          if (this.#loading.get(key) === controller) {
            this.#loading.delete(key);
          }
        });
    }
  }

  /** Free the GPU memory of the least recently needed tiles beyond the limit. */
  #evict(): void {
    for (const [key, tile] of this.#tiles) {
      if (this.#tiles.size <= this.#maxTiles) {
        break;
      }
      if (!this.#neededKeys.has(key)) {
        tile.texture.destroy();
        this.#tiles.delete(key);
      }
    }
  }
}

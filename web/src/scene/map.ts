import type { Layer, Viewport } from "@deck.gl/core";
import type { Texture } from "@luma.gl/core";
import { clock, getFade } from "../animation";
import { TileCache } from "../data/cache";
import type { Bounds, Point, Ring } from "../data/geometry";
import {
  chooseBackdropZoom,
  chooseImageryZoom,
  findImageryTiles,
  getImageryAncestorKeys,
  getImageryKey,
  type ImageryTile,
  loadImageryTile,
} from "../data/imagery";
import { readPackedId } from "../data/scores";
import {
  type CodeTile,
  chooseLevel,
  findEmptyTiles,
  findVisibleTiles,
  getAncestorKeys,
  getChildTiles,
  getTileBounds,
  getTileKey,
  loadCodeTile,
} from "../data/tiles";
import {
  AREA_ID,
  EDGE_BLUR_PX,
  MAX_CACHED_IMAGERY_TILES,
  MAX_CACHED_TILES,
  TILE_FADE_S,
  TILE_LOAD_DELAY_MS,
  TILE_REVEAL_WAIT_MS,
} from "../settings";
import { store } from "../state/store";
import { visibleBounds } from "./camera";
import type { SceneContext } from "./context";
import type { CodeExtensionProps } from "./layers/codes";
import {
  backgroundLayer,
  codeTileLayer,
  drawnPolygonsLayer,
  getFrameAround,
  imageryTileLayer,
  standInLayer,
} from "./layers/map";
import type { Masks } from "./masks";
import type { TileClasses } from "./tileClasses";

// The map's tiles. The code tiles of the pyramid level that suits the zoom and the imagery
// tiles of the EOX zoom that suits it load once the camera rests. Loaded coarser (or
// finer) tiles stand in for missing ones, and the tiles of a view fade in together.

/** What the code tiles need from the rest of the scene to be drawn. */
export type CodeTileProps = Omit<
  CodeExtensionProps,
  | "selectionMasks"
  | "selectionOpacity"
  | "classTexture"
  | "contentOpacity"
  | "rasterOffset"
  | "rasterScale"
>;

/** A pixel of a code tile, as the tooltips read it. */
export type TilePixel = { packedId: number; inverseLengthByte: number };

/** Load and draw the map's tiles. */
export function createMap(
  context: SceneContext,
  masks: () => Masks,
  tileClasses: () => TileClasses,
) {
  const { metadata } = context.release;
  const { projection, rasterBounds } = context;
  const [rasterLeft, rasterBottom, rasterRight, rasterTop] = rasterBounds;
  // The coarsest level's tiles stay loaded, so a missing tile always has a stand-in
  const coarsestLevel = metadata.tiles.length - 1;
  // Every tile the release has, to tell where the grid holds no pixel of the area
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
  const codeTiles = new TileCache<CodeTile>(
    MAX_CACHED_TILES,
    showTile,
    context.onError,
    context.retire,
  );
  const imageryTiles = new TileCache<ImageryTile>(
    MAX_CACHED_IMAGERY_TILES,
    showTile,
    context.onError,
    context.retire,
  );
  let level = 0;
  let neededCodeTiles: [number, number][] = [];
  let emptyTiles: [number, number][] = [];
  let imageryZoom = 0;
  let neededImageryTiles: [number, number][] = [];
  let loadTimer: number | undefined;
  // Tiles that arrived and wait for the other tiles of the view, so that the imagery and
  // the code tiles of a view fade in together, and whether the view's tiles are shown
  const waitingTiles = new Set<CodeTile | ImageryTile>();
  let viewShown = true;
  let revealTimer: number | undefined;
  let viewport: Viewport | null = null;
  // The blurred area mask that fades the map towards the area's edge, once made
  let edgeTexture: Texture | null = null;

  /** Return whether the coarsest level's tiles have all loaded. */
  function isCoarsestLoaded(): boolean {
    return metadata.tiles[coarsestLevel].every(([col, row]) =>
      codeTiles.get(getTileKey(coarsestLevel, col, row)),
    );
  }

  /** Return whether every tile the view needs has arrived: the code tiles of its level and of the coarsest level, and the imagery tiles of its zoom and of the backdrop. */
  function isViewLoaded(): boolean {
    return (
      neededCodeTiles.every(([col, row]) =>
        codeTiles.get(getTileKey(level, col, row)),
      ) &&
      isCoarsestLoaded() &&
      neededImageryTiles.every(([x, y]) =>
        imageryTiles.get(getImageryKey(imageryZoom, x, y)),
      ) &&
      backdropTiles.every(([x, y]) =>
        imageryTiles.get(getImageryKey(backdropZoom, x, y)),
      )
    );
  }

  /** Fade in the tiles that have arrived, all from now. */
  function revealTiles(): void {
    const now = clock();
    for (const tile of waitingTiles) {
      tile.shownAt = now;
    }
    waitingTiles.clear();
    viewShown = true;
    window.clearTimeout(revealTimer);
    context.animate(now + TILE_FADE_S);
  }

  /** Let a tile that arrived fade in, together with the view's other tiles once all have arrived. The coarsest tiles also make the edge texture and count the area's pixels. */
  function showTile(tile: CodeTile | ImageryTile): void {
    waitingTiles.add(tile);
    if (!edgeTexture && "area" in tile && isCoarsestLoaded()) {
      buildEdge();
    }
    // A tile that arrives after the view's tiles were shown fades in on its own
    if (viewShown || isViewLoaded()) {
      revealTiles();
    }
  }

  /** Make the edge texture from the coarsest tiles' area masks, blurred, and count the area's full-resolution pixels. */
  function buildEdge(): void {
    const device = context.device;
    if (!device) {
      return;
    }
    // Draw the coarsest tiles' area masks into one image of the whole raster
    const size = metadata.tile_size_px;
    const width = Math.ceil(metadata.width / 2 ** coarsestLevel);
    const height = Math.ceil(metadata.height / 2 ** coarsestLevel);
    const sharp = new OffscreenCanvas(width, height);
    const sharpContext = sharp.getContext("2d");
    const blurred = new OffscreenCanvas(width, height);
    const blurredContext = blurred.getContext("2d", {
      willReadFrequently: true,
    });
    if (!sharpContext || !blurredContext) {
      return;
    }
    const image = sharpContext.createImageData(width, height);
    let areaPixels = 0;
    for (const [col, row] of metadata.tiles[coarsestLevel]) {
      const tile = codeTiles.get(getTileKey(coarsestLevel, col, row));
      tile?.area.forEach((inArea, pixel) => {
        const x = col * size + (pixel % size);
        const y = row * size + Math.floor(pixel / size);
        if (inArea === 1 && x < width && y < height) {
          image.data[4 * (y * width + x) + 3] = 255;
          areaPixels++;
        }
      });
    }
    sharpContext.putImageData(image, 0, 0);
    // Blur the mask, where the canvas counts the space beyond its edges as outside
    blurredContext.filter = `blur(${EDGE_BLUR_PX}px)`;
    blurredContext.drawImage(sharp, 0, 0);
    const alpha = blurredContext.getImageData(0, 0, width, height).data;
    // The texture holds the blurred mask in all four channels, read with linear filtering
    const data = new Uint8Array(4 * width * height);
    for (let pixel = 0; pixel < width * height; pixel++) {
      data.fill(alpha[4 * pixel + 3], 4 * pixel, 4 * pixel + 4);
    }
    edgeTexture = device.createTexture({
      format: "rgba8unorm",
      width,
      height,
      mipLevels: 1,
      sampler: { minFilter: "linear", magFilter: "linear" },
      data,
    });
    // A coarsest pixel covers 2^L × 2^L full-resolution pixels
    store.setState({ areaPixels: areaPixels * 4 ** coarsestLevel });
    context.animate();
  }

  /** Return where a square lies in the code raster, its top-left corner and its size as shares of the raster's width and height. */
  function getRasterPlace(bounds: Bounds): {
    rasterOffset: [number, number];
    rasterScale: [number, number];
  } {
    const [left, bottom, right, top] = bounds;
    const rasterWidth = rasterRight - rasterLeft;
    const rasterHeight = rasterTop - rasterBottom;
    return {
      rasterOffset: [
        (left - rasterLeft) / rasterWidth,
        (rasterTop - top) / rasterHeight,
      ],
      rasterScale: [
        (right - left) / rasterWidth,
        (top - bottom) / rasterHeight,
      ],
    };
  }

  /** Return the imagery layers over the backdrop, with loaded coarser tiles standing in under missing ones and under those still fading in. */
  function imageryLayers(opacity: number, grey: number, now: number): Layer[] {
    // The code tiles cover the imagery outside the area, so none is drawn before the
    // coarsest tiles have loaded
    if (!isCoarsestLoaded()) {
      return [];
    }
    const needed: ImageryTile[] = [];
    const standIns = new Map<string, ImageryTile>();
    for (const [x, y] of neededImageryTiles) {
      const tile = imageryTiles.get(getImageryKey(imageryZoom, x, y));
      if (tile) {
        needed.push(tile);
        if (getFade(tile.shownAt, TILE_FADE_S, now) >= 1) {
          continue;
        }
      }
      // The nearest shown coarser tile that contains the missing one
      const standIn = getImageryAncestorKeys(imageryZoom, x, y)
        .map((key) => imageryTiles.get(key))
        .find((ancestor) => ancestor && ancestor.shownAt <= now);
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
          imageryTileLayer(
            tile,
            projection,
            grey,
            opacity * getFade(tile.shownAt, TILE_FADE_S, now),
          ),
        );
      }
    }
    return [...layers.values()];
  }

  /** Return the code tile layers, with loaded finer or coarser tiles standing in for missing ones. */
  function codeLayers(
    props: CodeTileProps,
    opacity: number,
    now: number,
  ): Layer[] {
    const drawn = new Set<string>();
    /** Return the props that draw a tile on a square, faded in by fade, with its masks and classes. */
    const getTileProps = (
      tile: CodeTile,
      bounds: Bounds,
      fade: number,
    ): CodeExtensionProps => {
      const tileMasks = masks().getTileMasks(tile, now, drawn);
      return {
        ...props,
        ...getRasterPlace(bounds),
        selectionMasks: tileMasks.textures,
        selectionOpacity: tileMasks.opacity,
        classTexture: tileClasses().get(tile),
        edgeTexture: edgeTexture ?? props.edgeTexture,
        contentOpacity: opacity * fade,
      };
    };
    /** Return the layer of a loaded tile, drawn on its own square, faded in by fade. */
    const loadedLayer = (tile: CodeTile, fade = 1) => {
      const bounds = getTileBounds(metadata, tile.level, tile.col, tile.row);
      return codeTileLayer(tile, bounds, getTileProps(tile, bounds, fade));
    };
    /** Return the layers that stand in for a tile of the view's level: its finer tiles when all four are loaded, otherwise the nearest loaded coarser tile under the finer tiles that are. */
    const standInLayers = (col: number, row: number): Layer[] => {
      // Zoomed out from a finer level, the finer tiles that make up the tile are usually
      // loaded, and show its pixels without coarsening them. A finer tile the release
      // lacks would leave a hole, so all four must be there.
      const children = level > 0 ? getChildTiles(col, row) : [];
      const loadedChildren = children
        .map(([childCol, childRow]) =>
          codeTiles.get(getTileKey(level - 1, childCol, childRow)),
        )
        .filter(
          (child): child is CodeTile =>
            child !== undefined && child.shownAt <= now,
        );
      const childLayers = loadedChildren.map((child) =>
        loadedLayer(child, getFade(child.shownAt, TILE_FADE_S, now)),
      );
      if (children.length > 0 && loadedChildren.length === children.length) {
        return childLayers;
      }
      // The coarser tile's masks go with it, since the stand-in shows part of its texture
      const standIn = getAncestorKeys(metadata, level, col, row)
        .map((ancestorKey) => codeTiles.get(ancestorKey))
        .find((ancestor) => ancestor && ancestor.shownAt <= now);
      const bounds = getTileBounds(metadata, level, col, row);
      const coarser = standIn
        ? [
            standInLayer(
              standIn,
              level,
              col,
              row,
              bounds,
              getTileProps(standIn, bounds, 1),
            ),
          ]
        : [];
      return [...coarser, ...childLayers];
    };
    const layers = neededCodeTiles.flatMap(([col, row]): Layer[] => {
      const tile = codeTiles.get(getTileKey(level, col, row));
      if (!tile) {
        return standInLayers(col, row);
      }
      // A tile that has just arrived fades in over its stand-ins
      const fade = getFade(tile.shownAt, TILE_FADE_S, now);
      const under = fade < 1 ? standInLayers(col, row) : [];
      return [...under, loadedLayer(tile, under.length > 0 ? fade : 1)];
    });
    masks().prune(drawn);
    tileClasses().prune(drawn);
    return layers;
  }

  /** Return the finest loaded code tile under a point and the pixel's index in it, null where the release has no tile, and undefined while no tile there has loaded. */
  function findTilePixel(
    point: Point,
  ): { tile: CodeTile; pixel: number } | null | undefined {
    if (
      point[0] < rasterLeft ||
      point[0] >= rasterRight ||
      point[1] <= rasterBottom ||
      point[1] > rasterTop
    ) {
      return null;
    }
    const size = metadata.tile_size_px;
    for (let tileLevel = level; tileLevel <= coarsestLevel; tileLevel++) {
      // The pixel's column east of the raster's west edge and row south of its north edge
      const pixelSize = metadata.pixel_size_m * 2 ** tileLevel;
      const col = Math.floor((point[0] - rasterLeft) / pixelSize);
      const row = Math.floor((rasterTop - point[1]) / pixelSize);
      const key = getTileKey(
        tileLevel,
        Math.floor(col / size),
        Math.floor(row / size),
      );
      // The release has no tile where the grid holds no pixel of the area
      if (!releaseTiles.has(key)) {
        return null;
      }
      const tile = codeTiles.get(key);
      if (tile) {
        return { tile, pixel: (row % size) * size + (col % size) };
      }
    }
    return undefined;
  }

  /** Load the missing tiles the view needs, with the coarsest code tiles and the backdrop, and stop loading the others. */
  function loadTiles(): void {
    // The tiles load onto the GPU, so wait until it's ready
    const device = context.device;
    if (!device) {
      return;
    }
    const requestCodeTile = (tileLevel: number, col: number, row: number) => ({
      key: getTileKey(tileLevel, col, row),
      load: (signal: AbortSignal) =>
        loadCodeTile(device, AREA_ID, tileLevel, col, row, signal),
    });
    codeTiles.need([
      ...neededCodeTiles.map(([col, row]) => requestCodeTile(level, col, row)),
      ...metadata.tiles[coarsestLevel].map(([col, row]) =>
        requestCodeTile(coarsestLevel, col, row),
      ),
    ]);
    const requestImageryTile = (z: number, x: number, y: number) => ({
      key: getImageryKey(z, x, y),
      load: (signal: AbortSignal) => loadImageryTile(device, z, x, y, signal),
    });
    imageryTiles.need([
      ...neededImageryTiles.map(([x, y]) =>
        requestImageryTile(imageryZoom, x, y),
      ),
      ...backdropTiles.map(([x, y]) => requestImageryTile(backdropZoom, x, y)),
    ]);
    // The view's tiles wait for each other, but at most TILE_REVEAL_WAIT_MS, so a slow
    // tile doesn't hold back the others
    viewShown = false;
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(revealTiles, TILE_REVEAL_WAIT_MS);
    if (isViewLoaded()) {
      revealTiles();
    }
  }

  return {
    /** Return a loaded code tile by its key, or undefined if it isn't loaded. */
    getTile: (key: string): CodeTile | undefined => codeTiles.get(key),

    /** Return the map's latest viewport, which places labels and is the cloud's view. */
    getViewport(): Viewport | null {
      return viewport;
    },

    /** Find the level, the imagery zoom and the tiles that a viewport needs, and load them once the camera has rested. */
    setViewport(newViewport: Viewport, loadNow = false): void {
      viewport = newViewport;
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
      // Each camera move restarts the wait, so a zoom or pan loads only the tiles of the
      // view it ends in and not those of the levels and places it passes
      window.clearTimeout(loadTimer);
      if (loadNow) {
        loadTiles();
      } else {
        loadTimer = window.setTimeout(loadTiles, TILE_LOAD_DELAY_MS);
      }
    },

    /** Return the map's layers at an opacity: the imagery, the cover outside the area, the code tiles and the drawn polygons. */
    getLayers(
      props: CodeTileProps,
      polygons: Ring[],
      opacity: number,
      grey: number,
      now: number,
    ): Layer[] {
      // Outside the area the page's background covers the imagery, around the raster, in
      // the squares of the tile grid without area and in the code tiles' outside pixels.
      // The cover stays opaque while the map fades, so the imagery there never shows.
      const emptySquares = emptyTiles.map(([col, row]) =>
        getTileBounds(metadata, level, col, row),
      );
      return [
        ...imageryLayers(opacity, grey, now),
        backgroundLayer([...getFrameAround(rasterBounds), ...emptySquares]),
        ...codeLayers(props, opacity, now),
        drawnPolygonsLayer(polygons, opacity),
      ];
    },

    /** Return the pixel under a point from the finest loaded code tile there, or null outside the area or while no tile there has loaded. */
    readPixel(point: Point): TilePixel | null {
      const found = findTilePixel(point);
      return found && found.tile.area[found.pixel] === 1
        ? {
            packedId: readPackedId(found.tile.rgba, found.pixel),
            inverseLengthByte: found.tile.rgba[4 * found.pixel + 3],
          }
        : null;
    },

    /** Return whether a point lies on a pixel of the area, judged by the finest loaded code tile under it, or true while none there has loaded. */
    isInArea(point: Point): boolean {
      const found = findTilePixel(point);
      return (
        found === undefined ||
        (found !== null && found.tile.area[found.pixel] === 1)
      );
    },

    /** Free tiles beyond the caches' limits once the view's tiles have faded in. */
    evict(): void {
      if (viewShown) {
        codeTiles.evict();
        imageryTiles.evict();
      }
    },

    /** Start loading the tiles of the latest viewport, as when the GPU becomes ready. */
    loadTiles,
  };
}

/** What createMap returns. */
export type MapTiles = ReturnType<typeof createMap>;

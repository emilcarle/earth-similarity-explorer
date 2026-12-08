import type { Device, Texture } from "@luma.gl/core";
import { decode } from "fast-png";
import type { Scores } from "./api";
import { getReleaseUrl, type ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import {
  MAX_TILE_PIXEL_WIDTH_PX,
  NO_CODE_ID,
  SCORE_LEVEL_MAX,
} from "./settings";
import { runInWorker } from "./workers";

/** A code tile on the GPU, its PNG for the workers that draw its selection mask, which of its pixels belong to the area, and from when it fades in (seconds on the page's clock, infinite until the page shows it). */
export type CodeTile = {
  level: number;
  col: number;
  row: number;
  texture: Texture;
  png: ArrayBuffer;
  area: Uint8Array;
  shownAt: number;
};

/** A code tile's pixels as stored in its PNG, and 1 for each pixel of the area (0 outside), row by row from the top-left pixel. */
export type DecodedTile = {
  width: number;
  height: number;
  rgba: Uint8Array;
  area: Uint8Array;
};

/** Return the name of a tile in the release, e.g. 2/3_1, which also identifies it on the page. */
export function getTileKey(level: number, col: number, row: number): string {
  return `${level}/${col}_${row}`;
}

/** Return the coarsest pyramid level whose pixels appear at most MAX_TILE_PIXEL_WIDTH_PX wide at this zoom. */
export function chooseLevel(metadata: ReleaseMetadata, zoom: number): number {
  // At zoom 0 one screen pixel is one metre, and each zoom step halves it
  const metresPerScreenPixel = 2 ** -zoom;
  // A level-L pixel is 2^L full-resolution pixels wide
  const level = Math.floor(
    Math.log2(
      (MAX_TILE_PIXEL_WIDTH_PX * metresPerScreenPixel) / metadata.pixel_size_m,
    ),
  );
  // Zoomed in beyond full resolution stays at level 0, zoomed out beyond the coarsest
  // level stays at the coarsest
  return Math.min(Math.max(level, 0), metadata.tiles.length - 1);
}

/** Return where a tile lies in scene coordinates (the area's centre at 0, 0). */
export function getTileBounds(
  metadata: ReleaseMetadata,
  level: number,
  col: number,
  row: number,
): Bounds {
  // A tile at level L spans tile_size_px × 2^L full-resolution pixels
  const span = metadata.tile_size_px * 2 ** level * metadata.pixel_size_m;
  // Columns count east from the code raster's west edge, rows south from its north edge
  const left = -(metadata.width * metadata.pixel_size_m) / 2 + col * span;
  const top = (metadata.height * metadata.pixel_size_m) / 2 - row * span;
  return [left, top - span, left + span, top];
}

/** Return the keys of the tiles at coarser levels that contain this tile, nearest first. */
export function getAncestorKeys(
  metadata: ReleaseMetadata,
  level: number,
  col: number,
  row: number,
): string[] {
  // A tile at level L + k spans 2^k × 2^k tiles of level L and contains those whose
  // column and row, divided by 2^k and rounded down, are its own
  return Array.from({ length: metadata.tiles.length - 1 - level }, (_, i) => {
    const k = i + 1;
    return getTileKey(
      level + k,
      Math.floor(col / 2 ** k),
      Math.floor(row / 2 ** k),
    );
  });
}

/** Return the column and row of the four tiles one level finer that make up a tile, whether or not the release has them. */
export function getChildTiles(col: number, row: number): [number, number][] {
  return [
    [2 * col, 2 * row],
    [2 * col + 1, 2 * row],
    [2 * col, 2 * row + 1],
    [2 * col + 1, 2 * row + 1],
  ];
}

/** Return whether a tile's square lies at least partly in view. */
function isInView(tile: Bounds, view: Bounds): boolean {
  const [left, bottom, right, top] = tile;
  const [viewLeft, viewBottom, viewRight, viewTop] = view;
  // Two rectangles overlap unless one lies wholly beside, above or below the other
  return (
    left < viewRight && right > viewLeft && bottom < viewTop && top > viewBottom
  );
}

/** Return the column and row of every tile of a level that holds pixels of the area and lies in view. */
export function findVisibleTiles(
  metadata: ReleaseMetadata,
  level: number,
  view: Bounds,
): [number, number][] {
  return metadata.tiles[level].filter(([col, row]) =>
    isInView(getTileBounds(metadata, level, col, row), view),
  );
}

/** Return the column and row of every square of a level's tile grid that lies in view but holds no pixel of the area. */
export function findEmptyTiles(
  metadata: ReleaseMetadata,
  level: number,
  view: Bounds,
): [number, number][] {
  // The release has a tile for each square of the grid with pixels of the area
  const withArea = new Set(
    metadata.tiles[level].map(([col, row]) => getTileKey(level, col, row)),
  );
  // The grid covers the code raster with squares of tile_size_px × 2^L pixels
  const tileSpanPx = metadata.tile_size_px * 2 ** level;
  const empty: [number, number][] = [];
  for (let row = 0; row < Math.ceil(metadata.height / tileSpanPx); row++) {
    for (let col = 0; col < Math.ceil(metadata.width / tileSpanPx); col++) {
      if (
        !withArea.has(getTileKey(level, col, row)) &&
        isInView(getTileBounds(metadata, level, col, row), view)
      ) {
        empty.push([col, row]);
      }
    }
  }
  return empty;
}

/** Download a code tile's PNG from the release. */
export async function fetchCodeTile(
  area: string,
  level: number,
  col: number,
  row: number,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const response = await fetch(
    `${getReleaseUrl(area)}/codes/${getTileKey(level, col, row)}.png`,
    { signal },
  );
  if (!response.ok) {
    throw new Error(
      `Code tile ${getTileKey(level, col, row)} answered ${response.status}`,
    );
  }
  return response.arrayBuffer();
}

/** Load a code tile from the release onto the GPU, decoded in a worker, with the pixels that belong to the area. */
export async function loadCodeTile(
  device: Device,
  area: string,
  level: number,
  col: number,
  row: number,
  signal: AbortSignal,
): Promise<CodeTile> {
  const png = await fetchCodeTile(area, level, col, row, signal);
  // The worker gets a copy, since the PNG it is handed moves there
  const copy = png.slice(0);
  const decoded = await runInWorker("decodeTile", { png: copy }, [copy]);
  return {
    level,
    col,
    row,
    texture: createTileTexture(device, decoded),
    png,
    area: decoded.area,
    shownAt: Number.POSITIVE_INFINITY,
  };
}

/** Decode a code tile's PNG, keeping every byte as stored, and mark the pixels that belong to the area. */
export function decodeCodeTile(png: ArrayBuffer): DecodedTile {
  // Decode the PNG in JavaScript. The pixels are codes and not colours, and a browser's
  // decoder may adjust colours or multiply them by alpha, which would change the codes.
  const image = decode(png);
  const rgba = new Uint8Array(image.data);
  const area = new Uint8Array(image.width * image.height);
  for (let pixel = 0; pixel < area.length; pixel++) {
    // The packed ID, with R holding the high byte as on the GPU
    const id =
      (rgba[4 * pixel] << 16) |
      (rgba[4 * pixel + 1] << 8) |
      rgba[4 * pixel + 2];
    area[pixel] = id === NO_CODE_ID ? 0 : 1;
  }
  return { width: image.width, height: image.height, rgba, area };
}

/** Put a decoded code tile into a GPU texture whose bytes are exactly the PNG's. */
export function createTileTexture(device: Device, tile: DecodedTile): Texture {
  // No mipmaps (an average of codes is meaningless) and no filtering
  const texture = device.createTexture({
    format: "rgba8unorm",
    width: tile.width,
    height: tile.height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(tile.rgba);
  return texture;
}

/** Return 1 for each pixel of a code tile that a search highlights at a threshold (0 for the others), row by row from the top-left pixel, by the same test the GPU makes. */
export function findHighlightedPixels(
  png: ArrayBuffer,
  scores: Scores,
  threshold: number,
  metadata: ReleaseMetadata,
): Uint8Array {
  // Decode the PNG in JavaScript, which keeps every byte as stored
  const image = decode(png);
  // The score of a code, its level decoded onto minus to plus the stage's score bound
  const toScore = (level: number, bound: number) =>
    (level / SCORE_LEVEL_MAX) * 2 * bound - bound;
  const highlighted = new Uint8Array(image.width * image.height);
  for (let pixel = 0; pixel < highlighted.length; pixel++) {
    const i = pixel * image.channels;
    const id =
      (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
    if (id === NO_CODE_ID) {
      continue;
    }
    // Add the pixel's two scores and multiply by its inverse length (the alpha byte on
    // the release's range)
    const inverseLength =
      metadata.inverse_length_min +
      (image.data[i + 3] / 255) *
        (metadata.inverse_length_max - metadata.inverse_length_min);
    const similarity =
      (toScore(
        scores.stage1[id >> metadata.stage2_bits],
        metadata.stage1_score_bound,
      ) +
        toScore(
          scores.stage2[id & ((1 << metadata.stage2_bits) - 1)],
          metadata.stage2_score_bound,
        )) *
      inverseLength;
    highlighted[pixel] = similarity >= threshold ? 1 : 0;
  }
  return highlighted;
}

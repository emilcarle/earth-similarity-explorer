import type { Device, Texture } from "@luma.gl/core";
import { decode } from "fast-png";
import type { Scores } from "./api";
import type { ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import {
  MAX_TILE_PIXEL_WIDTH_PX,
  NO_CODE_ID,
  RELEASE_URL,
  SCORE_LEVEL_MAX,
} from "./settings";

/** A code tile on the GPU, with its PNG kept to read the codes of a clicked pixel. */
export type CodeTile = {
  level: number;
  col: number;
  row: number;
  texture: Texture;
  png: ArrayBuffer;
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
    `${RELEASE_URL}/${area}/codes/${getTileKey(level, col, row)}.png`,
    { signal },
  );
  if (!response.ok) {
    throw new Error(
      `Code tile ${getTileKey(level, col, row)} answered ${response.status}`,
    );
  }
  return response.arrayBuffer();
}

/** Load a code tile from the release onto the GPU, keeping its PNG for clicks. */
export async function loadCodeTile(
  device: Device,
  area: string,
  level: number,
  col: number,
  row: number,
  signal: AbortSignal,
): Promise<CodeTile> {
  const png = await fetchCodeTile(area, level, col, row, signal);
  const texture = await createTileTexture(device, png);
  return { level, col, row, texture, png };
}

/** Decode a code tile's PNG into a GPU texture whose bytes are exactly the PNG's. */
export async function createTileTexture(
  device: Device,
  png: ArrayBuffer,
): Promise<Texture> {
  // Decode off the main thread. The pixels are codes and not colours, so the browser
  // must neither adjust their colours nor multiply them by alpha.
  const bitmap = await createImageBitmap(new Blob([png]), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  // No mipmaps (an average of codes is meaningless) and no filtering
  const texture = device.createTexture({
    format: "rgba8unorm",
    width: bitmap.width,
    height: bitmap.height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.copyExternalImage({ image: bitmap });
  bitmap.close();
  return texture;
}

/** Return the stage-1 and stage-2 code of a tile pixel, or null if it lies outside the area. */
export function readCodePair(
  png: ArrayBuffer,
  x: number,
  y: number,
  stage2Bits: number,
): [number, number] | null {
  // Decode the PNG in JavaScript, which keeps every byte as stored. A 2D canvas would
  // multiply R, G and B by the alpha byte and change the codes.
  const image = decode(png);
  const i = (y * image.width + x) * image.channels;
  // The same decoding as on the GPU, R holding the high byte
  const id =
    (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
  if (id === NO_CODE_ID) {
    return null;
  }
  return [id >> stage2Bits, id & ((1 << stage2Bits) - 1)];
}

/** Return the column and row within a code tile of each pixel of the area that a search highlights at a threshold, the same test the GPU makes. */
export function findHighlightedPixels(
  png: ArrayBuffer,
  scores: Scores,
  threshold: number,
  metadata: ReleaseMetadata,
): [number, number][] {
  // Decode the PNG in JavaScript, which keeps every byte as stored
  const image = decode(png);
  // The score of a code, its level decoded onto minus to plus the stage's score bound
  const toScore = (level: number, bound: number) =>
    (level / SCORE_LEVEL_MAX) * 2 * bound - bound;
  const highlighted: [number, number][] = [];
  for (let row = 0; row < image.height; row++) {
    for (let col = 0; col < image.width; col++) {
      const i = (row * image.width + col) * image.channels;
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
      if (similarity >= threshold) {
        highlighted.push([col, row]);
      }
    }
  }
  return highlighted;
}

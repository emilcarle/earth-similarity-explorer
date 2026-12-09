import type { Device, Texture } from "@luma.gl/core";
import pLimit from "p-limit";
import pRetry from "p-retry";
import proj4 from "proj4";
import {
  EOX_FIRST_RETRY_DELAY_MS,
  EOX_MAX_PARALLEL_REQUESTS,
  EOX_MAX_ZOOM,
  EOX_RETRIES,
  EOX_TILE_SIZE_PX,
  EOX_TILE_URL,
  MAX_BACKDROP_TILES,
  MERCATOR_WORLD_WIDTH_M,
} from "../settings";
import type { Bounds } from "./geometry";
import type { ReleaseMetadata } from "./release";

// EOX serves its imagery in Web Mercator tiles, while the scene is a flat UTM plane. Each
// tile is drawn as a quad between its four corners projected into the scene. Inside the
// tile this is off by less than one of its pixels from zoom 9 on (0.6 pixels at zoom 9 and
// 0.02 at zoom 14 in Bavaria), and a pixel appears at most one screen pixel wide.

/** A point as [x, y] */
type Point = [number, number];

/** Converts points between scene coordinates and Web Mercator metres. */
export type Projection = {
  toMercator: (point: Point) => Point;
  toScene: (point: Point) => Point;
};

/** An imagery tile on the GPU, and from when it fades in (seconds on the page's clock, infinite until the page shows it). */
export type ImageryTile = {
  z: number;
  x: number;
  y: number;
  texture: Texture;
  shownAt: number;
};

// One queue for all imagery requests of the page, which lets EOX_MAX_PARALLEL_REQUESTS run
// at once and makes the others wait
const imageryRequests = pLimit(EOX_MAX_PARALLEL_REQUESTS);

/** Return the projection between the area's scene coordinates and Web Mercator. */
export function createProjection(metadata: ReleaseMetadata): Projection {
  // proj4 knows every UTM zone by its EPSG code
  const utmToMercator = proj4(`EPSG:${metadata.epsg}`, "EPSG:3857");
  // Scene coordinates are UTM metres minus the code raster's centre
  const centreX = metadata.west + (metadata.width * metadata.pixel_size_m) / 2;
  const centreY =
    metadata.north - (metadata.height * metadata.pixel_size_m) / 2;
  return {
    toMercator: ([x, y]) => utmToMercator.forward([x + centreX, y + centreY]),
    toScene: (point) => {
      const [x, y] = utmToMercator.inverse(point);
      return [x - centreX, y - centreY];
    },
  };
}

/** Return the name of an imagery tile, e.g. 12/2178/1420, which also identifies it on the page. */
export function getImageryKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

/** Return the coarsest EOX zoom whose pixels appear at most one screen pixel wide at this camera zoom. */
export function chooseImageryZoom(
  projection: Projection,
  zoom: number,
): number {
  // Web Mercator stretches distances by about 1 / cos(latitude). Measure the stretch at
  // the area's centre as the length of one scene metre in Web Mercator metres.
  const [x0, y0] = projection.toMercator([0, 0]);
  const [x1, y1] = projection.toMercator([1, 0]);
  // At camera zoom 0 one screen pixel is one scene metre, and each zoom step halves it
  const mercatorMetresPerScreenPixel =
    Math.hypot(x1 - x0, y1 - y0) * 2 ** -zoom;
  // A tile at zoom z spans the world's width divided by 2^z in EOX_TILE_SIZE_PX pixels
  const z = Math.ceil(
    Math.log2(
      MERCATOR_WORLD_WIDTH_M /
        (EOX_TILE_SIZE_PX * mercatorMetresPerScreenPixel),
    ),
  );
  return Math.min(Math.max(z, 0), EOX_MAX_ZOOM);
}

/** Return the finest EOX zoom that covers the whole area with at most MAX_BACKDROP_TILES tiles. */
export function chooseBackdropZoom(
  projection: Projection,
  area: Bounds,
): number {
  // Each zoom step about quadruples the tiles over the area, so step up from zoom 0 until
  // the next zoom would need too many
  let z = 0;
  while (
    z < EOX_MAX_ZOOM &&
    findImageryTiles(projection, area, area, z + 1).length <= MAX_BACKDROP_TILES
  ) {
    z++;
  }
  return z;
}

/** Return the column and row of every imagery tile at zoom z that covers the part of the area in view. */
export function findImageryTiles(
  projection: Projection,
  area: Bounds,
  view: Bounds,
  z: number,
): [number, number][] {
  // The part of the area in view
  const left = Math.max(area[0], view[0]);
  const bottom = Math.max(area[1], view[1]);
  const right = Math.min(area[2], view[2]);
  const top = Math.min(area[3], view[3]);
  if (left >= right || bottom >= top) {
    return [];
  }
  // The rectangle is slightly rotated in Web Mercator, so project its corners and the
  // middles of its edges and take their extremes
  const points = [left, (left + right) / 2, right].flatMap((x) =>
    [bottom, (bottom + top) / 2, top].map((y) => projection.toMercator([x, y])),
  );
  // Tile columns count east from the world's west edge, rows south from its north edge
  const tileSpan = MERCATOR_WORLD_WIDTH_M / 2 ** z;
  const cols = points.map(([x]) =>
    Math.floor((x + MERCATOR_WORLD_WIDTH_M / 2) / tileSpan),
  );
  const rows = points.map(([, y]) =>
    Math.floor((MERCATOR_WORLD_WIDTH_M / 2 - y) / tileSpan),
  );
  const tiles: [number, number][] = [];
  for (let row = Math.min(...rows); row <= Math.max(...rows); row++) {
    for (let col = Math.min(...cols); col <= Math.max(...cols); col++) {
      tiles.push([col, row]);
    }
  }
  return tiles;
}

/** Return the keys of the imagery tiles at coarser zooms that contain this tile, nearest first. */
export function getImageryAncestorKeys(
  z: number,
  x: number,
  y: number,
): string[] {
  // A tile at zoom z − k contains the tiles whose column and row, divided by 2^k and
  // rounded down, are its own
  return Array.from({ length: z }, (_, i) => {
    const k = i + 1;
    return getImageryKey(z - k, Math.floor(x / 2 ** k), Math.floor(y / 2 ** k));
  });
}

/** Return where an imagery tile's corners lie in the scene, bottom-left, top-left, top-right and bottom-right as BitmapLayer takes them. */
export function getImageryCorners(
  projection: Projection,
  z: number,
  x: number,
  y: number,
): [Point, Point, Point, Point] {
  // The tile's edges in Web Mercator metres, with the world's centre at 0, 0
  const tileSpan = MERCATOR_WORLD_WIDTH_M / 2 ** z;
  const left = -MERCATOR_WORLD_WIDTH_M / 2 + x * tileSpan;
  const top = MERCATOR_WORLD_WIDTH_M / 2 - y * tileSpan;
  return [
    projection.toScene([left, top - tileSpan]),
    projection.toScene([left, top]),
    projection.toScene([left + tileSpan, top]),
    projection.toScene([left + tileSpan, top - tileSpan]),
  ];
}

/** Download an imagery tile from EOX, unless the signal stops it. */
function downloadImageryTile(
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal,
): Promise<Blob> {
  const url = EOX_TILE_URL.replace("{z}", `${z}`)
    .replace("{x}", `${x}`)
    .replace("{y}", `${y}`);
  // Wait for a free place in the queue, then download, retrying failed requests with
  // growing delays. A stopped request fails at once and frees its place.
  return imageryRequests(() =>
    pRetry(
      async () => {
        const response = await fetch(url, { signal });
        if (!response.ok) {
          throw new Error(
            `Imagery tile ${getImageryKey(z, x, y)} answered ${response.status}`,
          );
        }
        return response.blob();
      },
      {
        retries: EOX_RETRIES,
        minTimeout: EOX_FIRST_RETRY_DELAY_MS,
        factor: 2,
        signal,
      },
    ),
  );
}

/** Download an imagery tile from EOX and put it on the GPU, unless the signal stops it. */
export async function loadImageryTile(
  device: Device,
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
): Promise<ImageryTile> {
  // Decode the JPEG off the main thread
  const bitmap = await createImageBitmap(
    await downloadImageryTile(z, x, y, signal),
  );
  // Linear filtering blends neighbouring pixels when a tile is drawn larger or smaller
  // than its pixels
  const texture = device.createTexture({
    format: "rgba8unorm",
    width: bitmap.width,
    height: bitmap.height,
    mipLevels: 1,
    sampler: { minFilter: "linear", magFilter: "linear" },
  });
  texture.copyExternalImage({ image: bitmap });
  bitmap.close();
  return { z, x, y, texture, shownAt: Number.POSITIVE_INFINITY };
}

/** Download an imagery tile from EOX and return its pixels, to read the colour of single points. */
export async function loadImageryPixels(
  z: number,
  x: number,
  y: number,
): Promise<ImageData> {
  const bitmap = await createImageBitmap(await downloadImageryTile(z, x, y));
  // Draw the tile on a canvas of its own size, which hands back its pixels as RGBA bytes
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
    "2d",
  );
  if (!context) {
    throw new Error("The browser has no 2D canvas");
  }
  context.drawImage(bitmap, 0, 0);
  // A closed bitmap reports a size of 0, so the canvas gives the size
  bitmap.close();
  return context.getImageData(
    0,
    0,
    context.canvas.width,
    context.canvas.height,
  );
}

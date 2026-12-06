import { randomLcg, randomNormal } from "d3-random";
import { decode } from "fast-png";
import {
  chooseImageryZoom,
  getImageryKey,
  loadImageryPixels,
  type Projection,
} from "./imagery";
import type { ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import {
  type Cells,
  type DrawnPolygon,
  drawSelectionMask,
  getRingArea,
  getSelectionBounds,
  type SimilarSelection,
} from "./selection";
import {
  CLOUD_MAX_POINTS,
  CLOUD_MAX_TILES,
  CLOUD_SIMILAR_IMAGERY_PIXEL_FACTOR,
  CLOUD_SIMILAR_MAX_TILES,
  CLOUD_STACK_SEED,
  CLOUD_STACK_SPREAD,
  CLOUD_STACK_SPREAD_MAX,
  MERCATOR_WORLD_WIDTH_M,
  NO_CODE_ID,
  NO_IMAGERY_COLOR,
} from "./settings";
import {
  fetchCodeTile,
  findHighlightedPixels,
  findVisibleTiles,
  getTileBounds,
} from "./tiles";
import { runInWorker } from "./workers";

// The cloud's points are the pixels of a selection (drawn polygons and clicked cells, the
// pixels of Select similar, or the ground in view), read from the code tiles of the finest
// level within the page's
// budget of points. Each point keeps its map position, its two codes and its inverse
// length, so the GPU can place it in the cloud and highlight it like the map, an offset
// that spreads the points sharing a code pair, and whether it belongs to the visitor's
// selection when the cloud shows the view.

/** The ground a cloud's points come from, or the selection its points are marked by, as polygons and clicked cells or as the pixels of Select similar. */
export type SelectionShape = {
  polygons: DrawnPolygon[];
  cells: Cells;
  // The pixels of Select similar, which stand in place of the polygons and cells
  similar: SimilarSelection | null;
};

/** Return 1 for each pixel of a code tile in a shape (0 for the others), row by row from the top-left pixel. A similar selection holds the pixels its search highlights, the other shapes the pixels whose centres lie inside their polygons and cells. */
export function drawShapeMask(
  png: ArrayBuffer,
  shape: SelectionShape,
  bounds: Bounds,
  metadata: ReleaseMetadata,
): Uint8Array {
  const size = metadata.tile_size_px;
  return shape.similar
    ? findHighlightedPixels(
        png,
        shape.similar.scores,
        shape.similar.threshold,
        metadata,
      )
    : drawSelectionMask(
        shape.polygons,
        shape.cells,
        metadata,
        bounds,
        size,
        size,
      );
}

/** The pixels of a selection as the cloud's points, each value in point order. */
export type CloudPoints = {
  count: number;
  // Map position (x, y, 0) of each pixel's centre in scene coordinates
  positions: Float32Array;
  // Stage-1 and stage-2 code of each pixel
  codes: Float32Array;
  // Inverse length of each pixel's approximation
  inverseLengths: Float32Array;
  // True colour (red, green, blue, alpha) of each pixel from the imagery
  colors: Uint8Array;
  // Random offset (x, y, z) of each pixel from its code pair's place, in cloud units
  stackOffsets: Float32Array;
  // 1 for each pixel of the visitor's selection when the cloud shows other ground, else 0
  selected: Float32Array;
};

/** The selected pixels of one code tile, the points without their colours and offsets. */
export type SelectedPixels = Omit<CloudPoints, "colors" | "stackOffsets">;

/** Return the pixels of a code tile that belong to the area and lie in a shape, each marked when it also lies in a second shape. */
export function findSelectedPixels(
  png: ArrayBuffer,
  shape: SelectionShape,
  marks: SelectionShape | null,
  bounds: Bounds,
  metadata: ReleaseMetadata,
): SelectedPixels {
  // Decode the PNG in JavaScript, which keeps every byte as stored
  const image = decode(png);
  const { width, height } = image;
  const [left, , right, top] = bounds;
  const pixelSize = (right - left) / width;
  // The tile's pixels in the shape, and those in the marks. A similar selection decodes
  // the PNG once more for each mask, which costs a few milliseconds per tile.
  const inside = drawShapeMask(png, shape, bounds, metadata);
  const marked = marks ? drawShapeMask(png, marks, bounds, metadata) : null;

  // Room for every pixel of the tile, trimmed to the selected ones at the end
  const positions = new Float32Array(3 * width * height);
  const codes = new Float32Array(2 * width * height);
  const inverseLengths = new Float32Array(width * height);
  const selected = new Float32Array(width * height);
  let count = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const pixel = row * width + col;
      if (inside[pixel] === 0) {
        continue;
      }
      // Decode the packed ID (R holds the high byte and B the low byte), and skip pixels
      // outside the area
      const i = pixel * image.channels;
      const id =
        (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
      if (id === NO_CODE_ID) {
        continue;
      }
      // The pixel's centre in scene coordinates
      positions.set(
        [left + (col + 0.5) * pixelSize, top - (row + 0.5) * pixelSize, 0],
        3 * count,
      );
      // Split the ID into the stage-1 code (high bits) and the stage-2 code (low bits)
      codes.set(
        [id >> metadata.stage2_bits, id & ((1 << metadata.stage2_bits) - 1)],
        2 * count,
      );
      // The alpha byte stands for an inverse length on the release's range
      inverseLengths[count] =
        metadata.inverse_length_min +
        (image.data[i + 3] / 255) *
          (metadata.inverse_length_max - metadata.inverse_length_min);
      selected[count] = marked && marked[pixel] > 0 ? 1 : 0;
      count++;
    }
  }
  return {
    count,
    positions: positions.subarray(0, 3 * count),
    codes: codes.subarray(0, 2 * count),
    inverseLengths: inverseLengths.subarray(0, count),
    selected: selected.subarray(0, count),
  };
}

/** Return the finest pyramid level at which a shape has at most CLOUD_MAX_POINTS pixels in at most CLOUD_MAX_TILES code tiles, or CLOUD_SIMILAR_MAX_TILES for Select similar. */
export function chooseCloudLevel(
  metadata: ReleaseMetadata,
  shape: SelectionShape,
): number {
  const coarsest = metadata.tiles.length - 1;
  // A similar selection may lie in every tile of a level. Its ground is its share of the
  // full-resolution tiles' ground, which is a little more than the area's.
  const { similar } = shape;
  if (similar) {
    const tileGround = (metadata.tile_size_px * metadata.pixel_size_m) ** 2;
    const area = similar.share * metadata.tiles[0].length * tileGround;
    for (let level = 0; level < coarsest; level++) {
      const pixelCount = area / (metadata.pixel_size_m * 2 ** level) ** 2;
      const tileCount = metadata.tiles[level].length;
      if (
        pixelCount <= CLOUD_MAX_POINTS &&
        tileCount <= CLOUD_SIMILAR_MAX_TILES
      ) {
        return level;
      }
    }
    return coarsest;
  }
  // The shape's ground in square metres, the polygons' areas and the cells' squares
  const area =
    shape.polygons.reduce(
      (sum, { ring }) => sum + Math.abs(getRingArea(ring)),
      0,
    ) +
    [...shape.cells].reduce(
      (sum, [level, levelCells]) =>
        sum + levelCells.size * (metadata.pixel_size_m * 2 ** level) ** 2,
      0,
    );
  const bounds = getSelectionBounds(
    shape.polygons.map(({ ring }) => ring),
    shape.cells,
    metadata,
  );
  if (!bounds) {
    return coarsest;
  }
  for (let level = 0; level < coarsest; level++) {
    // A level-L pixel covers (2^L × pixel size)² square metres
    const pixelCount = area / (metadata.pixel_size_m * 2 ** level) ** 2;
    const tileCount = findVisibleTiles(metadata, level, bounds).length;
    if (pixelCount <= CLOUD_MAX_POINTS && tileCount <= CLOUD_MAX_TILES) {
      return level;
    }
  }
  return coarsest;
}

/** Return where a point lies among the imagery tiles of zoom z, as a column and a row with their fractions, counted east from the world's west edge and south from its north edge. */
function findImageryPlace(
  positions: Float32Array,
  point: number,
  projection: Projection,
  z: number,
): [number, number] {
  // A tile at zoom z spans the world's width divided by 2^z
  const tileSpan = MERCATOR_WORLD_WIDTH_M / 2 ** z;
  const [x, y] = projection.toMercator([
    positions[3 * point],
    positions[3 * point + 1],
  ]);
  return [
    (x + MERCATOR_WORLD_WIDTH_M / 2) / tileSpan,
    (MERCATOR_WORLD_WIDTH_M / 2 - y) / tileSpan,
  ];
}

/** Return the imagery tiles of zoom z that hold at least one point, each once. */
export function findPointImageryTiles(
  positions: Float32Array,
  projection: Projection,
  z: number,
): [number, number][] {
  const tiles = new Map<string, [number, number]>();
  for (let point = 0; point < positions.length / 3; point++) {
    const [tileX, tileY] = findImageryPlace(positions, point, projection, z);
    const tile: [number, number] = [Math.floor(tileX), Math.floor(tileY)];
    tiles.set(getImageryKey(z, ...tile), tile);
  }
  return [...tiles.values()];
}

/** Return the colour of the imagery pixel under each point, from imagery tiles of zoom z, or NO_IMAGERY_COLOR where a tile is missing. */
export function colorPoints(
  positions: Float32Array,
  projection: Projection,
  imagery: Map<string, ImageData>,
  z: number,
): Uint8Array {
  const colors = new Uint8Array((positions.length / 3) * 4);
  for (let point = 0; point < positions.length / 3; point++) {
    const [tileX, tileY] = findImageryPlace(positions, point, projection, z);
    const tile = imagery.get(
      getImageryKey(z, Math.floor(tileX), Math.floor(tileY)),
    );
    if (!tile) {
      colors.set([...NO_IMAGERY_COLOR, 255], 4 * point);
      continue;
    }
    // The tile pixel under the point, from its fractional place in the tile
    const col = Math.floor((tileX % 1) * tile.width);
    const row = Math.floor((tileY % 1) * tile.height);
    const i = 4 * (row * tile.width + col);
    colors.set(
      [tile.data[i], tile.data[i + 1], tile.data[i + 2], 255],
      4 * point,
    );
  }
  return colors;
}

/** Return a random offset for each point that spreads the points of one code pair over a patch whose area grows with their number, in cloud units. */
export function drawStackOffsets(
  codes: Float32Array,
  stage2Count: number,
): Float32Array {
  // Count the points of each code pair, numbered as stage-1 code × K2 + stage-2 code
  const count = codes.length / 2;
  const pairKeys = new Float64Array(count);
  const pairPoints = new Map<number, number>();
  for (let point = 0; point < count; point++) {
    pairKeys[point] = codes[2 * point] * stage2Count + codes[2 * point + 1];
    pairPoints.set(pairKeys[point], (pairPoints.get(pairKeys[point]) ?? 0) + 1);
  }
  // Draw each offset along x, y and z from a normal distribution with a fixed seed
  const normal = randomNormal.source(randomLcg(CLOUD_STACK_SEED))();
  const offsets = new Float32Array(3 * count);
  for (let point = 0; point < count; point++) {
    // The standard deviation grows with the square root of the pair's points, so the
    // patch's area grows with their number (a single point moves by a fraction of a pixel)
    const spread = Math.min(
      CLOUD_STACK_SPREAD * Math.sqrt(pairPoints.get(pairKeys[point]) ?? 1),
      CLOUD_STACK_SPREAD_MAX,
    );
    offsets.set(
      [spread * normal(), spread * normal(), spread * normal()],
      3 * point,
    );
  }
  return offsets;
}

/** Read the pixels of a shape from the code tiles of one pyramid level, with their true colour from the imagery, their offsets in the cloud and whether they lie in the marks. */
export async function buildCloudPoints(
  metadata: ReleaseMetadata,
  projection: Projection,
  rasterBounds: Bounds,
  area: string,
  shape: SelectionShape,
  marks: SelectionShape | null,
  level: number,
): Promise<CloudPoints> {
  // The code tiles the shape reaches into, and their selected pixels. A similar
  // selection may lie anywhere in the area.
  const selectionBounds = shape.similar
    ? rasterBounds
    : getSelectionBounds(
        shape.polygons.map(({ ring }) => ring),
        shape.cells,
        metadata,
      );
  if (!selectionBounds) {
    throw new Error("The selection is empty");
  }
  // The imagery at the coarsest EOX zoom whose pixels are at most a code pixel wide (one
  // screen pixel per code pixel), or for Select similar at most
  // CLOUD_SIMILAR_IMAGERY_PIXEL_FACTOR code pixels wide
  const imageryPixelSize =
    metadata.pixel_size_m *
    2 ** level *
    (shape.similar ? CLOUD_SIMILAR_IMAGERY_PIXEL_FACTOR : 1);
  const z = chooseImageryZoom(projection, -Math.log2(imageryPixelSize));
  // Only the imagery tiles under the points load, each once. Their loads start as soon as
  // a code tile's points are read, while the other code tiles are still read.
  const imageryLoads = new Map<string, Promise<ImageData>>();

  // Each tile is read in a worker as soon as it arrives, several at once
  const tiles = findVisibleTiles(metadata, level, selectionBounds);
  const parts = await Promise.all(
    tiles.map(async ([col, row]) => {
      const png = await fetchCodeTile(area, level, col, row);
      const part = await runInWorker(
        "selectPixels",
        {
          png,
          shape,
          marks,
          bounds: getTileBounds(metadata, level, col, row),
          metadata,
        },
        [png],
      );
      for (const [x, y] of findPointImageryTiles(
        part.positions,
        projection,
        z,
      )) {
        const key = getImageryKey(z, x, y);
        if (!imageryLoads.has(key)) {
          const load = loadImageryPixels(z, x, y);
          // A tile that fails leaves its points in NO_IMAGERY_COLOR instead of failing
          // the cloud, once all loads have settled below
          load.catch(() => {});
          imageryLoads.set(key, load);
        }
      }
      return part;
    }),
  );
  // Join the tiles' pixels into one array per value
  const count = parts.reduce((sum, part) => sum + part.count, 0);
  const positions = new Float32Array(3 * count);
  const codes = new Float32Array(2 * count);
  const inverseLengths = new Float32Array(count);
  const selected = new Float32Array(count);
  let offset = 0;
  for (const part of parts) {
    positions.set(part.positions, 3 * offset);
    codes.set(part.codes, 2 * offset);
    inverseLengths.set(part.inverseLengths, offset);
    selected.set(part.selected, offset);
    offset += part.count;
  }

  const imageryKeys = [...imageryLoads.keys()];
  const loaded = await Promise.allSettled(imageryLoads.values());
  const imagery = new Map<string, ImageData>();
  loaded.forEach((result, i) => {
    if (result.status === "fulfilled") {
      imagery.set(imageryKeys[i], result.value);
    }
  });
  return {
    count,
    positions,
    codes,
    inverseLengths,
    colors: colorPoints(positions, projection, imagery, z),
    stackOffsets: drawStackOffsets(codes, metadata.stage2_codes),
    selected,
  };
}

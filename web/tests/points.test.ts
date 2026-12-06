import { encode } from "fast-png";
import { expect, test } from "vitest";
import type { Projection } from "../src/imagery";
import {
  chooseCloudLevel,
  colorPoints,
  drawStackOffsets,
  findPointImageryTiles,
  findSelectedPixels,
} from "../src/points";
import type { ReleaseMetadata } from "../src/release";
import type { Ring, SimilarSelection } from "../src/selection";
import {
  CLOUD_MAX_POINTS,
  CLOUD_SIMILAR_MAX_TILES,
  CLOUD_STACK_SPREAD,
  CLOUD_STACK_SPREAD_MAX,
  MERCATOR_WORLD_WIDTH_M,
  NO_IMAGERY_COLOR,
} from "../src/settings";

// TESTS

test("a tile's selected pixels are those of the area with their centres inside a polygon, each counted once", () => {
  // A 2 × 2 tile of 10 m pixels from 0 to 20 m in both directions. Its top row holds the
  // pairs (3, 1) and (2, 0) packed with 1 stage-2 bit, its bottom row a pixel outside the
  // area and the pair (1, 1). The alpha bytes 0 and 255 stand for the inverse lengths
  // 0.9 and 1.1.
  const packedIds = [3 * 2 + 1, 2 * 2, 2 ** 24 - 1, 1 * 2 + 1];
  const alphas = [0, 255, 0, 255];
  const rgba = new Uint8Array(
    packedIds.flatMap((id, i) => [
      id >> 16,
      (id >> 8) & 255,
      id & 255,
      alphas[i],
    ]),
  );
  const png = encode({
    width: 2,
    height: 2,
    data: rgba,
    channels: 4,
    depth: 8,
  }).slice().buffer;
  const metadata = {
    tile_size_px: 2,
    stage2_bits: 1,
    inverse_length_min: 0.9,
    inverse_length_max: 1.1,
  } as ReleaseMetadata;
  // The tile's left half and its top half, which overlap on the top-left pixel
  const rings: Ring[] = [
    [
      [0, 0],
      [10, 0],
      [10, 20],
      [0, 20],
    ],
    [
      [0, 10],
      [20, 10],
      [20, 20],
      [0, 20],
    ],
  ];

  const pixels = findSelectedPixels(
    png,
    {
      polygons: rings.map((ring) => ({ ring, time: 1 })),
      cells: new Map(),
      similar: null,
    },
    null,
    [0, 0, 20, 20],
    metadata,
  );

  // The top row's two pixels, while the bottom-left one lies outside the area and the
  // bottom-right one outside both polygons
  expect(pixels.count).toBe(2);
  expect([...pixels.positions]).toEqual([5, 15, 0, 15, 15, 0]);
  expect([...pixels.codes]).toEqual([3, 1, 2, 0]);
  expect([...pixels.inverseLengths]).toEqual([
    Math.fround(0.9),
    Math.fround(1.1),
  ]);
});

test.each([
  // Twice the share whose pixels fit CLOUD_MAX_POINTS at full resolution, which fits
  // from level 1 on, where its tiles also fit CLOUD_SIMILAR_MAX_TILES
  [(2 * CLOUD_MAX_POINTS) / (4 * 250_000), 1, 1],
  // A share that fits at full resolution, whose tiles fit only from level 2 on
  [0.0001, CLOUD_SIMILAR_MAX_TILES + 1, 2],
])(
  "a similar selection of share %f with %i tiles at level 1 is read at level %i",
  (share, level1Tiles, level) => {
    // Tiles of 500 × 500 pixels of 10 m, 4 times as many at full resolution as at level 1,
    // and one tile at the coarsest level 3
    const metadata = {
      pixel_size_m: 10,
      tile_size_px: 500,
      tiles: [4 * level1Tiles, level1Tiles, 1, 1].map((count) =>
        Array.from({ length: count }, (_, i) => [i, 0]),
      ),
    } as ReleaseMetadata;
    // Only the share matters for the level, so the rest stays empty
    const similar = { share } as SimilarSelection;

    expect(
      chooseCloudLevel(metadata, { polygons: [], cells: new Map(), similar }),
    ).toBe(level);
  },
);

test("a point takes the colour of the imagery pixel under it, or NO_IMAGERY_COLOR without its imagery tile", () => {
  // Scene coordinates that are Web Mercator metres, and at zoom 1 one loaded tile of
  // 2 × 2 pixels, the south-east quarter of the world (column 1, row 1)
  const projection: Projection = {
    toMercator: (point) => point,
    toScene: (point) => point,
  };
  const tile = new ImageData(2, 2);
  // Its bottom-right pixel in a colour of its own
  tile.data.set([10, 20, 30, 255], 4 * 3);
  const imagery = new Map([["1/1/1", tile]]);
  // A point in the middle of the south-east quarter's bottom-right pixel, and one in the
  // north-west quarter, whose tile isn't loaded
  const quarter = MERCATOR_WORLD_WIDTH_M / 4;
  const positions = Float32Array.from([
    1.5 * quarter,
    -1.5 * quarter,
    0,
    -quarter,
    quarter,
    0,
  ]);

  const colors = colorPoints(positions, projection, imagery, 1);

  expect([...colors]).toEqual([10, 20, 30, 255, ...NO_IMAGERY_COLOR, 255]);
});

test("the imagery tiles under the points are listed once each", () => {
  // Scene coordinates that are Web Mercator metres, and at zoom 1 two points in the
  // south-east quarter of the world (column 1, row 1) and one in the north-west quarter
  const projection: Projection = {
    toMercator: (point) => point,
    toScene: (point) => point,
  };
  const quarter = MERCATOR_WORLD_WIDTH_M / 4;
  const positions = Float32Array.from([
    quarter,
    -quarter,
    0,
    1.5 * quarter,
    -1.5 * quarter,
    0,
    -quarter,
    quarter,
    0,
  ]);

  expect(findPointImageryTiles(positions, projection, 1)).toEqual([
    [1, 1],
    [0, 0],
  ]);
});

test("the points of a code pair spread with the square root of their number, up to the largest spread", () => {
  // 400 points of the pair (0, 1), 10,000 of the pair (2, 1) and one of the pair (0, 0)
  const pairs = [
    ...Array<number[]>(400).fill([0, 1]),
    ...Array<number[]>(10_000).fill([2, 1]),
    [0, 0],
  ];
  const codes = Float32Array.from(pairs.flat());

  const offsets = drawStackOffsets(codes, 4);

  /** Return the standard deviation of the offsets of the points from first to last. */
  const getSpread = (first: number, last: number) => {
    const values = offsets.subarray(3 * first, 3 * last);
    return Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
  };
  // √400 = 20 times the spread per point, and √10,000 = 100 times capped at the largest
  // spread, each within 5 % (the sampling noise of 1,200 draws is about 2 %)
  expect(getSpread(0, 400) / (20 * CLOUD_STACK_SPREAD)).toBeCloseTo(1, 1);
  expect(getSpread(400, 10_400) / CLOUD_STACK_SPREAD_MAX).toBeCloseTo(1, 1);
  // A single point moves by less than a few times the spread per point
  expect(getSpread(10_400, 10_401)).toBeLessThan(5 * CLOUD_STACK_SPREAD);
});

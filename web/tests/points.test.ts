import { encode } from "fast-png";
import { expect, test } from "vitest";
import type { Projection } from "../src/imagery";
import { colorPoints, findSelectedPixels } from "../src/points";
import type { ReleaseMetadata } from "../src/release";
import type { Ring } from "../src/selection";
import { MERCATOR_WORLD_WIDTH_M, NO_IMAGERY_COLOR } from "../src/settings";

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

  const pixels = findSelectedPixels(png, rings, [0, 0, 20, 20], metadata);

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

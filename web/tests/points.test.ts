import { encode } from "fast-png";
import { expect, test } from "vitest";
import type { Projection } from "../src/imagery";
import {
  colorPoints,
  drawStackOffsets,
  findPointImageryTiles,
  findSelectedPixels,
} from "../src/points";
import type { ReleaseMetadata } from "../src/release";
import type { Ring } from "../src/selection";
import {
  CLOUD_STACK_SPREAD,
  CLOUD_STACK_SPREAD_MAX,
  MERCATOR_WORLD_WIDTH_M,
  NO_IMAGERY_COLOR,
} from "../src/settings";

test("a tile's points are the pixels of the area whose centres lie inside the view", () => {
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
  const view: Ring = [
    [0, 0],
    [10, 0],
    [10, 10],
    [20, 10],
    [20, 20],
    [0, 20],
  ];

  const pixels = findSelectedPixels(png, view, [0, 0, 20, 20], metadata);

  expect(pixels.count).toBe(2);
  expect([...pixels.positions]).toEqual([5, 15, 0, 15, 15, 0]);
  expect([...pixels.codes]).toEqual([3, 1, 2, 0]);
  expect([...pixels.inverseLengths]).toEqual([
    Math.fround(0.9),
    Math.fround(1.1),
  ]);
});

test("a point takes the colour of the imagery pixel under it, or NO_IMAGERY_COLOR without its imagery tile", () => {
  const projection: Projection = {
    toMercator: (point) => point,
    toScene: (point) => point,
  };
  const tile = new ImageData(2, 2);
  tile.data.set([10, 20, 30, 255], 4 * 3);
  const imagery = new Map([["1/1/1", tile]]);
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
  const pairs = [
    ...Array<number[]>(400).fill([0, 1]),
    ...Array<number[]>(10_000).fill([2, 1]),
    [0, 0],
  ];
  const codes = Float32Array.from(pairs.flat());

  const offsets = drawStackOffsets(codes, 4);

  const getSpread = (first: number, last: number) => {
    const values = offsets.subarray(3 * first, 3 * last);
    return Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
  };
  expect(getSpread(0, 400) / (20 * CLOUD_STACK_SPREAD)).toBeCloseTo(1, 1);
  expect(getSpread(400, 10_400) / CLOUD_STACK_SPREAD_MAX).toBeCloseTo(1, 1);
  expect(getSpread(10_400, 10_401)).toBeLessThan(5 * CLOUD_STACK_SPREAD);
});

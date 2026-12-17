import { expect, test } from "vitest";
import { findLitPixels, getRankShares, placeInBall } from "../src/introData";

// Four pixels along the cloud's axes (up, across, depth), one row per pixel
const cloudPlaces = Float32Array.from(
  [
    [2, 0.1, 0],
    [-1, 0.2, 0.1],
    [0.1, 0.5, 0],
    [0, 0.2, 3],
  ].flat(),
);

function getBallDistance(ballPlaces: Float32Array, pixel: number): number {
  return Math.hypot(...ballPlaces.subarray(3 * pixel, 3 * pixel + 3));
}

test("each value's share is the middle of its rank's slot among the values", () => {
  const shares = getRankShares(Float32Array.from([3, 1, 2]));

  expect([...shares]).toEqual(
    [5 / 6, 1 / 6, 3 / 6].map((share) => Math.fround(share)),
  );
});

test("the pixel farthest from the cloud's centre lies farthest out inside the ball", () => {
  const ballPlaces = placeInBall(cloudPlaces);
  const distances = [0, 1, 2, 3].map((pixel) =>
    getBallDistance(ballPlaces, pixel),
  );

  expect(Math.max(...distances)).toBe(distances[3]);
  expect(distances[3]).toBeLessThanOrEqual(1);
});

test("a pixel pointing up in the cloud lies above one pointing down", () => {
  const ballPlaces = placeInBall(cloudPlaces);

  expect(ballPlaces[3 * 0 + 1]).toBeGreaterThan(0);
  expect(ballPlaces[3 * 1 + 1]).toBeLessThan(0);
});

test("a pixel is lit when its codes' scores times its inverse length reach the threshold", () => {
  const points = {
    count: 3,
    codes: Float32Array.from([0, 0, 1, 0, 1, 1]),
    inverseLengths: Float32Array.from([1, 1, 2]),
  };
  const table = {
    stage1: Float32Array.from([0.25, 0.5]),
    stage2: Float32Array.from([0.25, -0.25]),
  };

  const lit = findLitPixels(points, table, 0.5);

  // Scores 0.5, 0.75 and 0.5
  expect([...lit]).toEqual([1, 1, 1]);
  expect([...findLitPixels(points, table, 0.6)]).toEqual([0, 1, 0]);
});

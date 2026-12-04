import { expect, test } from "vitest";
import {
  DEFAULT_SLIDER_SHARE,
  SLIDER_MIN_SHARE,
  SLIDER_SHARE_POSITIONS,
} from "../src/settings";
import {
  describePosition,
  getPositionShare,
  getSharePosition,
  getThreshold,
  type SliderTable,
} from "../src/slider";

// HELPER FUNCTIONS

/** Return a slider table whose threshold and share at position p are p / 1000 and 1 / (p + 1). */
function buildTable(): SliderTable {
  const positions = Array.from({ length: SLIDER_SHARE_POSITIONS }, (_, p) => p);
  return {
    thresholds: Float32Array.from(positions, (p) => p / 1000),
    shares: Float32Array.from(positions, (p) => 1 / (p + 1)),
  };
}

// TESTS

test.each([
  [0, 1],
  [100, 0.1],
  [200, 0.01],
  [400, 1e-4],
])(
  "slider position %i stands for the share %f of the area and back",
  (position, share) => {
    expect(getPositionShare(position)).toBeCloseTo(share, 12);
    expect(getSharePosition(share)).toBe(position);
    // The shares end at the smallest one, and the slider starts at the default
    expect(getPositionShare(SLIDER_SHARE_POSITIONS - 1)).toBeCloseTo(
      SLIDER_MIN_SHARE,
      12,
    );
    expect(getSharePosition(DEFAULT_SLIDER_SHARE)).toBe(200);
  },
);

test("a slider position's threshold is the search's, and highlights nothing before a search and at the last position", () => {
  const table = buildTable();

  expect(getThreshold(250, table)).toBeCloseTo(0.25, 6);
  expect(getThreshold(250, null)).toBe(Number.POSITIVE_INFINITY);
  expect(getThreshold(SLIDER_SHARE_POSITIONS, table)).toBe(
    Number.POSITIVE_INFINITY,
  );
});

test.each([
  // Before a search the share the position stands for
  [200, false, "1.00 % of the area"],
  [400, false, "0.0100 % of the area"],
  // After a search the share actually highlighted and the threshold
  [3, true, "25.0 % of the area · similarity\u00a0≥\u00a00.0030"],
  [SLIDER_SHARE_POSITIONS, true, "nothing"],
])(
  "slider position %i (searched %s) is described as %s",
  (position, searched, text) => {
    expect(describePosition(position, searched ? buildTable() : null)).toBe(
      text,
    );
  },
);

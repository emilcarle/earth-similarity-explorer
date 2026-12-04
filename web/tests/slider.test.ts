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
  getSliderPosition,
  getSliderValue,
  getThreshold,
  listSliderBreaks,
  listSliderTicks,
  type SliderTable,
} from "../src/slider";

// HELPER FUNCTIONS

/** Return a slider table whose threshold and share at position p are p / 1000 and 1 / (p + 1), with breaks at positions 63 and 169. */
function buildTable(): SliderTable {
  const positions = Array.from({ length: SLIDER_SHARE_POSITIONS }, (_, p) => p);
  return {
    thresholds: Float32Array.from(positions, (p) => p / 1000),
    shares: Float32Array.from(positions, (p) => 1 / (p + 1)),
    breaks: [63, 169],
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

test("the slider runs from nothing at the left to the whole area at the right, labelled at every factor of ten", () => {
  // The last position (nothing) is the input's left end, and position 0 (the whole area)
  // its right end
  expect(getSliderValue(SLIDER_SHARE_POSITIONS)).toBe(0);
  expect(getSliderValue(0)).toBe(SLIDER_SHARE_POSITIONS);
  expect(getSliderPosition(getSliderValue(123))).toBe(123);

  const ticks = listSliderTicks();

  expect(ticks.map((tick) => tick.text)).toEqual([
    "100 %",
    "10 %",
    "1 %",
    "0.1 %",
    "0.01 %",
  ]);
  // 100 % at the right end, 1 % at position 200 and 0.01 % one value right of the left end
  expect(ticks[0].offset).toBe(1);
  expect(ticks[2].offset).toBeCloseTo(201 / 401, 12);
  expect(ticks[4].offset).toBeCloseTo(1 / 401, 12);
});

test("a search's natural breaks become marks at their slider positions that say what they highlight, and there are none before a search", () => {
  const marks = listSliderBreaks(buildTable());

  expect(marks.map((mark) => mark.position)).toEqual([63, 169]);
  // Position 63 is 401 − 63 = 338 values from the left end of 401
  expect(marks[0].offset).toBeCloseTo(338 / 401, 12);
  expect(marks[1].text).toBe(
    "Natural break at 0.588 % of the area · similarity\u00a0≥\u00a00.1690",
  );
  expect(listSliderBreaks(null)).toEqual([]);
});

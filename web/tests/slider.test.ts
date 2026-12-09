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

/** Return a slider table whose threshold and share at position p are p / 1000 and 1 / (p + 1), with class marks at positions 63, 66 and 169. */
function buildTable(): SliderTable {
  const positions = Array.from({ length: SLIDER_SHARE_POSITIONS }, (_, p) => p);
  return {
    thresholds: Float32Array.from(positions, (p) => p / 1000),
    shares: Float32Array.from(positions, (p) => 1 / (p + 1)),
    marks: [
      { key: "wheat", position: 63, f1: 0.5 },
      { key: "barley", position: 66, f1: 0.7 },
      { key: "water", position: 169, f1: 0.912 },
    ],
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
  // After a search the share actually highlighted
  [3, true, "25.0 % of the area"],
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

test("class marks close together share the mark of the best class, which names them all and what it highlights, and there are none before a search", () => {
  const classNames = new Map([
    ["wheat", "Wheat (Crops)"],
    ["barley", "Barley (Crops)"],
    ["water", "Water (CORINE)"],
  ]);

  const marks = listSliderBreaks(buildTable(), classNames);

  // Wheat lies within SLIDER_MARK_MERGE_POSITIONS of barley, whose F1 is better
  expect(marks.map((mark) => mark.position)).toEqual([66, 169]);
  // Position 66 is 401 − 66 = 335 values from the left end of 401
  expect(marks[0].offset).toBeCloseTo(335 / 401, 12);
  expect(marks[0].text).toBe(
    "Barley (Crops) (F1 0.70), Wheat (Crops) (F1 0.50) at 1.49 % of the area",
  );
  expect(marks[1].text).toBe("Water (CORINE) (F1 0.91) at 0.588 % of the area");
  expect(listSliderBreaks(null, classNames)).toEqual([]);
});

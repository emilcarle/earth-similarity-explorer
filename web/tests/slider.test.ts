import { expect, test } from "vitest";
import {
  findDefaultPosition,
  formatPoints,
  getLitShare,
  getScrubSpeed,
  getSimilarityPosition,
  groupClassMarks,
  type SliderTable,
} from "../src/data/slider";
import {
  DEFAULT_LIT_SHARE,
  SLIDER_MARK_MERGE_POSITIONS,
  SLIDER_SCRUB_MIN_SPEED,
  SLIDER_SCRUB_RANGE_PX,
  SLIDER_SCRUB_TRACK_PX,
  SLIDER_STEPS,
} from "../src/settings";

// HELPER FUNCTIONS

/** Return a slider table whose thresholds run from −1 at position 0 to +1 at the last position in equal steps, and whose lit share falls from 1 at position 0 to 0 at the last position. */
function buildTable(): SliderTable {
  const positions = Array.from({ length: SLIDER_STEPS + 1 }, (_, p) => p);
  return {
    thresholds: Float32Array.from(positions, (p) => (2 * p) / SLIDER_STEPS - 1),
    shares: Float32Array.from(positions, (p) => 1 - p / SLIDER_STEPS),
    marks: [],
  };
}

// TESTS

test.each([
  [0, "0.0 %"],
  [SLIDER_STEPS / 2, "50.0 %"],
  [SLIDER_STEPS, "100.0 %"],
])("slider position %i stands for %s similarity", (position, text) => {
  expect(formatPoints(position)).toBe(text);
});

test.each([
  // The area's least similar pixel lies at position 0 and its most similar at the last
  [-1, 0],
  [0, SLIDER_STEPS / 2],
  [1, SLIDER_STEPS],
])(
  "a similarity of %f lies at slider position %f, a linear step between the area's least and most similar pixel",
  (similarity, position) => {
    expect(getSimilarityPosition(similarity, buildTable())).toBeCloseTo(
      position,
      3,
    );
  },
);

test("the share of the area at least as similar as a pixel is read between the two positions around it", () => {
  const table = buildTable();

  expect(getLitShare(SLIDER_STEPS / 4 + 0.5, table)).toBeCloseTo(
    1 - (SLIDER_STEPS / 4 + 0.5) / SLIDER_STEPS,
    5,
  );
  // A pixel beyond the area's range stays at the end's share
  expect(getLitShare(SLIDER_STEPS + 3, table)).toBe(0);
});

test("a new search starts at the position whose lit share lies nearest to DEFAULT_LIT_SHARE", () => {
  const table = buildTable();

  const position = findDefaultPosition(table);

  expect(table.shares[position]).toBeCloseTo(DEFAULT_LIT_SHARE, 2);
});

test("class marks close together share the mark of the best class, and the groups are in position order", () => {
  const marks = [
    { key: "wheat", position: 300, f1: 0.5 },
    { key: "barley", position: 300 + SLIDER_MARK_MERGE_POSITIONS, f1: 0.7 },
    { key: "water", position: 100, f1: 0.912 },
  ];

  const groups = groupClassMarks(marks);

  expect(
    groups.map(({ position, marks }) => [
      position,
      marks.map(({ key }) => key),
    ]),
  ).toEqual([
    [100, ["water"]],
    [300 + SLIDER_MARK_MERGE_POSITIONS, ["barley", "wheat"]],
  ]);
});

test.each([
  // On the track the thumb follows the pointer, further away it slows to the slowest
  [0, 1],
  [SLIDER_SCRUB_TRACK_PX, 1],
  [
    SLIDER_SCRUB_TRACK_PX + SLIDER_SCRUB_RANGE_PX / 2,
    (1 + SLIDER_SCRUB_MIN_SPEED) / 2,
  ],
  [SLIDER_SCRUB_TRACK_PX + SLIDER_SCRUB_RANGE_PX * 3, SLIDER_SCRUB_MIN_SPEED],
])(
  "a drag %i pixels from the track moves the thumb at %f of the pointer's speed",
  (distance, speed) => {
    expect(getScrubSpeed(distance)).toBeCloseTo(speed, 10);
  },
);

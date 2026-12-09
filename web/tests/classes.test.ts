import { expect, test } from "vitest";
import {
  buildClassTable,
  findTileClasses,
  getClassProbability,
  readCurve,
} from "../src/data/classes";
import type { LabelClass, ReleaseMetadata } from "../src/data/release";
import { NO_CODE_ID, SCORE_LEVEL_MAX } from "../src/settings";

// HELPERS

/** Return the metadata of a release with 2 stage-1 and 2 stage-2 codes (1 stage-2 bit), score bounds of 1 and inverse lengths from 1 to 2. */
function createMetadata(): ReleaseMetadata {
  return {
    stage1_codes: 2,
    stage2_codes: 2,
    stage2_bits: 1,
    stage1_score_bound: 1,
    stage2_score_bound: 1,
    inverse_length_min: 1,
    inverse_length_max: 2,
  } as ReleaseMetadata;
}

/** Return a class whose probability rises in a straight line from 0 at score 0 to 1 at score 1, with an unstretched threshold of 0.1. */
function createClass(): LabelClass {
  return {
    threshold: 0.1,
    curve_scores: [0, 1],
    curve_probabilities: [0, 1],
  } as LabelClass;
}

/** Return a class's own search that stretches its scores by 2: code 1 of each stage scores 0.25 unstretched, code 0 scores −0.5. */
function createScores(stage1Levels: number[], stage2Levels: number[]) {
  return {
    scores: {
      stage1: Uint16Array.from(stage1Levels),
      stage2: Uint16Array.from(stage2Levels),
    },
    threshold: 0.2,
  };
}

// A level that stands for a score of 0.5 on a bound of 1, which is 0.25 unstretched
const HALF = Math.round((1.5 / 2) * SCORE_LEVEL_MAX);

// TESTS

test.each([
  [-1, 0.2],
  [0.5, 0.4],
  [2, 0.6],
])(
  "a curve gives the probability %f in a straight line between its points, and its end value beyond them",
  (score, probability) => {
    expect(readCurve(score, [0, 1], [0.2, 0.6])).toBeCloseTo(probability, 10);
  },
);

test("a class's probability for a pixel comes from its unstretched score, the codes' scores added and times the inverse length", () => {
  const table = buildClassTable(
    0,
    createClass(),
    createScores([0, HALF], [0, HALF]),
    createMetadata(),
  );

  // Codes 1 and 1 score 0.25 each, which an inverse length of 1.5 lifts to 0.75
  expect(getClassProbability(table, 1, 1, 1.5)).toBeCloseTo(0.75, 3);
});

test("each pixel of a tile takes its most probable class, the first of equally probable ones, and pixels outside the area none", () => {
  const metadata = createMetadata();
  // Class A likes stage-1 code 1, class B likes stage-2 code 1, both equally
  const tables = [
    buildClassTable(
      3,
      createClass(),
      createScores([0, HALF], [SCORE_LEVEL_MAX / 2, SCORE_LEVEL_MAX / 2]),
      metadata,
    ),
    buildClassTable(
      7,
      createClass(),
      createScores([SCORE_LEVEL_MAX / 2, SCORE_LEVEL_MAX / 2], [0, HALF]),
      metadata,
    ),
  ];
  // Three pixels with the pairs (1, 0), (0, 1) and (1, 1), then one outside the area,
  // all with the inverse length 1 (alpha byte 0)
  const packedIds = [2, 1, 3, NO_CODE_ID];
  const rgba = Uint8Array.from(
    packedIds.flatMap((id) => [id >> 16, (id >> 8) & 255, id & 255, 0]),
  );

  const classes = findTileClasses(rgba, tables, metadata);

  // Each first byte is the place of the class's colour plus 1
  expect([classes[0], classes[2], classes[4], classes[6]]).toEqual([
    4, 8, 4, 0,
  ]);
});

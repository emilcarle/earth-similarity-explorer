import { expect, test } from "vitest";
import type { ClassScores } from "../src/api";
import {
  assignClassSlots,
  buildClassTable,
  findPixelClasses,
  getClassProbability,
} from "../src/classes";
import type { LabelClass, ReleaseMetadata } from "../src/release";
import { NO_CLASS, SCORE_LEVEL_MAX } from "../src/settings";

function buildClass(scores: number[], probabilities: number[]): LabelClass {
  return {
    key: "set:1",
    label_set: "set",
    name: "Class",
    best_f1: 0.5,
    curve_scores: scores,
    curve_probabilities: probabilities,
  };
}

test.each([
  [-1, 0.1],
  [0, 0.1],
  [0.5, 0.3],
  [1, 0.5],
  [2, 0.5],
])(
  "a score of %d has the probability %d, between the curve's points and flat beyond its ends",
  (score, probability) => {
    const labelClass = buildClass([0, 1], [0.1, 0.5]);

    expect(getClassProbability(labelClass, score)).toBeCloseTo(probability);
  },
);

test("each pixel takes the slot of its most probable class and that class's probability", () => {
  const metadata = {
    stage1_score_bound: 1,
    stage2_score_bound: 1,
  } as ReleaseMetadata;
  const levelOf = (score: number) =>
    Math.round(((score + 1) / 2) * SCORE_LEVEL_MAX);
  const buildScores = (stage1: number[]): ClassScores => ({
    scores: {
      stage1: Uint16Array.from(stage1, levelOf),
      stage2: Uint16Array.from([levelOf(0)]),
    },
    threshold: 0,
    scale: 1,
  });
  // The probability rises from 0 to 1 between the scores -1 and 1
  const curve = buildClass([-1, 1], [0, 1]);
  const tables = [
    buildClassTable(curve, buildScores([0.8, -0.5]), 4),
    buildClassTable(curve, buildScores([0.2, 0.4]), 9),
  ];

  // The first pixel has the stage-1 code 0 and the second the stage-1 code 1
  const pixelClasses = findPixelClasses(
    tables,
    Float32Array.from([0, 0, 1, 0]),
    Float32Array.from([1, 1]),
    metadata,
  );

  // Slot 4 wins at 0.9 for the first pixel, and slot 9 at 0.7 for the second
  expect([...pixelClasses]).toEqual([
    4,
    Math.round(0.9 * 255),
    9,
    Math.round(0.7 * 255),
  ]);
});

test("without shown classes a pixel has no class", () => {
  const pixelClasses = findPixelClasses(
    [],
    Float32Array.from([0, 0]),
    Float32Array.from([1]),
    {} as ReleaseMetadata,
  );

  expect([...pixelClasses]).toEqual([NO_CLASS, 0]);
});

test("a class that stays active keeps its slot, and a newly active class takes the first free slot", () => {
  const previous = new Map([
    ["a", 0],
    ["b", 1],
    ["c", 2],
  ]);

  // Class b was switched off and class d on
  const slots = assignClassSlots(previous, ["a", "c", "d"]);

  expect([...slots.entries()]).toEqual([
    ["a", 0],
    ["c", 2],
    ["d", 1],
  ]);
});

import { expect, test } from "vitest";
import type { ClassScores } from "../src/api";
import { findMostProbableClasses, getClassProbability } from "../src/classes";
import type { CloudPoints } from "../src/points";
import type { LabelClass, ReleaseMetadata } from "../src/release";
import { SCORE_LEVEL_MAX } from "../src/settings";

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

test("each point is coloured by the class it most probably belongs to", () => {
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
  const points = {
    count: 2,
    codes: Float32Array.from([0, 0, 1, 0]),
    inverseLengths: Float32Array.from([1, 1]),
  } as CloudPoints;
  const curve = buildClass([-1, 1], [0, 1]);

  const winners = findMostProbableClasses(
    points,
    [
      { labelClass: curve, scores: buildScores([0.8, -0.5]) },
      { labelClass: curve, scores: buildScores([0.2, 0.4]) },
    ],
    metadata,
  );

  expect([...winners]).toEqual([0, 1]);
});

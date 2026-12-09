import { CLASS_CURVE_TABLE_SIZE, SCORE_LEVEL_MAX } from "../settings";
import type { LabelClass, ReleaseMetadata } from "./release";
import {
  decodeInverseLength,
  isAreaPixel,
  readPackedId,
  type Scores,
  splitPackedId,
} from "./scores";

// A pixel's class probability comes from its score under the class's signature, read from
// the class's probability curve. The API sends each class's code scores stretched by the
// class's score scale (as for any search), so the page divides them by that scale to get
// the unstretched scores the curve is drawn in. The scale is the class's threshold in the
// API's answer over the class's unstretched threshold in labels.json.

/** A class's own search as the API answers it, the scores of every code and the class's threshold, both stretched by the class's score scale. */
export type ClassScores = {
  scores: Scores;
  threshold: number;
};

/** A class's code scores and probability curve in the form the workers read quickly. A code's unstretched score is its level times the stage's step plus the stage's offset. */
export type ClassTable = {
  // Place of the class's colour in CLASS_PALETTE, which the overlays draw it in
  colorIndex: number;
  // Score level of every stage-1 and every stage-2 code, as the API sent them
  stage1: Uint16Array;
  stage2: Uint16Array;
  stage1Step: number;
  stage2Step: number;
  // The two stages' offsets added together, since a pixel's score adds both stages
  offset: number;
  // The curve's probability at CLASS_CURVE_TABLE_SIZE evenly spaced scores from the
  // curve's lowest score, step apart
  curveStart: number;
  curveStep: number;
  curve: Float32Array;
};

/** Return the probability at a score on a curve between its points, which stays at its end values beyond them. */
export function readCurve(
  score: number,
  curveScores: number[],
  curveProbabilities: number[],
): number {
  if (score <= curveScores[0]) {
    return curveProbabilities[0];
  }
  const last = curveScores.length - 1;
  if (score >= curveScores[last]) {
    return curveProbabilities[last];
  }
  // The first curve point beyond the score, then a straight line from the one before it
  const next = curveScores.findIndex((curveScore) => curveScore > score);
  const share =
    (score - curveScores[next - 1]) /
    (curveScores[next] - curveScores[next - 1]);
  return (
    curveProbabilities[next - 1] +
    share * (curveProbabilities[next] - curveProbabilities[next - 1])
  );
}

/** Build a class's table from its own search and its entry in labels.json, with the place of its colour in CLASS_PALETTE. */
export function buildClassTable(
  colorIndex: number,
  labelClass: LabelClass,
  classScores: ClassScores,
  metadata: ReleaseMetadata,
): ClassTable {
  // The API's threshold is the class's threshold stretched by the score scale. A level
  // stands for a score from minus to plus the stage's bound, which the scale divides.
  const scale = classScores.threshold / labelClass.threshold;
  const step = (bound: number) => (2 * bound) / SCORE_LEVEL_MAX / scale;
  // Read the curve at evenly spaced scores between its ends
  const curveScores = labelClass.curve_scores;
  const curveStart = curveScores[0];
  const curveStep =
    (curveScores[curveScores.length - 1] - curveStart) /
    (CLASS_CURVE_TABLE_SIZE - 1);
  return {
    colorIndex,
    stage1: classScores.scores.stage1,
    stage2: classScores.scores.stage2,
    stage1Step: step(metadata.stage1_score_bound),
    stage2Step: step(metadata.stage2_score_bound),
    offset:
      -(metadata.stage1_score_bound + metadata.stage2_score_bound) / scale,
    curveStart,
    curveStep,
    curve: Float32Array.from({ length: CLASS_CURVE_TABLE_SIZE }, (_, i) =>
      readCurve(
        curveStart + i * curveStep,
        curveScores,
        labelClass.curve_probabilities,
      ),
    ),
  };
}

/** Return a class's probability for a pixel from its codes and its inverse length. */
export function getClassProbability(
  table: ClassTable,
  stage1Code: number,
  stage2Code: number,
  inverseLength: number,
): number {
  const score =
    (table.stage1[stage1Code] * table.stage1Step +
      table.stage2[stage2Code] * table.stage2Step +
      table.offset) *
    inverseLength;
  // The nearest of the table's scores, kept within the table
  const index = Math.round((score - table.curveStart) / table.curveStep);
  return table.curve[Math.min(Math.max(index, 0), table.curve.length - 1)];
}

/** Write a pixel's most probable class among the tables into two bytes at an offset, the place of the class's colour plus 1 and its probability from 0 to 255. The first of equally probable classes wins. */
function writeMostProbable(
  classes: Uint8Array,
  offset: number,
  tables: ClassTable[],
  stage1Code: number,
  stage2Code: number,
  inverseLength: number,
): void {
  let best = -1;
  let bestProbability = -1;
  for (let i = 0; i < tables.length; i++) {
    const probability = getClassProbability(
      tables[i],
      stage1Code,
      stage2Code,
      inverseLength,
    );
    if (probability > bestProbability) {
      best = i;
      bestProbability = probability;
    }
  }
  if (best >= 0) {
    classes[offset] = tables[best].colorIndex + 1;
    classes[offset + 1] = Math.round(bestProbability * 255);
  }
}

/** Return each pixel's most probable class among the tables as two bytes per pixel, row by row from a code tile's top-left pixel. The first byte is the place of the class's colour in CLASS_PALETTE plus 1 (0 outside the area), the second its probability from 0 to 255. */
export function findTileClasses(
  rgba: Uint8Array,
  tables: ClassTable[],
  metadata: ReleaseMetadata,
): Uint8Array {
  const pixelCount = rgba.length / 4;
  const classes = new Uint8Array(2 * pixelCount);
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const packedId = readPackedId(rgba, pixel);
    if (!isAreaPixel(packedId)) {
      continue;
    }
    const [stage1Code, stage2Code] = splitPackedId(packedId, metadata);
    writeMostProbable(
      classes,
      2 * pixel,
      tables,
      stage1Code,
      stage2Code,
      decodeInverseLength(rgba[4 * pixel + 3], metadata),
    );
  }
  return classes;
}

/** Return each point's most probable class among the tables as two bytes per point, in point order, as findTileClasses writes them. */
export function findPointClasses(
  codes: Float32Array,
  inverseLengths: Float32Array,
  tables: ClassTable[],
): Uint8Array {
  const classes = new Uint8Array(2 * inverseLengths.length);
  for (let point = 0; point < inverseLengths.length; point++) {
    writeMostProbable(
      classes,
      2 * point,
      tables,
      codes[2 * point],
      codes[2 * point + 1],
      inverseLengths[point],
    );
  }
  return classes;
}

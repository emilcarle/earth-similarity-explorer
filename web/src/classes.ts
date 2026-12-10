import { type ClassScores, fetchClassScores } from "./api";
import type { CloudPoints } from "./points";
import type { LabelClass, ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import { SCORE_LEVEL_MAX } from "./settings";
import { findHighlightedPixels } from "./tiles";

const loads = new Map<string, Promise<ClassScores>>();

export function loadClassScores(
  area: string,
  key: string,
  metadata: ReleaseMetadata,
): Promise<ClassScores> {
  const cached = loads.get(key);
  if (cached) {
    return cached;
  }
  const load = fetchClassScores(area, key, metadata);
  load.catch(() => loads.delete(key));
  loads.set(key, load);
  return load;
}

export function getClassProbability(
  labelClass: LabelClass,
  score: number,
): number {
  const scores = labelClass.curve_scores;
  const probabilities = labelClass.curve_probabilities;
  if (score <= scores[0]) {
    return probabilities[0];
  }
  if (score >= scores[scores.length - 1]) {
    return probabilities[probabilities.length - 1];
  }
  let low = 0;
  let high = scores.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (scores[middle] <= score) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const span = scores[high] - scores[low];
  const t = span > 0 ? (score - scores[low]) / span : 0;
  return probabilities[low] + t * (probabilities[high] - probabilities[low]);
}

function decodeLevels(levels: Uint16Array, bound: number): Float32Array {
  return Float32Array.from(
    levels,
    (level) => (level / SCORE_LEVEL_MAX) * 2 * bound - bound,
  );
}

export function findMostProbableClasses(
  points: CloudPoints,
  classes: { labelClass: LabelClass; scores: ClassScores }[],
  metadata: ReleaseMetadata,
): Uint8Array {
  const decoded = classes.map(({ scores }) => ({
    stage1: decodeLevels(scores.scores.stage1, metadata.stage1_score_bound),
    stage2: decodeLevels(scores.scores.stage2, metadata.stage2_score_bound),
    scale: scores.scale,
  }));
  const winners = new Uint8Array(points.count).fill(255);
  for (let point = 0; point < points.count; point++) {
    const stage1Code = points.codes[2 * point];
    const stage2Code = points.codes[2 * point + 1];
    const inverseLength = points.inverseLengths[point];
    let best = -1;
    classes.forEach(({ labelClass }, i) => {
      const { stage1, stage2, scale } = decoded[i];
      const score =
        ((stage1[stage1Code] + stage2[stage2Code]) * inverseLength) / scale;
      const probability = getClassProbability(labelClass, score);
      if (probability > best) {
        best = probability;
        winners[point] = i;
      }
    });
  }
  return winners;
}

export function findClassBounds(
  png: ArrayBuffer,
  scores: ClassScores,
  tileBounds: Bounds,
  metadata: ReleaseMetadata,
): Bounds | null {
  const highlighted = findHighlightedPixels(png, [scores], metadata);
  const size = metadata.tile_size_px;
  const pixelSize = (tileBounds[2] - tileBounds[0]) / size;
  let bounds: Bounds | null = null;
  for (let pixel = 0; pixel < highlighted.length; pixel++) {
    if (highlighted[pixel] === 0) {
      continue;
    }
    const left = tileBounds[0] + (pixel % size) * pixelSize;
    const top = tileBounds[3] - Math.floor(pixel / size) * pixelSize;
    bounds = bounds
      ? [
          Math.min(bounds[0], left),
          Math.min(bounds[1], top - pixelSize),
          Math.max(bounds[2], left + pixelSize),
          Math.max(bounds[3], top),
        ]
      : [left, top - pixelSize, left + pixelSize, top];
  }
  return bounds;
}

import { decode } from "fast-png";
import { type ClassScores, fetchClassScores, type Scores } from "./api";
import type { LabelClass, ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import {
  CLASS_CURVE_STEPS,
  CLASS_LOADS_AT_ONCE,
  MAX_SHOWN_CLASSES,
  NO_CLASS,
  NO_CODE_ID,
  SCORE_LEVEL_MAX,
} from "./settings";
import {
  findHighlightedPixels,
  getInverseLength,
  readPackedId,
  splitPackedId,
} from "./tiles";

/** A shown class's scores and probability curve, as the workers read them. */
export type ClassTable = {
  slot: number;
  scores: Scores;
  scale: number;
  curveBottom: number;
  curveTop: number;
  curve: Float32Array;
};

const loads = new Map<string, Promise<ClassScores>>();
const waitingLoads: (() => void)[] = [];
let runningLoads = 0;

/** Wait until fewer than CLASS_LOADS_AT_ONCE class loads are running. */
async function startLoad(): Promise<void> {
  if (runningLoads < CLASS_LOADS_AT_ONCE) {
    runningLoads++;
    return;
  }
  // The finished load hands its turn to this one
  await new Promise<void>((resolve) => waitingLoads.push(resolve));
}

/** Hand the finished load's turn to the next waiting load. */
function finishLoad(): void {
  const next = waitingLoads.shift();
  if (next) {
    next();
  } else {
    runningLoads--;
  }
}

/** Load a class's own search once, at most CLASS_LOADS_AT_ONCE classes at a time. */
export function loadClassScores(
  area: string,
  key: string,
  metadata: ReleaseMetadata,
): Promise<ClassScores> {
  const cached = loads.get(key);
  if (cached) {
    return cached;
  }
  const load = (async () => {
    await startLoad();
    try {
      return await fetchClassScores(area, key, metadata);
    } finally {
      finishLoad();
    }
  })();
  // Forget a failed load, so the next request tries again
  load.catch(() => loads.delete(key));
  loads.set(key, load);
  return load;
}

/** Return a class's probability at a score, read from the class's curve. */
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

/** Build a shown class's table, its curve read at evenly spaced scores. */
export function buildClassTable(
  labelClass: LabelClass,
  scores: ClassScores,
  slot: number,
): ClassTable {
  const curveBottom = labelClass.curve_scores[0];
  const curveTop = labelClass.curve_scores[labelClass.curve_scores.length - 1];
  // Read the curve at CLASS_CURVE_STEPS scores from its first point to its last
  const curve = Float32Array.from({ length: CLASS_CURVE_STEPS }, (_, step) =>
    getClassProbability(
      labelClass,
      curveBottom + (step / (CLASS_CURVE_STEPS - 1)) * (curveTop - curveBottom),
    ),
  );
  return {
    slot,
    scores: scores.scores,
    scale: scores.scale,
    curveBottom,
    curveTop,
    curve,
  };
}

/** Read a class's probability at a score from the class's evenly spaced curve. */
function readCurve(table: ClassTable, score: number): number {
  const span = table.curveTop - table.curveBottom;
  // Place the score on the curve's steps, flat beyond its ends
  const share =
    span > 0 ? Math.min(Math.max((score - table.curveBottom) / span, 0), 1) : 0;
  const step = share * (CLASS_CURVE_STEPS - 1);
  const low = Math.min(Math.floor(step), CLASS_CURVE_STEPS - 2);
  // Interpolate linearly between the two steps around the score
  return (
    table.curve[low] + (step - low) * (table.curve[low + 1] - table.curve[low])
  );
}

/** Decode a class's score levels and divide them by the class's score scale. */
function decodeClassScores(
  levels: Uint16Array,
  bound: number,
  scale: number,
): Float32Array {
  return Float32Array.from(
    levels,
    (level) => ((level / SCORE_LEVEL_MAX) * 2 * bound - bound) / scale,
  );
}

/**
 * Find each pixel's most probable shown class and that class's probability.
 *
 * Returns two bytes per pixel, the class's slot and its probability times 255.
 * The first of several equally probable classes wins.
 */
export function findPixelClasses(
  tables: ClassTable[],
  codes: Float32Array,
  inverseLengths: Float32Array,
  metadata: ReleaseMetadata,
): Uint8Array {
  // Decode every shown class's scores once
  const decoded = tables.map(({ scores, scale }) => ({
    stage1: decodeClassScores(
      scores.stage1,
      metadata.stage1_score_bound,
      scale,
    ),
    stage2: decodeClassScores(
      scores.stage2,
      metadata.stage2_score_bound,
      scale,
    ),
  }));
  const pixelClasses = new Uint8Array(2 * inverseLengths.length);
  for (let pixel = 0; pixel < inverseLengths.length; pixel++) {
    const stage1Code = codes[2 * pixel];
    const stage2Code = codes[2 * pixel + 1];
    let bestSlot = NO_CLASS;
    let bestProbability = 0;
    // Keep the class that is more probable than every class before it
    tables.forEach((table, i) => {
      const score =
        (decoded[i].stage1[stage1Code] + decoded[i].stage2[stage2Code]) *
        inverseLengths[pixel];
      const probability = readCurve(table, score);
      if (bestSlot === NO_CLASS || probability > bestProbability) {
        bestSlot = table.slot;
        bestProbability = probability;
      }
    });
    pixelClasses[2 * pixel] = bestSlot;
    pixelClasses[2 * pixel + 1] = Math.round(bestProbability * 255);
  }
  return pixelClasses;
}

/** Find the most probable shown class of each pixel of a code tile, in pixel order. */
export function findTileClasses(
  png: ArrayBuffer,
  tables: ClassTable[],
  metadata: ReleaseMetadata,
): Uint8Array {
  const image = decode(png);
  const pixelCount = image.width * image.height;
  const codes = new Float32Array(2 * pixelCount);
  const inverseLengths = new Float32Array(pixelCount);
  const inside = new Uint8Array(pixelCount);
  // Read each pixel's two codes and inverse length from the tile
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const i = pixel * image.channels;
    const id = readPackedId(image.data, i);
    if (id === NO_CODE_ID) {
      continue;
    }
    inside[pixel] = 1;
    codes.set(splitPackedId(id, metadata), 2 * pixel);
    inverseLengths[pixel] = getInverseLength(image.data[i + 3], metadata);
  }
  const pixelClasses = findPixelClasses(
    tables,
    codes,
    inverseLengths,
    metadata,
  );
  // Pixels outside the area have no class
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    if (inside[pixel] === 0) {
      pixelClasses[2 * pixel] = NO_CLASS;
      pixelClasses[2 * pixel + 1] = 0;
    }
  }
  return pixelClasses;
}

/** Return the share of the pixels whose most probable class has each slot. */
export function getClassShares(pixelClasses: Uint8Array): Float64Array {
  const shares = new Float64Array(MAX_SHOWN_CLASSES);
  const pixelCount = pixelClasses.length / 2;
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const slot = pixelClasses[2 * pixel];
    if (slot !== NO_CLASS) {
      shares[slot] += 1 / pixelCount;
    }
  }
  return shares;
}

/**
 * Give each active class a colour slot.
 *
 * A class that stays active keeps its slot. The newly active classes take the first
 * free slots, the largest class first, while slots are left.
 */
export function assignClassSlots(
  previous: Map<string, number>,
  activeClasses: LabelClass[],
): Map<string, number> {
  const slots = new Map<string, number>();
  // Keep the slot of each class that stays active
  for (const { key } of activeClasses) {
    const slot = previous.get(key);
    if (slot !== undefined) {
      slots.set(key, slot);
    }
  }
  // Give the newly active classes the first free slots, the largest class first, so
  // the most common classes get the palette's most distinct colours
  const used = new Set(slots.values());
  const bySize = [...activeClasses].sort((a, b) => b.pixels - a.pixels);
  for (const { key } of bySize) {
    if (slots.has(key)) {
      continue;
    }
    const free = Array.from(
      { length: MAX_SHOWN_CLASSES },
      (_, slot) => slot,
    ).find((slot) => !used.has(slot));
    if (free === undefined) {
      break;
    }
    slots.set(key, free);
    used.add(free);
  }
  return slots;
}

/** Return the bounds of a tile's pixels that a class's own search highlights. */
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

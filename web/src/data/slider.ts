import {
  DEFAULT_LIT_SHARE,
  SLIDER_MARK_MERGE_POSITIONS,
  SLIDER_SCRUB_MIN_SPEED,
  SLIDER_SCRUB_RANGE_PX,
  SLIDER_SCRUB_TRACK_PX,
  SLIDER_STEPS,
} from "../settings";

// The slider sets the similarity threshold on a linear scale. Position 0 stands for the
// area's least similar pixel (0 points) and position SLIDER_STEPS for its most similar
// (100 points), with equal steps of similarity between them. A search answers with the
// threshold of every position and the share of the area each one lights.

/** A class that a search marks on the slider, with the class's key, the mark's slider position and the class's F1 there. */
export type ClassMark = {
  key: string;
  position: number;
  f1: number;
};

/** The similarity threshold of every slider position, the share of the area each one lights, and the class marks, for one search. */
export type SliderTable = {
  thresholds: Float32Array;
  shares: Float32Array;
  marks: ClassMark[];
};

/** A mark on the slider for one or more class marks close together, with its position and the marks it stands for, the best F1 first. */
export type MarkGroup = {
  position: number;
  marks: ClassMark[];
};

/** Return the slider's value at a position in points (0 to 100). */
export function getPositionPoints(position: number): number {
  return (position / SLIDER_STEPS) * 100;
}

/** Write a slider position's value as a percentage with one decimal. */
export function formatPoints(position: number): string {
  return `${getPositionPoints(position).toFixed(1)} %`;
}

/** Write a share of the area as a percentage with three significant digits. */
export function formatShare(share: number): string {
  return `${(share * 100).toPrecision(3)} %`;
}

/** Return the threshold at a slider position. */
export function getThreshold(position: number, table: SliderTable): number {
  return table.thresholds[position];
}

/** Return the slider position (a fraction) at which a similarity lies, from 0 at the area's least similar pixel to SLIDER_STEPS at its most similar. */
export function getSimilarityPosition(
  similarity: number,
  table: SliderTable,
): number {
  const lowest = table.thresholds[0];
  const highest = table.thresholds[SLIDER_STEPS];
  return ((similarity - lowest) / (highest - lowest)) * SLIDER_STEPS;
}

/** Return the share of the area lit at a position (a fraction), read between the two positions around it. */
export function getLitShare(position: number, table: SliderTable): number {
  const clamped = Math.min(Math.max(position, 0), SLIDER_STEPS);
  const below = Math.min(Math.floor(clamped), SLIDER_STEPS - 1);
  const share = clamped - below;
  return (
    table.shares[below] +
    share * (table.shares[below + 1] - table.shares[below])
  );
}

/** Return the position a new search starts at, the one whose lit share lies nearest to DEFAULT_LIT_SHARE. */
export function findDefaultPosition(table: SliderTable): number {
  let best = 0;
  table.shares.forEach((share, position) => {
    if (
      Math.abs(share - DEFAULT_LIT_SHARE) <
      Math.abs(table.shares[best] - DEFAULT_LIT_SHARE)
    ) {
      best = position;
    }
  });
  return best;
}

/** Group the class marks of a search, so marks within SLIDER_MARK_MERGE_POSITIONS of a group's best class join its group. The groups are in position order. */
export function groupClassMarks(marks: ClassMark[]): MarkGroup[] {
  // Go through the class marks from the best F1 down, so each group's first class is its
  // best one
  const groups: ClassMark[][] = [];
  for (const mark of [...marks].sort((a, b) => b.f1 - a.f1)) {
    const group = groups.find(
      ([best]) =>
        Math.abs(best.position - mark.position) <= SLIDER_MARK_MERGE_POSITIONS,
    );
    if (group) {
      group.push(mark);
    } else {
      groups.push([mark]);
    }
  }
  // Each group sits at its best class's position
  return groups
    .map((group) => ({ position: group[0].position, marks: group }))
    .sort((a, b) => a.position - b.position);
}

/** Return the speed at which a drag moves the thumb (SLIDER_SCRUB_MIN_SPEED to 1), from the pointer's distance to the track in screen pixels. Near the track the thumb follows the pointer, and further away it moves more slowly. */
export function getScrubSpeed(distance: number): number {
  const share = Math.min(
    Math.max(distance - SLIDER_SCRUB_TRACK_PX, 0) / SLIDER_SCRUB_RANGE_PX,
    1,
  );
  return 1 - share * (1 - SLIDER_SCRUB_MIN_SPEED);
}

import {
  SLIDER_MARK_MERGE_POSITIONS,
  SLIDER_MIN_SHARE,
  SLIDER_SHARE_POSITIONS,
  SLIDER_STEPS_PER_DECADE,
} from "./settings";

// The slider sets the share of the area to highlight on a log scale, from the whole area
// at position 0 down to the smallest share, and highlights nothing at its last position.
// Each search answers with the threshold of every position and the share it highlights.
// On screen the slider runs the other way, from nothing at the left to the whole area at
// the right, so a move to the right highlights more.

/** A class that a search marks on the slider, with the class's key, the mark's slider position and the class's F1 there. */
export type ClassMark = {
  key: string;
  position: number;
  f1: number;
};

/** The similarity threshold of every slider position with a share, the share of the area each one highlights, and the class marks, for one search. */
export type SliderTable = {
  thresholds: Float32Array;
  shares: Float32Array;
  marks: ClassMark[];
};

/** A mark on the slider for one or more class marks of a search, with its position, where it sits along the track, and the classes it names. */
export type SliderBreak = {
  position: number;
  offset: number;
  text: string;
};

/** A label under the slider, with its text and where it sits along the track (0 at the left end, 1 at the right end). */
export type SliderTick = {
  text: string;
  offset: number;
};

/** Return the value of the slider's input at a position, since the input counts from its left end and positions from the whole area at its right end. */
export function getSliderValue(position: number): number {
  return SLIDER_SHARE_POSITIONS - position;
}

/** Return the position the slider's input stands for at a value. */
export function getSliderPosition(value: number): number {
  return SLIDER_SHARE_POSITIONS - value;
}

/** Return where the thumb stands along the track at a position, 0 at the left end and 1 at the right end. */
export function getSliderOffset(position: number): number {
  return getSliderValue(position) / SLIDER_SHARE_POSITIONS;
}

/** Return a label for every factor of ten of the share, from the whole area down to the smallest share. */
export function listSliderTicks(): SliderTick[] {
  const decades = Math.round(Math.log10(1 / SLIDER_MIN_SHARE));
  return Array.from({ length: decades + 1 }, (_, decade) => ({
    // Powers of ten as percentages, which JavaScript writes exactly (100, 10, … 0.01)
    text: `${10 ** (2 - decade)} %`,
    offset: getSliderOffset(decade * SLIDER_STEPS_PER_DECADE),
  }));
}

/** Return the share of the area a slider position stands for. */
export function getPositionShare(position: number): number {
  // Each step down divides the share by the same factor, and SLIDER_STEPS_PER_DECADE
  // steps divide it by 10
  return 10 ** (-position / SLIDER_STEPS_PER_DECADE);
}

/** Return the slider position that stands for a share of the area. */
export function getSharePosition(share: number): number {
  return Math.round(Math.log10(1 / share) * SLIDER_STEPS_PER_DECADE);
}

/** Return the similarity threshold at a slider position, which highlights nothing before a search and at the last position. */
export function getThreshold(
  position: number,
  table: SliderTable | null,
): number {
  // No similarity reaches infinity
  return table && position < SLIDER_SHARE_POSITIONS
    ? table.thresholds[position]
    : Number.POSITIVE_INFINITY;
}

/** Write a share of the area as a percentage with three significant digits. */
export function formatShare(share: number): string {
  return `${(share * 100).toPrecision(3)} %`;
}

/** Describe what a slider position highlights, with the share it actually highlights once a search has found it. */
export function describePosition(
  position: number,
  table: SliderTable | null,
): string {
  if (position >= SLIDER_SHARE_POSITIONS) {
    return "nothing";
  }
  return `${describeShare(position, table)} of the area`;
}

/** Return the share of the area a slider position highlights as a percentage, the share it actually highlights once a search has found it. */
export function describeShare(
  position: number,
  table: SliderTable | null,
): string {
  if (position >= SLIDER_SHARE_POSITIONS) {
    return "0 %";
  }
  return formatShare(
    table ? table.shares[position] : getPositionShare(position),
  );
}

/** Return a mark on the slider for each group of class marks of the latest search, and none before a search. Class marks within SLIDER_MARK_MERGE_POSITIONS of the group's best class join its group. */
export function listSliderBreaks(
  table: SliderTable | null,
  classNames: Map<string, string>,
): SliderBreak[] {
  // Go through the class marks from the best F1 down, so each group's first class is its
  // best one
  const groups: ClassMark[][] = [];
  const byF1 = [...(table?.marks ?? [])].sort((a, b) => b.f1 - a.f1);
  for (const mark of byF1) {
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
  // Each group's mark sits at its best class's position and names every class in it
  return groups
    .map(([best, ...others]) => ({
      position: best.position,
      offset: getSliderOffset(best.position),
      text: `${[best, ...others]
        .map(
          (mark) =>
            `${classNames.get(mark.key) ?? mark.key} (F1 ${mark.f1.toFixed(2)})`,
        )
        .join(", ")} at ${describePosition(best.position, table)}`,
    }))
    .sort((a, b) => a.position - b.position);
}

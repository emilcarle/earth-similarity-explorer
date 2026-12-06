import {
  SLIDER_MIN_SHARE,
  SLIDER_SHARE_POSITIONS,
  SLIDER_STEPS_PER_DECADE,
} from "./settings";

// The slider sets the share of the area to highlight on a log scale, from the whole area
// at position 0 down to the smallest share, and highlights nothing at its last position.
// Each search answers with the threshold of every position and the share it highlights.
// On screen the slider runs the other way, from nothing at the left to the whole area at
// the right, so a move to the right highlights more.

/** The similarity threshold of every slider position with a share, the share of the area each one highlights, and the positions of the natural breaks in the similarities, for one search. */
export type SliderTable = {
  thresholds: Float32Array;
  shares: Float32Array;
  breaks: number[];
};

/** A mark on the slider at one of a search's natural breaks, with its position, where it sits along the track and what it highlights. */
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

/** Describe what a slider position highlights, with the share it actually highlights and its similarity once a search has found them. */
export function describePosition(
  position: number,
  table: SliderTable | null,
): string {
  if (position >= SLIDER_SHARE_POSITIONS) {
    return "nothing";
  }
  // Before a search only the share the position stands for is known
  if (!table) {
    return `${formatShare(getPositionShare(position))} of the area`;
  }
  // Pixels of equal similarity are highlighted together, so the actual share can be
  // larger than the position's. Non-breaking spaces (\u00a0) keep the similarity on one
  // line when the label wraps.
  const similarity = table.thresholds[position].toFixed(4);
  return `${formatShare(table.shares[position])} of the area · similarity\u00a0≥\u00a0${similarity}`;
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

/** Return the similarity at or above which a slider position highlights, with four decimals, or null before a search and at the position for nothing. */
export function describeThreshold(
  position: number,
  table: SliderTable | null,
): string | null {
  if (!table || position >= SLIDER_SHARE_POSITIONS) {
    return null;
  }
  return table.thresholds[position].toFixed(4);
}

/** Return a mark for each natural break of the latest search, and none before a search. */
export function listSliderBreaks(table: SliderTable | null): SliderBreak[] {
  return (table?.breaks ?? []).map((position) => ({
    position,
    offset: getSliderOffset(position),
    text: `Natural break at ${describePosition(position, table)}`,
  }));
}

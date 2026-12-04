import { SLIDER_SHARE_POSITIONS, SLIDER_STEPS_PER_DECADE } from "./settings";

// The slider sets the share of the area to highlight on a log scale, from the whole area
// at position 0 down to the smallest share, and highlights nothing at its last position.
// Each search answers with the threshold of every position and the share it highlights.

/** The similarity threshold of every slider position with a share, and the share of the area each one highlights, for one search. */
export type SliderTable = {
  thresholds: Float32Array;
  shares: Float32Array;
};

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
function formatShare(share: number): string {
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

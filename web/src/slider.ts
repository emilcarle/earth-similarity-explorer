import type { ClassMark, SliderTable } from "./api";
import {
  SLIDER_MARK_MERGE_POSITIONS,
  SLIDER_STEPS,
  SLIDER_TICK_PERCENTS,
} from "./settings";
import { formatPercent, markSignature, markText } from "./text";

export type SliderMark = {
  position: number;
  offset: number;
  text: string;
};

export type SliderTick = {
  text: string;
  offset: number;
};

export function clampPosition(position: number): number {
  return Math.min(Math.max(Math.round(position), 0), SLIDER_STEPS);
}

export function getPositionPercent(position: number): number {
  return (position / SLIDER_STEPS) * 100;
}

export function formatPosition(position: number): string {
  return formatPercent(getPositionPercent(position));
}

export function getSliderOffset(position: number): number {
  return 1 - position / SLIDER_STEPS;
}

export function getOffsetPosition(offset: number): number {
  return (1 - offset) * SLIDER_STEPS;
}

export function listSliderTicks(): SliderTick[] {
  return SLIDER_TICK_PERCENTS.map((percent) => ({
    text: formatPercent(percent, 0),
    offset: getSliderOffset((percent / 100) * SLIDER_STEPS),
  }));
}

export function getThreshold(
  position: number,
  table: SliderTable | null,
): number {
  return table ? table.thresholds[position] : Number.POSITIVE_INFINITY;
}

export function getRamp(table: SliderTable | null): [number, number] {
  return table
    ? [table.thresholds[0], table.thresholds[SLIDER_STEPS]]
    : [0, Number.POSITIVE_INFINITY];
}

export function getSimilarityPosition(
  similarity: number,
  table: SliderTable,
): number {
  const [bottom, top] = getRamp(table);
  return ((similarity - bottom) / (top - bottom)) * SLIDER_STEPS;
}

/**
 * List the slider's marks of the active classes and the selected classes.
 *
 * A mark within SLIDER_MARK_MERGE_POSITIONS of a group's leading mark joins that group
 * and shows at the leader's position. Selected classes lead first, then the best F1.
 */
export function listSliderMarks(
  table: SliderTable | null,
  activeKeys: Set<string>,
  selectedKeys: Set<string>,
  classNames: Map<string, string>,
): SliderMark[] {
  const groups: ClassMark[][] = [];
  // Rank the selected classes first, so each keeps its mark at its own position
  const ranked = (table?.marks ?? [])
    .filter((mark) => activeKeys.has(mark.key) || selectedKeys.has(mark.key))
    .sort(
      (a, b) =>
        Number(selectedKeys.has(b.key)) - Number(selectedKeys.has(a.key)) ||
        b.f1 - a.f1,
    );
  for (const mark of ranked) {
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
  return groups
    .map((group) => ({
      position: group[0].position,
      offset: getSliderOffset(group[0].position),
      text: markText(
        group.map((mark) =>
          markSignature(classNames.get(mark.key) ?? mark.key, mark.f1),
        ),
        formatPosition(group[0].position),
      ),
    }))
    .sort((a, b) => a.position - b.position);
}

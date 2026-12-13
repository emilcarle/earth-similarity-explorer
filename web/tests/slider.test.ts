import { expect, test } from "vitest";
import type { SliderTable } from "../src/api";
import { SLIDER_POSITIONS, SLIDER_STEPS } from "../src/settings";
import {
  clampPosition,
  formatPosition,
  getOffsetPosition,
  getSimilarityPosition,
  getSliderOffset,
  getThreshold,
  listSliderMarks,
  listSliderTicks,
} from "../src/slider";

function buildTable(marks: SliderTable["marks"] = []): SliderTable {
  return {
    thresholds: Float32Array.from(
      { length: SLIDER_POSITIONS },
      (_, position) => -1 + position / 500,
    ),
    shares: Float32Array.from(
      { length: SLIDER_POSITIONS },
      (_, position) => 1 - position / SLIDER_STEPS,
    ),
    marks,
  };
}

test("the slider runs from 100 % at its left end to 0 % at its right end, in steps of 0.1 points", () => {
  expect(getSliderOffset(SLIDER_STEPS)).toBe(0);
  expect(getSliderOffset(0)).toBe(1);
  expect(getOffsetPosition(0.25)).toBe(750);
  expect(formatPosition(758)).toBe("75.8 %");
  expect(clampPosition(1234.4)).toBe(SLIDER_STEPS);
  expect(
    listSliderTicks().map((tick) => Number(tick.offset.toFixed(3))),
  ).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
});

test("a position's threshold lies on a linear scale from the least to the most similar pixel", () => {
  const table = buildTable();

  expect(getThreshold(250, table)).toBe(Math.fround(-0.5));
  expect(getThreshold(250, null)).toBe(Number.POSITIVE_INFINITY);
  expect(getSimilarityPosition(0.5, table)).toBeCloseTo(750);
});

test("marks of active classes close together share the mark of the best class, which names them all", () => {
  const table = buildTable([
    { key: "a", position: 600, f1: 0.5 },
    { key: "b", position: 605, f1: 0.8 },
    { key: "c", position: 100, f1: 0.9 },
    { key: "d", position: 300, f1: 0.95 },
  ]);
  const names = new Map([
    ["a", "A"],
    ["b", "B"],
    ["c", "C"],
  ]);

  const marks = listSliderMarks(
    table,
    new Set(["a", "b", "c"]),
    new Set(),
    names,
  );

  expect(marks.map(({ position }) => position)).toEqual([100, 605]);
  expect(marks[1].text).toBe("B (F1 0.80), A (F1 0.50) at 60.5 %");
  expect(listSliderMarks(null, new Set(["a"]), new Set(), names)).toEqual([]);
});

test("a selected class's mark shows while the class is inactive and leads its group", () => {
  const table = buildTable([
    { key: "a", position: 600, f1: 0.1 },
    { key: "b", position: 605, f1: 0.8 },
    { key: "c", position: 100, f1: 0.9 },
  ]);
  const names = new Map([
    ["a", "A"],
    ["b", "B"],
  ]);

  const marks = listSliderMarks(table, new Set(["b"]), new Set(["a"]), names);

  expect(marks.map(({ position }) => position)).toEqual([600]);
  expect(marks[0].text).toBe("A (F1 0.10), B (F1 0.80) at 60.0 %");
});

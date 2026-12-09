import { expect, test } from "vitest";
import type { ReleaseLabels } from "../src/data/release";
import {
  getClassColorIndexes,
  getCodeColor,
} from "../src/scene/shaders/overlay";
import {
  CLASS_PALETTE,
  CODE_CHROMA,
  CODE_LIGHTNESS,
} from "../src/theme/colors";

// TESTS

test("each code pair's colour lies within the Codes overlay's lightness and chroma, the same for the same pair", () => {
  const colors = Array.from({ length: 2000 }, (_, i) => getCodeColor(i * 4099));

  for (const [lightness, chroma, hue] of colors) {
    expect(lightness).toBeGreaterThanOrEqual(CODE_LIGHTNESS[0]);
    expect(lightness).toBeLessThanOrEqual(CODE_LIGHTNESS[1]);
    expect(chroma).toBeGreaterThanOrEqual(CODE_CHROMA[0]);
    expect(chroma).toBeLessThanOrEqual(CODE_CHROMA[1]);
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThanOrEqual(360);
  }
  expect(getCodeColor(4099)).toEqual(colors[1]);
  // Neighbouring pairs get hues far apart, so codes side by side are told apart
  const hues = [1, 2, 3].map((id) => getCodeColor(id)[2]);
  expect(new Set(hues.map((hue) => Math.round(hue / 30))).size).toBeGreaterThan(
    1,
  );
});

test("classes take the palette's colours by their order within their label set, starting over after the last", () => {
  // Two label sets, the second with one class more than the palette has colours
  const labels = {
    classes: [
      ...["a", "b"].map((key) => ({ key, label_set: "first" })),
      ...Array.from({ length: CLASS_PALETTE.length + 1 }, (_, i) => ({
        key: `c${i}`,
        label_set: "second",
      })),
    ],
  } as ReleaseLabels;

  const indexes = getClassColorIndexes(labels);

  expect(indexes.slice(0, 3)).toEqual([0, 1, 0]);
  expect(indexes.at(-1)).toBe(0);
});

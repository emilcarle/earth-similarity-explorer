import { expect, test } from "vitest";
import {
  type LabelCandidate,
  mergeLabels,
} from "../src/scene/layers/cloudLayers";

// HELPERS

/** Return a class label before merging, named like its key, at a place on the screen. */
function candidate(key: string, x: number, y: number): LabelCandidate {
  return { key, name: key, place: [x, y, 0], screen: [x, y] };
}

// TESTS

test("a class label whose box would overlap an earlier label joins it, and labels apart stay apart", () => {
  // Two short labels a few pixels apart, and one far away
  const labels = mergeLabels([
    candidate("Arable land", 100, 100),
    candidate("Pastures", 108, 110),
    candidate("Water bodies", 400, 300),
  ]);

  expect(labels.map(({ keys, text }) => [keys, text])).toEqual([
    [["Arable land", "Pastures"], "Arable land\nPastures"],
    [["Water bodies"], "Water bodies"],
  ]);
  // A joined label stays at the place of its first class, the largest
  expect(labels[0].place).toEqual([100, 100, 0]);
});

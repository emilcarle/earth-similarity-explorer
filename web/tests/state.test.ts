import { beforeEach, expect, test } from "vitest";
import type { SearchResult } from "../src/data/api";
import type { ReleaseMetadata } from "../src/data/release";
import {
  SELECTION_MAX_CELLS,
  SELECTION_MAX_CLASSES,
  SLIDER_STEPS,
} from "../src/settings";
import { selectClass, selectSimilar, toggleCell } from "../src/state/selection";
import { type Release, store } from "../src/state/store";

// The selection's actions on the page's store, which hold the selection within the
// API's caps.

// HELPERS

/** Return a release of a 200 × 100 raster of 10 m pixels, room for 20,000 clicked cells. */
function createRelease(): Release {
  return {
    metadata: { pixel_size_m: 10, width: 200, height: 100 } as ReleaseMetadata,
  } as Release;
}

/** Return a search whose threshold at each slider position is the position itself and whose lit share falls from 1 to 0. */
function createSearch(): SearchResult {
  const positions = Array.from({ length: SLIDER_STEPS + 1 }, (_, p) => p);
  return {
    scores: { stage1: new Uint16Array(1), stage2: new Uint16Array(1) },
    slider: {
      thresholds: Float32Array.from(positions),
      shares: Float32Array.from(positions, (p) => 1 - p / SLIDER_STEPS),
      marks: [],
    },
    query: [1],
    level: 0,
  };
}

beforeEach(() => {
  store.setState({
    release: createRelease(),
    cells: new Map(),
    similar: null,
    classParts: [],
    toast: null,
  });
});

// TESTS

test("clicked cells stop at SELECTION_MAX_CELLS, with a note why", () => {
  store.setState({
    cells: new Map([
      [0, new Set(Array.from({ length: SELECTION_MAX_CELLS }, (_, i) => i))],
    ]),
  });

  expect(toggleCell(0, SELECTION_MAX_CELLS + 1)).toBe(false);
  expect(store.getState().cells.get(0)?.size).toBe(SELECTION_MAX_CELLS);
  expect(store.getState().toast).not.toBeNull();
});

test("the selection holds at most SELECTION_MAX_CLASSES classes, with a note why", async () => {
  const parts = Array.from({ length: SELECTION_MAX_CLASSES }, (_, i) => ({
    key: `class${i}`,
    scores: { stage1: new Uint16Array(1), stage2: new Uint16Array(1) },
    threshold: 0,
  }));
  store.setState({ classParts: parts });

  await selectClass("another");

  expect(store.getState().classParts).toBe(parts);
  expect(store.getState().toast).not.toBeNull();
});

test("a second Select similar replaces the earlier similar part with what the slider lights now", () => {
  store.setState({ search: createSearch(), sliderPosition: 100 });
  selectSimilar();
  store.setState({ sliderPosition: 600 });

  selectSimilar();

  const { similar } = store.getState();
  expect(similar?.threshold).toBe(600);
  expect(similar?.share).toBeCloseTo(1 - 600 / SLIDER_STEPS, 6);
});

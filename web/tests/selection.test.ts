import { expect, test } from "vitest";
import { getViewRing, type Ring } from "../src/data/geometry";
import type { ReleaseMetadata } from "../src/data/release";
import {
  addCell,
  type Cells,
  countCellPixels,
  findClickedCell,
  findPolygonAt,
  findPolygonProblem,
  listCells,
  markSelectedPoints,
  toSelectionPolygons,
} from "../src/data/selection";
import {
  SELECTION_MAX_POLYGONS,
  SELECTION_MAX_VERTICES,
} from "../src/settings";

// HELPERS

/**
 * Return the metadata of a 4 × 4 raster of 10 m pixels with three pyramid levels, so
 * scene coordinates run from −20 to 20 m in both directions. Cells are numbered row by
 * row from the top-left one, here at level 0. The codes need 1 stage-2 bit, and the
 * scores and inverse lengths are those the highlight test uses.
 *
 *    0  1  2  3
 *    4  5  6  7
 *    8  9 10 11
 *   12 13 14 15
 */
function createMetadata(): ReleaseMetadata {
  return {
    west: 600_000,
    north: 5_300_000,
    pixel_size_m: 10,
    width: 4,
    height: 4,
    tiles: [[], [], []],
    stage2_bits: 1,
    stage1_score_bound: 1,
    stage2_score_bound: 1,
  } as unknown as ReleaseMetadata;
}

// TESTS

test("drawn polygons reach the API closed and in UTM metres", () => {
  // A 2,000 × 1,000 m raster of 10 m pixels whose top-left corner lies at 600,000,
  // 5,300,000, so its centre (the scene's 0, 0) lies at 601,000, 5,299,500
  const metadata = {
    west: 600_000,
    north: 5_300_000,
    pixel_size_m: 10,
    width: 200,
    height: 100,
  } as ReleaseMetadata;
  const ring: Ring = [
    [0, 0],
    [100, 0],
    [100, 50],
  ];

  expect(toSelectionPolygons([ring], metadata)).toEqual({
    type: "MultiPolygon",
    coordinates: [
      [
        [
          [601_000, 5_299_500],
          [601_100, 5_299_500],
          [601_100, 5_299_550],
          [601_000, 5_299_500],
        ],
      ],
    ],
  });
});

test("clicked cells are listed as level, column and row on their level's grid", () => {
  // Cell 6 at level 0 lies in column 2 of row 1. Level 1 has 2 × 2 cells, so its cell
  // 3 lies in column 1 of row 1.
  const cells: Cells = new Map([
    [0, new Set([6])],
    [1, new Set([3])],
  ]);

  expect(listCells(cells, createMetadata())).toEqual([
    [0, 2, 1],
    [1, 1, 1],
  ]);
});

test("a selected coarser cell replaces the finer cells inside it", () => {
  const metadata = createMetadata();

  // A finer cell, then the coarser cell around it (cells 0, 1, 4 and 5), which takes
  // its place, so selecting a finer cell inside it again changes nothing
  const finer = addCell(new Map(), metadata, 0, 0) ?? new Map();
  const coarser = addCell(finer, metadata, 1, 0) ?? new Map();
  const again = addCell(coarser, metadata, 0, 1);

  expect(again).toBeNull();
  expect(coarser.get(0)?.size).toBe(0);
  expect(countCellPixels(coarser)).toBe(4);
});

test.each([
  // The coarser cell 0 covers the top-left quarter, from −20 to 0 m east and 0 to 20 m north
  { point: [-5, 5], expected: { level: 1, index: 0 } },
  // The finer cell 15 is the bottom-right pixel
  { point: [15, -15], expected: { level: 0, index: 15 } },
  { point: [5, 5], expected: null },
] as {
  point: [number, number];
  expected: { level: number; index: number } | null;
}[])(
  "a click finds the selected cell under it at the level it was selected at, or nothing ($point)",
  ({ point, expected }) => {
    const cells: Cells = new Map([
      [0, new Set([15])],
      [1, new Set([0])],
    ]);

    expect(findClickedCell(cells, createMetadata(), point)).toEqual(expected);
  },
);

test.each([
  // Inside both squares the later one counts, inside the first only the first
  { point: [3, 3], expected: 1 },
  { point: [1, 1], expected: 0 },
  { point: [9, 9], expected: -1 },
] as { point: [number, number]; expected: number }[])(
  "a click finds the last drawn polygon that contains it, or none ($point)",
  ({ point, expected }) => {
    const square = (low: number, high: number): Ring => [
      [low, low],
      [high, low],
      [high, high],
      [low, high],
    ];

    expect(findPolygonAt([square(0, 4), square(2, 6)], point)).toBe(expected);
  },
);

test.each([
  // Fewer than 3 vertices enclose no ground
  {
    rings: [],
    draft: [
      [0, 0],
      [1, 0],
    ],
    problem: "Place at least 3 vertices",
  },
  // A triangle joins, as long as the polygon count and the closed vertices stay at the caps
  {
    rings: Array(SELECTION_MAX_POLYGONS - 1).fill([
      [0, 0],
      [1, 0],
      [0, 1],
    ]),
    draft: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: null,
  },
  {
    rings: [Array(SELECTION_MAX_VERTICES - 5).fill([0, 0])],
    draft: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: null,
  },
  // One polygon or one vertex beyond the caps
  {
    rings: Array(SELECTION_MAX_POLYGONS).fill([
      [0, 0],
      [1, 0],
      [0, 1],
    ]),
    draft: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: `At most ${SELECTION_MAX_POLYGONS} polygons. Remove one to draw another`,
  },
  {
    rings: [Array(SELECTION_MAX_VERTICES - 4).fill([0, 0])],
    draft: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: `At most ${SELECTION_MAX_VERTICES} vertices. Draw a simpler polygon`,
  },
] as { rings: Ring[]; draft: Ring; problem: string | null }[])(
  "a polygon joins the drawn polygons only with 3 vertices and within the API's caps ($problem)",
  ({ rings, draft, problem }) => {
    expect(findPolygonProblem(rings, draft)).toBe(problem);
  },
);

test.each([
  // A view over the raster's top-right corner gives the part of the raster in it
  {
    corners: [
      [50, 50],
      [300, 50],
      [300, 300],
      [50, 300],
    ],
    expected: [
      [50, 50],
      [100, 50],
      [100, 100],
      [50, 100],
    ],
  },
  // A view beside the raster gives nothing
  {
    corners: [
      [200, 0],
      [300, 0],
      [300, 100],
      [200, 100],
    ],
    expected: null,
  },
])(
  "the cloud of the view takes the part of the raster in view",
  ({ corners, expected }) => {
    // A raster from −100 to 100 m in both directions
    const ring = getViewRing(corners as Ring, [-100, -100, 100, 100]);

    expect(ring).toEqual(expected);
  },
);

test("a cloud point counts as selected when its pixel holds a selected cell, lies inside a polygon or is lit by a similar or class part", () => {
  // Four points of level 1 (20 m pixels), one in each quarter of the raster, numbered
  // from the top-left one. Point 0 holds the clicked level-0 cell 5, point 1 lies in a
  // polygon, point 2 has the codes that the highlight lights, and point 3 has none of
  // these.
  const positions = Float32Array.from([
    -10, 10, 0, 10, 10, 0, -10, -10, 0, 10, -10, 0,
  ]);
  const codes = Float32Array.from([0, 0, 0, 0, 1, 1, 0, 0]);
  const inverseLengths = Float32Array.from([1, 1, 1, 1]);
  // Levels 0 and 65535 stand for scores of −1 and +1, so codes 1 and 1 score 2
  const scores = {
    stage1: Uint16Array.from([0, 65535]),
    stage2: Uint16Array.from([32768, 65535]),
  };
  const polygon: Ring = [
    [5, 5],
    [15, 5],
    [15, 15],
    [5, 15],
  ];

  const selected = markSelectedPoints(
    positions,
    codes,
    inverseLengths,
    1,
    {
      polygons: [polygon],
      cells: new Map([[0, new Set([5])]]),
      highlights: [{ scores, threshold: 1.5 }],
    },
    createMetadata(),
  );

  expect([...selected]).toEqual([1, 1, 1, 0]);
});

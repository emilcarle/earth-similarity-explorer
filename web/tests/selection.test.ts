import { expect, test } from "vitest";
import type { ReleaseMetadata } from "../src/release";
import {
  addCell,
  addSimilarPixels,
  buildSelection,
  type Cells,
  countCellPixels,
  findClickedCell,
  findPolygonAt,
  findPolygonProblem,
  findSelectionParts,
  getRingArea,
  getViewRing,
  type Polygon,
  type Ring,
  traceCellPolygons,
} from "../src/selection";
import {
  SELECTION_MAX_POLYGONS,
  SELECTION_MAX_VERTICES,
  SIMILAR_RISE_SPREAD_S,
} from "../src/settings";

// HELPERS

/**
 * Return the metadata of a 4 × 4 raster of 10 m pixels with three pyramid levels, so
 * scene coordinates run from −20 to 20 m in both directions. Cells are numbered row by
 * row from the top-left one, here at level 0.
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
  const rings: Ring[] = [
    [
      [0, 0],
      [100, 0],
      [100, 50],
    ],
    [
      [-500, -200],
      [-400, -200],
      [-400, -100],
    ],
  ];

  const { selection } = buildSelection(rings, [], metadata);

  expect(selection).toEqual({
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
      [
        [
          [600_500, 5_299_300],
          [600_600, 5_299_300],
          [600_600, 5_299_400],
          [600_500, 5_299_300],
        ],
      ],
    ],
  });
});

test("groups of selected cells beyond the API's polygon cap are dropped, the smallest first", () => {
  const triangle: Ring = [
    [0, 0],
    [1, 0],
    [0, 1],
  ];
  // Room for one more polygon, and two groups of cells of 1 and 4 square metres
  const rings: Ring[] = Array(SELECTION_MAX_POLYGONS - 1).fill(triangle);
  const small: Polygon = [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  ];
  const large: Polygon = [
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
  ];

  const { selection, droppedParts } = buildSelection(
    rings,
    [small, large],
    createMetadata(),
  );

  expect(selection.coordinates).toHaveLength(SELECTION_MAX_POLYGONS);
  expect(selection.coordinates.at(-1)?.[0]).toHaveLength(large[0].length + 1);
  expect(droppedParts).toBe(1);
});

test("selected cells around an unselected one trace one polygon with a hole, with a vertex only where the outline turns", () => {
  // The 3 × 3 cells in the top-left corner without the middle one (cell 5)
  const levelCells = new Map(
    [0, 1, 2, 4, 6, 8, 9, 10].map((index) => [index, 1]),
  );

  const polygons = traceCellPolygons(createMetadata(), 0, levelCells);

  expect(polygons).toHaveLength(1);
  const [outer, hole] = polygons[0];
  expect(polygons[0]).toHaveLength(2);
  expect([outer.length, Math.abs(getRingArea(outer))]).toEqual([4, 900]);
  expect([hole.length, Math.abs(getRingArea(hole))]).toEqual([4, 100]);
});

test("a selected coarser cell replaces the finer cells inside it", () => {
  const metadata = createMetadata();
  const cells: Cells = new Map();

  // A finer cell, then the coarser cell around it (cells 0, 1, 4 and 5), which takes
  // its place, so selecting a finer cell inside it again changes nothing
  addCell(cells, metadata, 0, 0, 1);
  const coarserAdded = addCell(cells, metadata, 1, 0, 2);
  const finerAdded = addCell(cells, metadata, 0, 1, 3);

  expect([coarserAdded, finerAdded]).toEqual([true, false]);
  expect(cells.get(0)?.size).toBe(0);
  expect(countCellPixels(cells)).toBe(4);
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
      [0, new Map([[15, 1]])],
      [1, new Map([[0, 2]])],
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

test("cells that touch at a side or a corner count as one selection, and the selections are ordered by when they were made", () => {
  // Cells 0 and 5 meet at a corner, cell 15 lies apart, and a polygon came first
  const cells: Cells = new Map([
    [
      0,
      new Map([
        [0, 2],
        [5, 1],
        [15, 3],
      ]),
    ],
  ]);
  const polygons = [
    {
      ring: [
        [0, 0],
        [5, 0],
        [5, 5],
      ] as Ring,
      time: 0.5,
    },
  ];

  const parts = findSelectionParts(polygons, cells, createMetadata());

  expect(parts.map(({ time, area }) => [time, area])).toEqual([
    [0.5, 12.5],
    [1, 200],
    [3, 100],
  ]);
});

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
    problem: `At most ${SELECTION_MAX_POLYGONS} polygons. Clear them to draw new ones`,
  },
  {
    rings: [Array(SELECTION_MAX_VERTICES - 4).fill([0, 0])],
    draft: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: `At most ${SELECTION_MAX_VERTICES} vertices. Clear the polygons or draw a simpler one`,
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
  "the cloud of the view selects the part of the raster in view",
  ({ corners, expected }) => {
    // A raster from −100 to 100 m in both directions
    const ring = getViewRing(corners as Ring, [-100, -100, 100, 100]);

    expect(ring).toEqual(expected);
  },
);

test("a similar selection selects its highlighted pixels soon after its time, and selected pixels keep their time", () => {
  // Four pixels: selected and highlighted, only highlighted, only selected, neither
  const selectedAt = new Float32Array([2, 0, 3, 0]);
  const highlighted = new Uint8Array([1, 1, 0, 0]);

  addSimilarPixels(selectedAt, highlighted, 10);

  expect([selectedAt[0], selectedAt[2], selectedAt[3]]).toEqual([2, 3, 0]);
  expect(selectedAt[1]).toBeGreaterThanOrEqual(10);
  expect(selectedAt[1]).toBeLessThan(10 + SIMILAR_RISE_SPREAD_S);
});

import { expect, test } from "vitest";
import type { ReleaseMetadata } from "../src/release";
import {
  addLassoPoint,
  buildSelection,
  findLassoProblem,
  getViewRing,
  type Ring,
} from "../src/selection";
import {
  SELECTION_MAX_POLYGONS,
  SELECTION_MAX_VERTICES,
} from "../src/settings";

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

  const selection = buildSelection(rings, metadata);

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

test("the lasso keeps a pointer position only once it lies the minimum step from the last one kept", () => {
  const lasso: Ring = [[0, 0]];

  // 3 m and then 4.9 m from the start are too close at a step of 5 m, 5 m is far enough,
  // and the next position is measured from there
  for (const point of [
    [3, 0],
    [3, 3.9],
    [3, 4],
    [5, 4],
    [8, 4],
  ] as [number, number][]) {
    addLassoPoint(lasso, point, 5);
  }

  expect(lasso).toEqual([
    [0, 0],
    [3, 4],
    [8, 4],
  ]);
});

test.each([
  // A click or a stroke of two positions encloses no ground
  { rings: [], lasso: [[0, 0]], problem: "Drag to draw a polygon" },
  // A triangle joins, as long as the polygon count and the closed vertices stay at the caps
  {
    rings: [],
    lasso: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: null,
  },
  {
    rings: Array(SELECTION_MAX_POLYGONS - 1).fill([
      [0, 0],
      [1, 0],
      [0, 1],
    ]),
    lasso: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: null,
  },
  {
    rings: [Array(SELECTION_MAX_VERTICES - 5).fill([0, 0])],
    lasso: [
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
    lasso: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: `At most ${SELECTION_MAX_POLYGONS} polygons. Clear them to draw new ones`,
  },
  {
    rings: [Array(SELECTION_MAX_VERTICES - 4).fill([0, 0])],
    lasso: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    problem: `At most ${SELECTION_MAX_VERTICES} vertices. Clear the polygons or draw a simpler one`,
  },
] as { rings: Ring[]; lasso: Ring; problem: string | null }[])(
  "a lasso joins the drawn polygons only with 3 vertices and within the API's caps ($problem)",
  ({ rings, lasso, problem }) => {
    expect(findLassoProblem(rings, lasso)).toBe(problem);
  },
);

test.each([
  // A view over the raster's top-right corner gives the part of the raster in it
  {
    view: [50, 50, 300, 300],
    expected: [
      [50, 50],
      [100, 50],
      [100, 100],
      [50, 100],
    ],
  },
  // A view beside the raster gives nothing
  { view: [200, 0, 300, 100], expected: null },
])(
  "the cloud of the view selects the part of the raster in view",
  ({ view, expected }) => {
    // A raster from −100 to 100 m in both directions
    const ring = getViewRing(
      view as [number, number, number, number],
      [-100, -100, 100, 100],
    );

    expect(ring).toEqual(expected);
  },
);

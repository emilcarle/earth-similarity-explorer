import type { Scores } from "./api";
import type { ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import { SELECTION_MAX_POLYGONS, SELECTION_MAX_VERTICES } from "./settings";

// A selection is made of polygons drawn vertex by vertex and of cells selected by clicks.
// A cell is one pixel of a pyramid level. A click on the map selects a full-resolution
// pixel, and a click on a cloud point the pixel of the cloud's level. Every polygon and
// cell keeps the time it was selected (seconds since the page loaded), which orders the
// selections for their labels.

/** The pixels a search highlights at a threshold, which Select similar makes the selection. */
export type SimilarSelection = {
  scores: Scores;
  threshold: number;
  // The search's query, which the API needs to find the same pixels
  query: number[];
  // Share of the area's pixels that the threshold highlights (0 to 1)
  share: number;
};

/** An outline in scene coordinates, [x, y] per vertex, not closed. */
export type Ring = [number, number][];

/** A polygon as its outer ring followed by its holes. */
export type Polygon = Ring[];

/** A GeoJSON MultiPolygon in the area's UTM metres, the polygons the API reads. */
export type SelectionPolygons = {
  type: "MultiPolygon";
  coordinates: [number, number][][][];
};

/** A selection as the API reads it. Clicked cells are [level, column, row], similar parts the query and threshold of an earlier search, and classes their keys. The API counts a pixel in several parts once. */
export type Selection = {
  cells: [number, number, number][];
  polygons: SelectionPolygons | null;
  similar: { query: number[]; threshold: number }[];
  classes: string[];
};

/** A polygon drawn with the polygon tool and the time it was closed. */
export type DrawnPolygon = {
  ring: Ring;
  time: number;
};

/** The clicked cells by pyramid level, each cell's index (row × columns + column at its level) mapped to the time it was clicked. No cell lies inside another. */
export type Cells = Map<number, Map<number, number>>;

/** One selection as the labels count them (a drawn polygon or a group of touching cells), with the point its label points at, when it was first selected and its ground in square metres. */
export type SelectionPart = {
  top: [number, number];
  time: number;
  area: number;
};

/** The polygons the API reads, and how many groups of cells didn't fit within the API's caps. */
export type BuiltSelection = {
  polygons: SelectionPolygons;
  droppedParts: number;
};

// CELLS

/** Return the number of columns and rows of a level's cells over the code raster. */
function getGridSize(
  metadata: ReleaseMetadata,
  level: number,
): [number, number] {
  return [
    Math.ceil(metadata.width / 2 ** level),
    Math.ceil(metadata.height / 2 ** level),
  ];
}

/** Return every clicked cell as its level, column and row, the form the API reads. */
export function listCells(
  cells: Cells,
  metadata: ReleaseMetadata,
): [number, number, number][] {
  return [...cells].flatMap(([level, levelCells]) => {
    // A cell's index is its row times the level's columns plus its column
    const [cols] = getGridSize(metadata, level);
    return [...levelCells.keys()].map((index): [number, number, number] => [
      level,
      index % cols,
      Math.floor(index / cols),
    ]);
  });
}

/** Return the number of clicked cells at all levels. */
export function countCells(cells: Cells): number {
  return [...cells.values()].reduce(
    (sum, levelCells) => sum + levelCells.size,
    0,
  );
}

/** Return the index of the cell of a level under a point, or null outside the code raster. */
export function findCell(
  metadata: ReleaseMetadata,
  level: number,
  point: [number, number],
): number | null {
  // Columns count east from the raster's west edge, rows south from its north edge
  const size = metadata.pixel_size_m * 2 ** level;
  const col = Math.floor(
    (point[0] + (metadata.width * metadata.pixel_size_m) / 2) / size,
  );
  const row = Math.floor(
    ((metadata.height * metadata.pixel_size_m) / 2 - point[1]) / size,
  );
  const [cols, rows] = getGridSize(metadata, level);
  if (col < 0 || row < 0 || col >= cols || row >= rows) {
    return null;
  }
  return row * cols + col;
}

/** Return where a cell lies in scene coordinates. */
export function getCellBounds(
  metadata: ReleaseMetadata,
  level: number,
  index: number,
): Bounds {
  const size = metadata.pixel_size_m * 2 ** level;
  const [cols] = getGridSize(metadata, level);
  const left =
    -(metadata.width * metadata.pixel_size_m) / 2 + (index % cols) * size;
  const top =
    (metadata.height * metadata.pixel_size_m) / 2 -
    Math.floor(index / cols) * size;
  return [left, top - size, left + size, top];
}

/** Return the index of the cell at a coarser level that contains a cell. */
function getAncestor(
  metadata: ReleaseMetadata,
  level: number,
  index: number,
  ancestorLevel: number,
): number {
  // A cell at level L + k contains the cells whose column and row, divided by 2^k and
  // rounded down, are its own
  const [cols] = getGridSize(metadata, level);
  const [ancestorCols] = getGridSize(metadata, ancestorLevel);
  const shift = 2 ** (ancestorLevel - level);
  return (
    Math.floor(Math.floor(index / cols) / shift) * ancestorCols +
    Math.floor((index % cols) / shift)
  );
}

/** Remove the selected cells of finer levels that lie inside a cell. */
function removeDescendants(
  cells: Cells,
  metadata: ReleaseMetadata,
  level: number,
  index: number,
): void {
  for (const [finerLevel, finerCells] of cells) {
    if (finerLevel >= level) {
      continue;
    }
    for (const finerIndex of finerCells.keys()) {
      if (getAncestor(metadata, finerLevel, finerIndex, level) === index) {
        finerCells.delete(finerIndex);
      }
    }
  }
}

/** Select a cell at a time, unless it or a coarser cell around it is selected already, and return whether it was added. A selected coarser cell replaces the finer cells inside it. */
export function addCell(
  cells: Cells,
  metadata: ReleaseMetadata,
  level: number,
  index: number,
  time: number,
): boolean {
  // Skip a cell that is selected already, at its own level or as part of a coarser cell
  for (const [selectedLevel, selectedCells] of cells) {
    if (
      selectedLevel >= level &&
      selectedCells.has(getAncestor(metadata, level, index, selectedLevel))
    ) {
      return false;
    }
  }
  removeDescendants(cells, metadata, level, index);
  if (!cells.has(level)) {
    cells.set(level, new Map());
  }
  cells.get(level)?.set(index, time);
  return true;
}

/** Return the selected cell under a point, at whichever level it was clicked, or null if no selected cell lies there. */
export function findClickedCell(
  cells: Cells,
  metadata: ReleaseMetadata,
  point: [number, number],
): { level: number; index: number } | null {
  for (const [level, levelCells] of cells) {
    const index = findCell(metadata, level, point);
    if (index !== null && levelCells.has(index)) {
      return { level, index };
    }
  }
  return null;
}

/** Return the index of the last drawn polygon that contains a point, or -1 if none does. */
export function findPolygonAt(rings: Ring[], point: [number, number]): number {
  const [x, y] = point;
  return rings.findLastIndex((ring) => {
    // A ray from the point to the east crosses the ring's edges an odd number of times
    // when the point lies inside (even-odd rule)
    let inside = false;
    ring.forEach(([x1, y1], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length];
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) {
        inside = !inside;
      }
    });
    return inside;
  });
}

/** Return the number of full-resolution pixels the selected cells cover. */
export function countCellPixels(cells: Cells): number {
  // A level-L cell covers 2^L × 2^L full-resolution pixels
  return [...cells].reduce(
    (sum, [level, levelCells]) => sum + levelCells.size * 4 ** level,
    0,
  );
}

// SELECTION PARTS

/** Return the area of a ring in square metres, positive when its vertices run counter-clockwise. */
export function getRingArea(ring: Ring): number {
  // The shoelace formula
  let twiceArea = 0;
  ring.forEach(([x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    twiceArea += x * nextY - nextX * y;
  });
  return twiceArea / 2;
}

/** Return the drawn polygons and the groups of touching cells as the labels count them, the first selected first. */
export function findSelectionParts(
  polygons: DrawnPolygon[],
  cells: Cells,
  metadata: ReleaseMetadata,
): SelectionPart[] {
  // A polygon's label points at its top vertex, the one with the largest y
  const parts: SelectionPart[] = polygons.map(({ ring, time }) => ({
    top: ring.reduce((top, vertex) => (vertex[1] > top[1] ? vertex : top)),
    time,
    area: Math.abs(getRingArea(ring)),
  }));
  for (const [level, levelCells] of cells) {
    const [cols] = getGridSize(metadata, level);
    const cellArea = (metadata.pixel_size_m * 2 ** level) ** 2;
    const visited = new Set<number>();
    for (const start of levelCells.keys()) {
      if (visited.has(start)) {
        continue;
      }
      // Walk from the cell to every selected cell that shares a side or a corner with the
      // group (breadth first), keeping the earliest time and the topmost cell
      visited.add(start);
      const queue = [start];
      let time = Number.POSITIVE_INFINITY;
      let topCell = start;
      for (let i = 0; i < queue.length; i++) {
        const index = queue[i];
        time = Math.min(time, levelCells.get(index) ?? time);
        if (index < topCell) {
          topCell = index;
        }
        const col = index % cols;
        // Cells in the columns to the left and right exist only inside the grid
        const neighbours = [
          index - cols,
          index + cols,
          ...(col > 0 ? [index - cols - 1, index - 1, index + cols - 1] : []),
          ...(col < cols - 1
            ? [index - cols + 1, index + 1, index + cols + 1]
            : []),
        ];
        for (const neighbour of neighbours) {
          if (levelCells.has(neighbour) && !visited.has(neighbour)) {
            visited.add(neighbour);
            queue.push(neighbour);
          }
        }
      }
      // The label points at the middle of the top edge of the group's topmost cell
      const [left, , right, top] = getCellBounds(metadata, level, topCell);
      parts.push({
        top: [(left + right) / 2, top],
        time,
        area: queue.length * cellArea,
      });
    }
  }
  return parts.sort((a, b) => a.time - b.time);
}

// OUTLINES

/** Return the outlines of a level's selected cells as polygons with holes, in scene coordinates. */
export function traceCellPolygons(
  metadata: ReleaseMetadata,
  level: number,
  levelCells: Map<number, number>,
): Polygon[] {
  const [cols] = getGridSize(metadata, level);
  // Cell corners are numbered like cells, on a grid one column wider
  const cornerCols = cols + 1;
  const toCorner = (col: number, row: number) => row * cornerCols + col;
  const isSelected = (col: number, row: number) =>
    col >= 0 && col < cols && row >= 0 && levelCells.has(row * cols + col);
  // Every side between a selected and an unselected cell, as a step from one corner to
  // the next with the selected cell on its right (looking along rows that count downwards)
  const steps = new Map<number, number[]>();
  const addStep = (from: number, to: number) => {
    const next = steps.get(from);
    if (next) {
      next.push(to);
    } else {
      steps.set(from, [to]);
    }
  };
  for (const index of levelCells.keys()) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    if (!isSelected(col, row - 1)) {
      addStep(toCorner(col, row), toCorner(col + 1, row));
    }
    if (!isSelected(col + 1, row)) {
      addStep(toCorner(col + 1, row), toCorner(col + 1, row + 1));
    }
    if (!isSelected(col, row + 1)) {
      addStep(toCorner(col + 1, row + 1), toCorner(col, row + 1));
    }
    if (!isSelected(col - 1, row)) {
      addStep(toCorner(col, row + 1), toCorner(col, row));
    }
  }
  // Follow the steps from corner to corner until each ring closes, keeping only the
  // corners where the outline turns
  const rings: [number, number][][] = [];
  for (const start of steps.keys()) {
    while ((steps.get(start)?.length ?? 0) > 0) {
      const corners: number[] = [];
      let corner = start;
      do {
        corners.push(corner);
        corner = steps.get(corner)?.pop() ?? start;
      } while (corner !== start);
      const gridRing = corners
        .map((c): [number, number] => [
          c % cornerCols,
          Math.floor(c / cornerCols),
        ])
        .filter(([col, row], i, all) => {
          const [previousCol, previousRow] = all.at(i - 1) ?? [col, row];
          const [nextCol, nextRow] = all[(i + 1) % all.length];
          // A corner between two steps in the same direction is no turn
          return (
            Math.sign(col - previousCol) !== Math.sign(nextCol - col) ||
            Math.sign(row - previousRow) !== Math.sign(nextRow - row)
          );
        });
      rings.push(gridRing);
    }
  }
  // The selected cells lie on the right of every step, so in grid coordinates (columns,
  // rows) outer rings get a positive shoelace area and holes a negative one
  const outers = rings.filter((ring) => getRingArea(ring) > 0);
  const holes = rings.filter((ring) => getRingArea(ring) < 0);
  const polygons: [number, number][][][] = outers.map((ring) => [ring]);
  for (const hole of holes) {
    // A hole belongs to the smallest outer ring around the middle of its first side,
    // which lies on no other ring
    const [x0, y0] = hole[0];
    const [x1, y1] = hole[1];
    const middle: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2];
    let owner: number | null = null;
    outers.forEach((outer, i) => {
      if (
        isInsideRing(middle, outer) &&
        (owner === null ||
          Math.abs(getRingArea(outer)) < Math.abs(getRingArea(outers[owner])))
      ) {
        owner = i;
      }
    });
    if (owner !== null) {
      polygons[owner].push(hole);
    }
  }
  // Turn grid corners into scene coordinates
  const size = metadata.pixel_size_m * 2 ** level;
  const left = -(metadata.width * metadata.pixel_size_m) / 2;
  const top = (metadata.height * metadata.pixel_size_m) / 2;
  return polygons.map((polygon) =>
    polygon.map((ring) =>
      ring.map(([col, row]): [number, number] => [
        left + col * size,
        top - row * size,
      ]),
    ),
  );
}

/** Return whether a point lies inside a ring. */
function isInsideRing([x, y]: [number, number], ring: Ring): boolean {
  // Count the ring's sides that a ray from the point to the east crosses
  let inside = false;
  ring.forEach(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % ring.length];
    if (y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) {
      inside = !inside;
    }
  });
  return inside;
}

/** Return the drawn polygons and the outlines of the selected cells as the selection the API reads, in the area's UTM metres. Groups of cells beyond the API's caps are dropped, the smallest first. */
export function buildSelection(
  rings: Ring[],
  cellPolygons: Polygon[],
  metadata: ReleaseMetadata,
): BuiltSelection {
  // Scene coordinates are UTM metres minus the code raster's centre
  const centreX = metadata.west + (metadata.width * metadata.pixel_size_m) / 2;
  const centreY =
    metadata.north - (metadata.height * metadata.pixel_size_m) / 2;
  // Each ring is sent closed, with its first vertex repeated at the end
  const toUtm = (ring: Ring) =>
    [...ring, ring[0]].map(([x, y]): [number, number] => [
      x + centreX,
      y + centreY,
    ]);
  const coordinates = rings.map((ring) => [toUtm(ring)]);
  let vertexCount = coordinates.reduce((sum, [ring]) => sum + ring.length, 0);
  // Add the groups of cells from the largest, while they fit within the caps
  const bySize = [...cellPolygons].sort(
    (a, b) => Math.abs(getRingArea(b[0])) - Math.abs(getRingArea(a[0])),
  );
  let droppedParts = 0;
  for (const polygon of bySize) {
    const polygonVertices = polygon.reduce(
      (sum, ring) => sum + ring.length + 1,
      0,
    );
    if (
      coordinates.length >= SELECTION_MAX_POLYGONS ||
      vertexCount + polygonVertices > SELECTION_MAX_VERTICES
    ) {
      droppedParts++;
      continue;
    }
    coordinates.push(polygon.map(toUtm));
    vertexCount += polygonVertices;
  }
  return {
    polygons: { type: "MultiPolygon", coordinates },
    droppedParts,
  };
}

/** Return why a polygon placed vertex by vertex can't join the drawn polygons, or null if it can. */
export function findPolygonProblem(rings: Ring[], draft: Ring): string | null {
  if (draft.length < 3) {
    return "Place at least 3 vertices";
  }
  if (rings.length >= SELECTION_MAX_POLYGONS) {
    return `At most ${SELECTION_MAX_POLYGONS} polygons. Clear them to draw new ones`;
  }
  // Each ring is sent closed, with its first vertex repeated at the end
  const vertexCount = [...rings, draft].reduce(
    (sum, ring) => sum + ring.length + 1,
    0,
  );
  if (vertexCount > SELECTION_MAX_VERTICES) {
    return `At most ${SELECTION_MAX_VERTICES} vertices. Clear the polygons or draw a simpler one`;
  }
  return null;
}

// VIEW

/** Return the part of the code raster inside the ground a view sees (its four screen corners on the map plane), or null if none of it is. */
export function getViewRing(corners: Ring, raster: Bounds): Ring | null {
  const [left, bottom, right, top] = raster;
  // Clip the view's outline at each of the raster's four edges in turn
  // (Sutherland–Hodgman), keeping the part on the raster's side
  const edges: ((point: [number, number]) => number)[] = [
    ([x]) => x - left,
    ([x]) => right - x,
    ([, y]) => y - bottom,
    ([, y]) => top - y,
  ];
  let ring = corners;
  for (const distance of edges) {
    const clipped: Ring = [];
    ring.forEach((point, i) => {
      const next = ring[(i + 1) % ring.length];
      const [d0, d1] = [distance(point), distance(next)];
      if (d0 >= 0) {
        clipped.push(point);
      }
      // A side that crosses the edge adds the point where it crosses
      if (d0 >= 0 !== d1 >= 0) {
        const share = d0 / (d0 - d1);
        clipped.push([
          point[0] + (next[0] - point[0]) * share,
          point[1] + (next[1] - point[1]) * share,
        ]);
      }
    });
    ring = clipped;
  }
  return ring.length >= 3 && Math.abs(getRingArea(ring)) > 0 ? ring : null;
}

/** Return the rectangle around a set of rings, in scene coordinates. */
export function getRingBounds(rings: Ring[]): Bounds {
  const xs = rings.flatMap((ring) => ring.map(([x]) => x));
  const ys = rings.flatMap((ring) => ring.map(([, y]) => y));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Return the rectangle around the drawn polygons and the selected cells. */
export function getSelectionBounds(
  rings: Ring[],
  cells: Cells,
  metadata: ReleaseMetadata,
): Bounds | null {
  const cellCorners: Ring = [...cells].flatMap(([level, levelCells]) =>
    [...levelCells.keys()].flatMap((index): Ring => {
      const [left, bottom, right, top] = getCellBounds(metadata, level, index);
      return [
        [left, bottom],
        [right, top],
      ];
    }),
  );
  const all = [...rings, cellCorners].filter((ring) => ring.length > 0);
  return all.length > 0 ? getRingBounds(all) : null;
}

// MASKS

/** Select the pixels of a tile whose centres lie inside a rectangle, in a mask from drawSelectionMask. A rectangle smaller than one pixel still selects the pixel under its centre, so it stays visible on coarse tiles. */
export function fillRectangle(
  selected: Uint8Array,
  width: number,
  height: number,
  bounds: Bounds,
  rectangle: Bounds,
): void {
  const [left, , right, top] = bounds;
  const pixelSize = (right - left) / width;
  // The first and the last column and row (exclusive) whose centres lie inside
  let col0 = Math.ceil((rectangle[0] - left) / pixelSize - 0.5);
  let col1 = Math.ceil((rectangle[2] - left) / pixelSize - 0.5);
  let row0 = Math.ceil((top - rectangle[3]) / pixelSize - 0.5);
  let row1 = Math.ceil((top - rectangle[1]) / pixelSize - 0.5);
  if (col1 <= col0) {
    col0 = Math.floor(((rectangle[0] + rectangle[2]) / 2 - left) / pixelSize);
    col1 = col0 + 1;
  }
  if (row1 <= row0) {
    row0 = Math.floor((top - (rectangle[1] + rectangle[3]) / 2) / pixelSize);
    row1 = row0 + 1;
  }
  for (let row = Math.max(row0, 0); row < Math.min(row1, height); row++) {
    selected.fill(
      1,
      row * width + Math.max(col0, 0),
      row * width + Math.min(col1, width),
    );
  }
}

/** Return 1 for each pixel of a tile that is selected (0 for the others), row by row from the top-left pixel. A pixel is selected when its centre lies inside a drawn polygon or a selected cell. */
export function drawSelectionMask(
  polygons: DrawnPolygon[],
  cells: Cells,
  metadata: ReleaseMetadata,
  bounds: Bounds,
  width: number,
  height: number,
): Uint8Array {
  const selected = new Uint8Array(width * height);
  const [left, bottom, right, top] = bounds;
  const pixelSize = (right - left) / width;
  if (polygons.length > 0) {
    // Fill each polygon on a canvas of the tile's pixels, with scene coordinates turned
    // into pixel columns (east from the left edge) and rows (south from the top edge)
    const context = new OffscreenCanvas(width, height).getContext("2d", {
      willReadFrequently: true,
    });
    if (!context) {
      throw new Error("The browser has no 2D canvas");
    }
    context.setTransform(
      1 / pixelSize,
      0,
      0,
      -1 / pixelSize,
      -left / pixelSize,
      top / pixelSize,
    );
    for (const { ring } of polygons) {
      context.clearRect(left, bottom, right - left, top - bottom);
      context.beginPath();
      for (const [x, y] of ring) {
        context.lineTo(x, y);
      }
      context.fill();
      // The canvas smooths the polygon's edges, so a pixel counts as inside when at
      // least half of it is covered, about where its centre lies
      const coverage = context.getImageData(0, 0, width, height).data;
      for (let pixel = 0; pixel < width * height; pixel++) {
        if (coverage[4 * pixel + 3] >= 128) {
          selected[pixel] = 1;
        }
      }
    }
  }
  for (const [level, levelCells] of cells) {
    for (const index of levelCells.keys()) {
      const cell = getCellBounds(metadata, level, index);
      // Skip cells beside the tile
      if (
        cell[0] < right &&
        cell[2] > left &&
        cell[1] < top &&
        cell[3] > bottom
      ) {
        fillRectangle(selected, width, height, bounds, cell);
      }
    }
  }
  return selected;
}

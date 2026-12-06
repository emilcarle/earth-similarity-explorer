import type { ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import {
  BRUSH_CELL_PX,
  SELECTION_MAX_POLYGONS,
  SELECTION_MAX_VERTICES,
} from "./settings";

// A selection is made of polygons drawn vertex by vertex and of cells painted with the
// brush. A cell is one pixel of a pyramid level, so its size follows the zoom it was
// painted at. Every polygon and cell keeps the time it was selected (seconds since the
// page loaded), which orders the selections for their labels and lets each selected
// pixel rise from the map on its own.

/** An outline in scene coordinates, [x, y] per vertex, not closed. */
export type Ring = [number, number][];

/** A polygon as its outer ring followed by its holes. */
export type Polygon = Ring[];

/** A GeoJSON MultiPolygon in the area's UTM metres, the selection the API reads. */
export type Selection = {
  type: "MultiPolygon";
  coordinates: [number, number][][][];
};

/** A polygon drawn with the polygon tool and the time it was closed. */
export type DrawnPolygon = {
  ring: Ring;
  time: number;
};

/** The painted cells by pyramid level, each cell's index (row × columns + column at its level) mapped to the time it was painted. No cell lies inside another. */
export type Cells = Map<number, Map<number, number>>;

/** One selection as the labels count them (a drawn polygon or a group of touching cells), with the point its label points at, when it was first selected and its ground in square metres. */
export type SelectionPart = {
  top: [number, number];
  time: number;
  area: number;
};

/** The selection the API reads, and how many groups of cells didn't fit within the API's caps. */
export type BuiltSelection = {
  selection: Selection;
  droppedParts: number;
};

// CELLS

/** Return the pyramid level whose pixels appear about BRUSH_CELL_PX screen pixels wide at this zoom, the coarseness of the brush. */
export function getCellLevel(metadata: ReleaseMetadata, zoom: number): number {
  // At zoom 0 one screen pixel is one metre, and each zoom step halves it. A level-L
  // pixel is 2^L full-resolution pixels wide.
  const level = Math.round(
    Math.log2((BRUSH_CELL_PX * 2 ** -zoom) / metadata.pixel_size_m),
  );
  return Math.min(Math.max(level, 0), metadata.tiles.length - 1);
}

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

/** Return the cells of a level that a straight stroke from one point to another passes, so a fast drag leaves no gaps. */
export function findCellsOnLine(
  metadata: ReleaseMetadata,
  level: number,
  from: [number, number],
  to: [number, number],
): number[] {
  // Sample the stroke every quarter cell, which can't step over a cell
  const size = metadata.pixel_size_m * 2 ** level;
  const steps = Math.ceil(
    Math.hypot(to[0] - from[0], to[1] - from[1]) / (size / 4),
  );
  const indices = new Set<number>();
  for (let step = 0; step <= steps; step++) {
    const share = steps === 0 ? 1 : step / steps;
    const index = findCell(metadata, level, [
      from[0] + (to[0] - from[0]) * share,
      from[1] + (to[1] - from[1]) * share,
    ]);
    if (index !== null) {
      indices.add(index);
    }
  }
  return [...indices];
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

/** Return the four cells one level finer that make up a cell, those inside the code raster. */
function getChildren(
  metadata: ReleaseMetadata,
  level: number,
  index: number,
): number[] {
  const [cols] = getGridSize(metadata, level);
  const [childCols, childRows] = getGridSize(metadata, level - 1);
  const col = index % cols;
  const row = Math.floor(index / cols);
  return [
    [2 * col, 2 * row],
    [2 * col + 1, 2 * row],
    [2 * col, 2 * row + 1],
    [2 * col + 1, 2 * row + 1],
  ]
    .filter(
      ([childCol, childRow]) => childCol < childCols && childRow < childRows,
    )
    .map(([childCol, childRow]) => childRow * childCols + childCol);
}

/** Remove the painted cells of finer levels that lie inside a cell, and return how many went. */
function removeDescendants(
  cells: Cells,
  metadata: ReleaseMetadata,
  level: number,
  index: number,
): number {
  let removed = 0;
  for (const [finerLevel, finerCells] of cells) {
    if (finerLevel >= level) {
      continue;
    }
    for (const finerIndex of finerCells.keys()) {
      if (getAncestor(metadata, finerLevel, finerIndex, level) === index) {
        finerCells.delete(finerIndex);
        removed++;
      }
    }
  }
  return removed;
}

/** Paint a cell at a time, unless it or a coarser cell around it is painted already, and return whether it was added. A painted coarser cell replaces the finer cells inside it. */
export function addCell(
  cells: Cells,
  metadata: ReleaseMetadata,
  level: number,
  index: number,
  time: number,
): boolean {
  // Skip a cell that is painted already, at its own level or as part of a coarser cell
  for (const [paintedLevel, paintedCells] of cells) {
    if (
      paintedLevel >= level &&
      paintedCells.has(getAncestor(metadata, level, index, paintedLevel))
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

/** Erase a cell from the painting and return whether anything was erased. A painted coarser cell around it is split, so only the erased cell goes. */
export function removeCell(
  cells: Cells,
  metadata: ReleaseMetadata,
  level: number,
  index: number,
): boolean {
  let split = false;
  // Split each painted coarser cell around the erased cell into its four finer cells,
  // from the coarsest down, until the erased cell is painted on its own
  for (
    let ancestorLevel = metadata.tiles.length - 1;
    ancestorLevel > level;
    ancestorLevel--
  ) {
    const ancestor = getAncestor(metadata, level, index, ancestorLevel);
    const time = cells.get(ancestorLevel)?.get(ancestor);
    if (time === undefined) {
      continue;
    }
    cells.get(ancestorLevel)?.delete(ancestor);
    split = true;
    if (!cells.has(ancestorLevel - 1)) {
      cells.set(ancestorLevel - 1, new Map());
    }
    for (const child of getChildren(metadata, ancestorLevel, ancestor)) {
      cells.get(ancestorLevel - 1)?.set(child, time);
    }
  }
  const deleted = cells.get(level)?.delete(index) ?? false;
  const removed = removeDescendants(cells, metadata, level, index);
  return split || deleted || removed > 0;
}

/** Return the number of full-resolution pixels the painted cells cover. */
export function countPaintedPixels(cells: Cells): number {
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
      // Walk from the cell to every painted cell that shares a side or a corner with the
      // group (breadth first), keeping the earliest time and the topmost cell. A brush
      // stroke drawn at a slant makes cells that meet only at their corners.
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

/** Return the outlines of a level's painted cells as polygons with holes, in scene coordinates. */
export function traceCellPolygons(
  metadata: ReleaseMetadata,
  level: number,
  levelCells: Map<number, number>,
): Polygon[] {
  const [cols] = getGridSize(metadata, level);
  // Cell corners are numbered like cells, on a grid one column wider
  const cornerCols = cols + 1;
  const toCorner = (col: number, row: number) => row * cornerCols + col;
  const isPainted = (col: number, row: number) =>
    col >= 0 && col < cols && row >= 0 && levelCells.has(row * cols + col);
  // Every side between a painted and an unpainted cell, as a step from one corner to the
  // next with the painted cell on its right (looking along rows that count downwards)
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
    if (!isPainted(col, row - 1)) {
      addStep(toCorner(col, row), toCorner(col + 1, row));
    }
    if (!isPainted(col + 1, row)) {
      addStep(toCorner(col + 1, row), toCorner(col + 1, row + 1));
    }
    if (!isPainted(col, row + 1)) {
      addStep(toCorner(col + 1, row + 1), toCorner(col, row + 1));
    }
    if (!isPainted(col - 1, row)) {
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
  // The painted cells lie on the right of every step, so in grid coordinates (columns,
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

/** Return the drawn polygons and the outlines of the painted cells as the selection the API reads, in the area's UTM metres. Groups of cells beyond the API's caps are dropped, the smallest first. */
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
    selection: { type: "MultiPolygon", coordinates },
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

/** Return the rectangle around the drawn polygons and the painted cells. */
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

/** Fill the pixels of a tile whose centres lie inside a rectangle with a value. A rectangle smaller than one pixel still fills the pixel under its centre, so it stays visible on coarse tiles. */
export function fillRectangle(
  values: Float32Array,
  width: number,
  height: number,
  bounds: Bounds,
  rectangle: Bounds,
  value: number,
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
    values.fill(
      value,
      row * width + Math.max(col0, 0),
      row * width + Math.min(col1, width),
    );
  }
}

/** Return for each pixel of a tile the time it was selected (0 for a pixel outside the selection), row by row from the top-left pixel. A pixel is selected when its centre lies inside a drawn polygon or a painted cell. */
export function drawSelectionMask(
  polygons: DrawnPolygon[],
  cells: Cells,
  metadata: ReleaseMetadata,
  bounds: Bounds,
  width: number,
  height: number,
): Float32Array {
  const values = new Float32Array(width * height);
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
    for (const { ring, time } of polygons) {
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
        if (coverage[4 * pixel + 3] >= 128 && values[pixel] === 0) {
          values[pixel] = time;
        }
      }
    }
  }
  for (const [level, levelCells] of cells) {
    for (const [index, time] of levelCells) {
      const cell = getCellBounds(metadata, level, index);
      // Skip cells beside the tile
      if (
        cell[0] < right &&
        cell[2] > left &&
        cell[1] < top &&
        cell[3] > bottom
      ) {
        fillRectangle(values, width, height, bounds, cell, time);
      }
    }
  }
  return values;
}

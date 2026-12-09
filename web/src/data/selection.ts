import { SELECTION_MAX_POLYGONS, SELECTION_MAX_VERTICES } from "../settings";
import {
  type Bounds,
  getRingBounds,
  isInsideRing,
  overlaps,
  type Point,
  type Ring,
} from "./geometry";
import type { ReleaseMetadata } from "./release";
import {
  decodeInverseLength,
  getSimilarity,
  isAreaPixel,
  readPackedId,
  type Scores,
  splitPackedId,
} from "./scores";

// A selection is made of polygons drawn vertex by vertex, of cells selected by clicks, of
// a similar part (what a search lit when Select similar was pressed) and of class parts
// (what a class's own search lights at the class's threshold). A pixel in several parts
// counts once. A cell is one pixel of a pyramid level. A click on the map selects a
// full-resolution pixel, and a click on a cloud point the pixel of the cloud's level.

/** The pixels a search lights at a threshold, which makes a similar part or a class part of a selection. */
export type Highlight = {
  scores: Scores;
  threshold: number;
};

/** The clicked cells by pyramid level, each cell's index (row × columns + column at its level) in a set. No cell lies inside another. */
export type Cells = Map<number, Set<number>>;

/** The pixels of a selection, as the masks on the map and the marks in the cloud find them. */
export type SelectionShape = {
  polygons: Ring[];
  cells: Cells;
  highlights: Highlight[];
};

/** A GeoJSON MultiPolygon in the area's UTM metres, the polygons the API reads. */
export type SelectionPolygons = {
  type: "MultiPolygon";
  coordinates: Point[][][];
};

/** A selection as the API reads it. Clicked cells are [level, column, row], similar parts the query and threshold of an earlier search, and classes their keys. */
export type Selection = {
  cells: [number, number, number][];
  polygons: SelectionPolygons | null;
  similar: { query: number[]; threshold: number }[];
  classes: string[];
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
    return [...levelCells].map((index): [number, number, number] => [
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

/** Return the number of full-resolution pixels the clicked cells cover. */
export function countCellPixels(cells: Cells): number {
  // A level-L cell covers 2^L × 2^L full-resolution pixels
  return [...cells].reduce(
    (sum, [level, levelCells]) => sum + levelCells.size * 4 ** level,
    0,
  );
}

/** Return the index of the cell of a level under a point, or null outside the code raster. */
export function findCell(
  metadata: ReleaseMetadata,
  level: number,
  point: Point,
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

/** Return the clicked cells with one more, unless it or a coarser cell around it is selected already. A selected coarser cell replaces the finer cells inside it. Null when nothing changes. */
export function addCell(
  cells: Cells,
  metadata: ReleaseMetadata,
  level: number,
  index: number,
): Cells | null {
  // Skip a cell that is selected already, at its own level or as part of a coarser cell
  for (const [selectedLevel, selectedCells] of cells) {
    if (
      selectedLevel >= level &&
      selectedCells.has(getAncestor(metadata, level, index, selectedLevel))
    ) {
      return null;
    }
  }
  // Copy the cells without the finer cells inside the new one
  const next: Cells = new Map();
  for (const [finerLevel, finerCells] of cells) {
    next.set(
      finerLevel,
      new Set(
        finerLevel >= level
          ? finerCells
          : [...finerCells].filter(
              (finer) =>
                getAncestor(metadata, finerLevel, finer, level) !== index,
            ),
      ),
    );
  }
  next.set(level, new Set([...(next.get(level) ?? []), index]));
  return next;
}

/** Return the clicked cells without one. */
export function removeCell(cells: Cells, level: number, index: number): Cells {
  const next: Cells = new Map(
    [...cells].map(([cellLevel, levelCells]) => [
      cellLevel,
      new Set(levelCells),
    ]),
  );
  next.get(level)?.delete(index);
  return next;
}

/** Return the selected cell under a point, at whichever level it was clicked, or null if no selected cell lies there. */
export function findClickedCell(
  cells: Cells,
  metadata: ReleaseMetadata,
  point: Point,
): { level: number; index: number } | null {
  for (const [level, levelCells] of cells) {
    const index = findCell(metadata, level, point);
    if (index !== null && levelCells.has(index)) {
      return { level, index };
    }
  }
  return null;
}

/** Return the rectangle around the clicked cells, or null without any. */
export function getCellsBounds(
  cells: Cells,
  metadata: ReleaseMetadata,
): Bounds | null {
  const corners: Ring = [...cells].flatMap(([level, levelCells]) =>
    [...levelCells].flatMap((index): Ring => {
      const [left, bottom, right, top] = getCellBounds(metadata, level, index);
      return [
        [left, bottom],
        [right, top],
      ];
    }),
  );
  return corners.length > 0 ? getRingBounds([corners]) : null;
}

// POLYGONS

/** Return the index of the last drawn polygon that contains a point, or -1 if none does. */
export function findPolygonAt(rings: Ring[], point: Point): number {
  return rings.findLastIndex((ring) => isInsideRing(point, ring));
}

/** Return drawn polygons as the API reads them, closed and in the area's UTM metres. */
export function toSelectionPolygons(
  rings: Ring[],
  metadata: ReleaseMetadata,
): SelectionPolygons {
  // Scene coordinates are UTM metres minus the code raster's centre
  const centreX = metadata.west + (metadata.width * metadata.pixel_size_m) / 2;
  const centreY =
    metadata.north - (metadata.height * metadata.pixel_size_m) / 2;
  // Each ring is sent closed, with its first vertex repeated at the end
  return {
    type: "MultiPolygon",
    coordinates: rings.map((ring) => [
      [...ring, ring[0]].map(([x, y]): Point => [x + centreX, y + centreY]),
    ]),
  };
}

/** Return why a polygon placed vertex by vertex can't join the drawn polygons, or null if it can. */
export function findPolygonProblem(rings: Ring[], draft: Ring): string | null {
  if (draft.length < 3) {
    return "Place at least 3 vertices";
  }
  if (rings.length >= SELECTION_MAX_POLYGONS) {
    return `At most ${SELECTION_MAX_POLYGONS} polygons. Remove one to draw another`;
  }
  // Each ring is sent closed, with its first vertex repeated at the end
  const vertexCount = [...rings, draft].reduce(
    (sum, ring) => sum + ring.length + 1,
    0,
  );
  if (vertexCount > SELECTION_MAX_VERTICES) {
    return `At most ${SELECTION_MAX_VERTICES} vertices. Draw a simpler polygon`;
  }
  return null;
}

// MASKS AND MARKS

/** Select the pixels of a tile whose centres lie inside a rectangle, in a mask from drawShapeMask. A rectangle smaller than one pixel still selects the pixel under its centre, so it stays visible on coarse tiles. */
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

/** Return 1 for each pixel of a code tile in a selection (0 for the others), row by row from the top-left pixel. Only pixels of the area are selected. */
export function drawShapeMask(
  rgba: Uint8Array,
  shape: SelectionShape,
  bounds: Bounds,
  metadata: ReleaseMetadata,
): Uint8Array {
  const size = metadata.tile_size_px;
  const selected = new Uint8Array(size * size);
  const [left, bottom, right, top] = bounds;
  const pixelSize = (right - left) / size;
  if (shape.polygons.length > 0) {
    // Fill each polygon on a canvas of the tile's pixels, with scene coordinates turned
    // into pixel columns (east from the left edge) and rows (south from the top edge)
    const context = new OffscreenCanvas(size, size).getContext("2d", {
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
    for (const ring of shape.polygons) {
      if (!overlaps(getRingBounds([ring]), bounds)) {
        continue;
      }
      context.clearRect(left, bottom, right - left, top - bottom);
      context.beginPath();
      for (const [x, y] of ring) {
        context.lineTo(x, y);
      }
      context.fill();
      // The canvas smooths the polygon's edges, so a pixel counts as inside when at
      // least half of it is covered, about where its centre lies
      const coverage = context.getImageData(0, 0, size, size).data;
      for (let pixel = 0; pixel < size * size; pixel++) {
        if (coverage[4 * pixel + 3] >= 128) {
          selected[pixel] = 1;
        }
      }
    }
  }
  for (const [level, levelCells] of shape.cells) {
    for (const index of levelCells) {
      const cell = getCellBounds(metadata, level, index);
      if (overlaps(cell, bounds)) {
        fillRectangle(selected, size, size, bounds, cell);
      }
    }
  }
  // Light the pixels of the similar and class parts and keep only pixels of the area
  for (let pixel = 0; pixel < size * size; pixel++) {
    const packedId = readPackedId(rgba, pixel);
    if (!isAreaPixel(packedId)) {
      selected[pixel] = 0;
      continue;
    }
    if (selected[pixel] === 1 || shape.highlights.length === 0) {
      continue;
    }
    const [stage1Code, stage2Code] = splitPackedId(packedId, metadata);
    const inverseLength = decodeInverseLength(rgba[4 * pixel + 3], metadata);
    if (
      shape.highlights.some(
        ({ scores, threshold }) =>
          getSimilarity(
            stage1Code,
            stage2Code,
            inverseLength,
            scores,
            metadata,
          ) >= threshold,
      )
    ) {
      selected[pixel] = 1;
    }
  }
  return selected;
}

/** Return 1 for each of the cloud's points that lies in a selection (0 for the others), in point order. The points are pixels of a pyramid level, and a point counts as selected when its pixel holds a selected cell. */
export function markSelectedPoints(
  positions: Float32Array,
  codes: Float32Array,
  inverseLengths: Float32Array,
  level: number,
  shape: SelectionShape,
  metadata: ReleaseMetadata,
): Float32Array {
  const count = inverseLengths.length;
  const selected = new Float32Array(count);
  const polygonBounds = shape.polygons.map((ring) => getRingBounds([ring]));
  // The points' pixels that hold a cell of their level or a finer one, and the cells of
  // coarser levels, which hold points
  const heldCells = new Set<number>();
  const coarserCells: [number, Set<number>][] = [];
  for (const [cellLevel, levelCells] of shape.cells) {
    if (cellLevel > level) {
      coarserCells.push([cellLevel, levelCells]);
      continue;
    }
    for (const index of levelCells) {
      heldCells.add(getAncestor(metadata, cellLevel, index, level));
    }
  }
  for (let point = 0; point < count; point++) {
    const place: Point = [positions[3 * point], positions[3 * point + 1]];
    // A polygon is tested only when the point lies within its rectangle
    const inPolygon = shape.polygons.some(
      (ring, i) =>
        overlaps(polygonBounds[i], [place[0], place[1], place[0], place[1]]) &&
        isInsideRing(place, ring),
    );
    const index = inPolygon ? null : findCell(metadata, level, place);
    const inCell =
      !inPolygon &&
      ((index !== null && heldCells.has(index)) ||
        coarserCells.some(([cellLevel, levelCells]) => {
          const coarser = findCell(metadata, cellLevel, place);
          return coarser !== null && levelCells.has(coarser);
        }));
    const inHighlight =
      !inPolygon &&
      !inCell &&
      shape.highlights.some(
        ({ scores, threshold }) =>
          getSimilarity(
            codes[2 * point],
            codes[2 * point + 1],
            inverseLengths[point],
            scores,
            metadata,
          ) >= threshold,
      );
    selected[point] = inPolygon || inCell || inHighlight ? 1 : 0;
  }
  return selected;
}

import type { ReleaseMetadata } from "./release";
import type { Bounds } from "./scene";
import { MAX_SELECTION_POLYGONS, MAX_SELECTION_VERTICES } from "./settings";

/** A drawn polygon's outline in scene coordinates, [x, y] per vertex, not closed. */
export type Ring = [number, number][];

/** A GeoJSON MultiPolygon in the area's UTM metres, the selection the API reads. */
export type Selection = {
  type: "MultiPolygon";
  coordinates: [number, number][][][];
};

/** Add a pointer position to a lasso, unless it lies closer than minStep to the last position kept. */
export function addLassoPoint(
  ring: Ring,
  point: [number, number],
  minStep: number,
): void {
  const last = ring.at(-1);
  if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < minStep) {
    return;
  }
  ring.push(point);
}

/** Return why a finished lasso can't join the drawn polygons, or null if it can. */
export function findLassoProblem(rings: Ring[], lasso: Ring): string | null {
  // A click or a short stroke encloses no ground
  if (lasso.length < 3) {
    return "Drag to draw a polygon";
  }
  if (rings.length >= MAX_SELECTION_POLYGONS) {
    return `At most ${MAX_SELECTION_POLYGONS} polygons. Clear them to draw new ones`;
  }
  // Each ring is sent closed, with its first vertex repeated at the end
  const vertexCount = [...rings, lasso].reduce(
    (sum, ring) => sum + ring.length + 1,
    0,
  );
  if (vertexCount > MAX_SELECTION_VERTICES) {
    return `At most ${MAX_SELECTION_VERTICES} vertices. Clear the polygons or draw a simpler one`;
  }
  return null;
}

/** Return the drawn polygons as the selection the API reads, in the area's UTM metres. */
export function buildSelection(
  rings: Ring[],
  metadata: ReleaseMetadata,
): Selection {
  // Scene coordinates are UTM metres minus the code raster's centre
  const centreX = metadata.west + (metadata.width * metadata.pixel_size_m) / 2;
  const centreY =
    metadata.north - (metadata.height * metadata.pixel_size_m) / 2;
  return {
    type: "MultiPolygon",
    // One polygon per ring, without holes, closed by repeating its first vertex
    coordinates: rings.map((ring) => [
      [...ring, ring[0]].map(([x, y]) => [x + centreX, y + centreY]),
    ]),
  };
}

/** Return the part of the code raster in view as a ring, or null if none of it is. */
export function getViewRing(view: Bounds, raster: Bounds): Ring | null {
  // The overlap of the two rectangles
  const left = Math.max(view[0], raster[0]);
  const bottom = Math.max(view[1], raster[1]);
  const right = Math.min(view[2], raster[2]);
  const top = Math.min(view[3], raster[3]);
  if (left >= right || bottom >= top) {
    return null;
  }
  return [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
  ];
}

/** Return the rectangle around the drawn polygons, in scene coordinates. */
export function getRingBounds(rings: Ring[]): Bounds {
  const xs = rings.flatMap((ring) => ring.map(([x]) => x));
  const ys = rings.flatMap((ring) => ring.map(([, y]) => y));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

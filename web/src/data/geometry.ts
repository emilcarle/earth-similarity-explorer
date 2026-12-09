// Plain geometry in scene coordinates, which are the area's UTM metres with the code
// raster's centre at 0, 0. Small numbers stay precise in the GPU's 32-bit arithmetic,
// where UTM values would lose metres.

/** A point as [x, y]. */
export type Point = [number, number];

/** [left, bottom, right, top] in scene coordinates. */
export type Bounds = [number, number, number, number];

/** An outline in scene coordinates, [x, y] per vertex, not closed. */
export type Ring = Point[];

/** Return whether two rectangles overlap. */
export function overlaps(a: Bounds, b: Bounds): boolean {
  // Two rectangles overlap unless one lies wholly beside, above or below the other
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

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

/** Return the rectangle around a set of rings. */
export function getRingBounds(rings: Ring[]): Bounds {
  const xs = rings.flatMap((ring) => ring.map(([x]) => x));
  const ys = rings.flatMap((ring) => ring.map(([, y]) => y));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Return whether a point lies inside a ring. */
export function isInsideRing([x, y]: Point, ring: Ring): boolean {
  // A ray from the point to the east crosses the ring's sides an odd number of times when
  // the point lies inside (even-odd rule)
  let inside = false;
  ring.forEach(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % ring.length];
    if (y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) {
      inside = !inside;
    }
  });
  return inside;
}

/** Return the vertex of a ring that lies furthest north, where its label sits. */
export function getTopVertex(ring: Ring): Point {
  return ring.reduce((top, vertex) => (vertex[1] > top[1] ? vertex : top));
}

/** Return the part of the code raster inside the ground a view sees (its four screen corners on the map plane), or null if none of it is. */
export function getViewRing(corners: Ring, raster: Bounds): Ring | null {
  const [left, bottom, right, top] = raster;
  // Clip the view's outline at each of the raster's four edges in turn
  // (Sutherland–Hodgman), keeping the part on the raster's side
  const edges: ((point: Point) => number)[] = [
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

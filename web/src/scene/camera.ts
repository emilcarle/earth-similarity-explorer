import type { OrbitViewState, Viewport } from "@deck.gl/core";
import type { Bounds, Point, Ring } from "../data/geometry";
import type { ReleaseMetadata } from "../data/release";

// One 3D camera serves the map and the cloud. It orbits around the Z axis and looks
// straight down on the map, where dragging pans instead of rotating. At zoom 0 one scene
// metre is one screen pixel, and each zoom step doubles the size.

/** Return the code raster's extent in scene coordinates. */
export function sceneBounds(metadata: ReleaseMetadata): Bounds {
  const halfWidth = (metadata.width * metadata.pixel_size_m) / 2;
  const halfHeight = (metadata.height * metadata.pixel_size_m) / 2;
  return [-halfWidth, -halfHeight, halfWidth, halfHeight];
}

/** Return the zoom that fits a rectangle into a share of the window. */
function getFitZoom(bounds: Bounds, share: number): number {
  const [left, bottom, right, top] = bounds;
  return Math.log2(
    share *
      Math.min(
        window.innerWidth / Math.max(right - left, 1),
        window.innerHeight / Math.max(top - bottom, 1),
      ),
  );
}

/** Return the camera's view of the whole area, tilted by rotationX (90 looks straight down), with the tilts the camera allows. */
export function areaViewState(
  bounds: Bounds,
  rotationX: number,
  minRotationX = -90,
): OrbitViewState {
  // Fit the area into 90 % of the window. The cloud is as wide as the area, so it fits too.
  return {
    target: [0, 0, 0],
    rotationX,
    rotationOrbit: 0,
    zoom: getFitZoom(bounds, 0.9),
    minRotationX,
    maxRotationX: 90,
  };
}

/** Return the map's first camera, straight above the whole area, which can't tilt. */
export function mapViewState(bounds: Bounds): OrbitViewState {
  return areaViewState(bounds, 90, 90);
}

/** Return a camera like another that looks at a rectangle on the map, fitted into a share of the window. */
export function fitMapViewState(
  camera: OrbitViewState,
  bounds: Bounds,
  share: number,
): OrbitViewState {
  const [left, bottom, right, top] = bounds;
  return {
    ...camera,
    target: [(left + right) / 2, (bottom + top) / 2, 0],
    zoom: getFitZoom(bounds, share),
  };
}

/** Return a camera like another that looks at a point in space from a distance at which a sphere of the radius (scene metres) fills a share of the window. */
export function fitCloudViewState(
  camera: OrbitViewState,
  centre: [number, number, number],
  radius: number,
  share: number,
): OrbitViewState {
  return {
    ...camera,
    target: centre,
    zoom: getFitZoom([-radius, -radius, radius, radius], share),
  };
}

/** Return the camera a share t (0 to 1) of the way from one camera to another, turning the shorter way round. */
export function interpolateCamera(
  from: OrbitViewState,
  to: OrbitViewState,
  t: number,
): OrbitViewState {
  const mix = (a: number, b: number) => a + (b - a) * t;
  const [fromX, fromY, fromZ] = from.target as number[];
  const [toX, toY, toZ] = to.target as number[];
  // The difference in orbit taken between −180 and 180 degrees
  const fromOrbit = from.rotationOrbit ?? 0;
  const turn =
    (((((to.rotationOrbit ?? 0) - fromOrbit) % 360) + 540) % 360) - 180;
  return {
    ...to,
    target: [mix(fromX, toX), mix(fromY, toY), mix(fromZ ?? 0, toZ ?? 0)],
    rotationX: mix(from.rotationX ?? 0, to.rotationX ?? 0),
    rotationOrbit: fromOrbit + turn * t,
    // Zoom is a power of two already, so mixing it linearly zooms at an even pace
    zoom: mix(from.zoom as number, to.zoom as number),
    // The limits stay wide while the camera glides between them
    minRotationX: -90,
  };
}

/** What a drag does: pan the map, orbit the cloud, or nothing while the camera glides on its own. */
export type DragMode = "pan" | "orbit" | "off";

/** Return deck.gl's controller settings for a drag mode. */
export function getController(mode: DragMode) {
  if (mode === "off") {
    return false;
  }
  // A double click would hold back every click until it is sure no second one follows.
  // The map neither tilts nor turns, by mouse, touch or keys.
  return mode === "orbit"
    ? { dragMode: "rotate" as const, doubleClickZoom: false }
    : {
        dragMode: "pan" as const,
        dragRotate: false,
        touchRotate: false,
        keyboard: false,
        doubleClickZoom: false,
      };
}

/** Return the point on the map plane (z 0) under a point on the screen, in scene coordinates. */
export function getMapPoint(viewport: Viewport, x: number, y: number): Point {
  // OrbitView's unproject finds the point at the depth of the camera's target, which lies
  // off the map plane when the camera is tilted. Two points at different screen depths
  // give the line of sight instead, which is followed down to the plane.
  const [nearX, nearY, nearZ] = viewport.unproject([x, y, -1]);
  const [farX, farY, farZ] = viewport.unproject([x, y, 1]);
  const t = nearZ / (nearZ - farZ);
  return [nearX + t * (farX - nearX), nearY + t * (farY - nearY)];
}

/** Return where the four corners of a viewport's screen meet the map plane, as a ring in scene coordinates. */
export function getViewCorners(viewport: Viewport): Ring {
  return [
    [0, 0],
    [viewport.width, 0],
    [viewport.width, viewport.height],
    [0, viewport.height],
  ].map(([x, y]) => getMapPoint(viewport, x, y));
}

/** Return the rectangle around the part of the map plane that a viewport sees, in scene coordinates. */
export function visibleBounds(viewport: Viewport): Bounds {
  const corners = getViewCorners(viewport);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

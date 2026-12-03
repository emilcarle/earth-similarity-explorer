import type { OrbitViewState } from "@deck.gl/core";
import { Deck, OrbitView } from "@deck.gl/core";
import type { ReleaseMetadata } from "./release";
import { MAP_ROTATION_X } from "./settings";

/** [left, bottom, right, top] in scene coordinates */
type Bounds = [number, number, number, number];

/** Return the code raster's extent in scene coordinates. */
export function sceneBounds(metadata: ReleaseMetadata): Bounds {
  // Scene coordinates are UTM metres with the area's centre at 0, 0. Small numbers
  // stay precise in the GPU's 32-bit arithmetic, where UTM values would lose metres.
  const halfWidth = (metadata.width * metadata.pixel_size_m) / 2;
  const halfHeight = (metadata.height * metadata.pixel_size_m) / 2;
  return [-halfWidth, -halfHeight, halfWidth, halfHeight];
}

/** Return the camera's view of the whole area, tilted by rotationX (90 looks straight down). */
export function areaViewState(
  bounds: Bounds,
  rotationX: number,
): OrbitViewState {
  // At zoom 0 one metre is one screen pixel, and each zoom step doubles the size.
  // Fit the area into 90 % of the window. The cloud is as wide as the area, so it fits too.
  const [left, bottom, right, top] = bounds;
  const zoom = Math.log2(
    0.9 *
      Math.min(
        window.innerWidth / (right - left),
        window.innerHeight / (top - bottom),
      ),
  );
  return { target: [0, 0, 0], rotationX, rotationOrbit: 0, zoom };
}

/** Create the 3D scene seen from straight above. Its layers are set later with setProps. */
export function createDeck(bounds: Bounds): Deck<OrbitView> {
  // One 3D camera that orbits around the Z axis, for both the map and the cloud.
  // On the map it looks straight down, and dragging pans instead of rotating.
  return new Deck({
    views: new OrbitView({ orbitAxis: "Z", fovy: 30 }),
    initialViewState: areaViewState(bounds, MAP_ROTATION_X),
    controller: { dragMode: "pan" },
  });
}

/** Return the part of the map plane that the camera sees from straight above, in scene coordinates. */
export function visibleBounds(deck: Deck<OrbitView>): Bounds {
  // Project the four screen corners back onto the map plane (z 0)
  const viewport = deck.getViewports()[0];
  const corners = [
    [0, 0],
    [viewport.width, 0],
    [0, viewport.height],
    [viewport.width, viewport.height],
  ].map((corner) => viewport.unproject(corner));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

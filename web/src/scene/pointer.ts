import type { Deck, Layer, OrbitView, Viewport } from "@deck.gl/core";
import type { Bounds, Point } from "../data/geometry";
import {
  decodeInverseLength,
  getSimilarity,
  splitPackedId,
} from "../data/scores";
import {
  findCell,
  findClickedCell,
  findPolygonAt,
  getCellBounds,
} from "../data/selection";
import {
  CLICK_MAX_MOVE_PX,
  POLYGON_CLOSE_PX,
  TOOLTIP_DELAY_MS,
} from "../settings";
import { addDraftVertex, clickMapPixel, closeDraft } from "../state/selection";
import { store } from "../state/store";
import { hideTooltip, showPixelTooltip } from "../state/tooltip";
import { type DragMode, getController, getMapPoint } from "./camera";
import type { CloudState } from "./cloud";
import type { SceneContext } from "./context";
import { draftLayers, hoverCellLayers } from "./layers/map";
import type { MapTiles } from "./map";

// The pointer on the map's canvas. The pixel tool selects the pixel under a click and the
// polygon tool places a polygon's vertices, while a press that moves pans the map. Clicks
// on the cloud's points go through deck.gl. Once the pointer rests on a pixel, the pixel's
// tooltip appears.

// The pointer's look for each tool, small SVGs with their hotspot in the middle: a ring for
// selecting pixels and cross hairs for placing vertices
const toCursor = (svg: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`;
const PIXEL_CURSOR = toCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="7" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3"/><circle cx="12" cy="12" r="7" fill="#fff" fill-opacity=".12" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="12" r="1.4" fill="#fff"/></svg>',
);
const POLYGON_CURSOR = toCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#000" stroke-opacity=".5" stroke-width="3"/><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#fff" stroke-width="1.5"/><rect x="10.5" y="10.5" width="3" height="3" fill="#fff"/></svg>',
);

/** Send a ring out from a point on the screen where the visitor clicked, a small one for a polygon's vertex. */
function showRipple(x: number, y: number, small = false): void {
  const ripple = document.createElement("span");
  ripple.className = small ? "ripple small" : "ripple";
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  document.body.append(ripple);
  // Removed once its animation ends, or after a second where animations are off
  ripple.addEventListener("animationend", () => ripple.remove());
  window.setTimeout(() => ripple.remove(), 1000);
}

/** Follow the pointer on the scene's canvas and act on its clicks. */
export function createPointer(
  context: SceneContext,
  deck: Deck<OrbitView>,
  map: MapTiles,
  cloud: CloudState,
) {
  const { metadata } = context.release;
  // A press in progress (a click unless it moves), and where the pointer is on the map
  // (scene coordinates) and on the screen
  let press: { screen: Point; point: Point } | null = null;
  let pointer: Point | null = null;
  let pointerScreen: Point | null = null;
  let tooltipTimer: number | undefined;
  // The drag mode and cursor last handed to deck.gl
  let lastControls = "";

  /** Return the point on the map plane under a point on the screen. */
  const toMap = (x: number, y: number, viewport: Viewport | null) =>
    viewport ? getMapPoint(viewport, x, y) : null;

  /** Return whether the pointer lies close enough to the first vertex of the polygon being drawn to close it. */
  const isNearFirstVertex = (): boolean => {
    const { draft } = store.getState();
    const viewport = map.getViewport();
    if (!draft || draft.length < 3 || !pointerScreen || !viewport) {
      return false;
    }
    const [x, y] = viewport.project([draft[0][0], draft[0][1], 0]);
    return (
      Math.hypot(x - pointerScreen[0], y - pointerScreen[1]) < POLYGON_CLOSE_PX
    );
  };

  /** Return the square a click with the pixel tool would act on: a selected cell it would remove, or the cell it would select. Inside a drawn polygon and outside the area there is none. */
  const findHoveredCell = (point: Point): Bounds | null => {
    const { cells, polygons } = store.getState();
    const clicked = findClickedCell(cells, metadata, point);
    if (clicked) {
      return getCellBounds(metadata, clicked.level, clicked.index);
    }
    if (
      findPolygonAt(
        polygons.map(({ ring }) => ring),
        point,
      ) >= 0 ||
      !map.isInArea(point)
    ) {
      return null;
    }
    const index = findCell(metadata, 0, point);
    return index === null ? null : getCellBounds(metadata, 0, index);
  };

  /** Show the tooltip of the pixel under a point on the screen, from the map's tiles or the cloud's points. */
  const showTooltipAt = (x: number, y: number) => {
    const { search } = store.getState();
    if (cloud.isShown()) {
      if (cloud.isMoving()) {
        return;
      }
      // A class label in front of the points has no tooltip of its own
      const picked = deck.pickObject({
        x,
        y,
        radius: 2,
        layerIds: ["cloud", "cloud-labels"],
      });
      const pixel =
        picked?.layer?.id === "cloud"
          ? cloud.describePoint(picked.index)
          : null;
      if (pixel) {
        showPixelTooltip(x, y, pixel);
      }
      return;
    }
    const point = toMap(x, y, map.getViewport());
    const tilePixel = point ? map.readPixel(point) : null;
    if (!tilePixel) {
      return;
    }
    const [stage1Code, stage2Code] = splitPackedId(
      tilePixel.packedId,
      metadata,
    );
    showPixelTooltip(x, y, {
      ...tilePixel,
      stage1Code,
      stage2Code,
      similarity: search
        ? getSimilarity(
            stage1Code,
            stage2Code,
            decodeInverseLength(tilePixel.inverseLengthByte, metadata),
            search.scores,
            metadata,
          )
        : null,
    });
  };

  /** Set what a drag does and the cursor, from the view and the tool. */
  const applyControls = () => {
    let mode: DragMode = "pan";
    let cursor = PIXEL_CURSOR;
    if (cloud.isMoving()) {
      mode = "off";
      cursor = "default";
    } else if (cloud.isShown()) {
      mode = "orbit";
      cursor = "crosshair";
    } else if (store.getState().tool === "polygon") {
      cursor = isNearFirstVertex() ? "pointer" : POLYGON_CURSOR;
    }
    // deck.gl sets up its controller again on every change, so only a real change is
    // handed on
    const controls = `${mode} ${cursor}`;
    if (controls !== lastControls) {
      lastControls = controls;
      deck.setProps({
        controller: getController(mode),
        getCursor: ({ isDragging }) => (isDragging ? "grabbing" : cursor),
      });
    }
  };

  /** Act on a click on the map at a point on the screen. */
  const click = (x: number, y: number, point: Point) => {
    const { tool, draft } = store.getState();
    if (tool === "pixel") {
      if (clickMapPixel(point, map.isInArea(point))) {
        showRipple(x, y);
      }
      return;
    }
    // A click on the first vertex closes the polygon, and so does a second click on the
    // last vertex (a double click)
    const last = draft?.at(-1);
    const lastScreen =
      last && map.getViewport()?.project([last[0], last[1], 0]);
    if (
      isNearFirstVertex() ||
      (draft &&
        draft.length >= 3 &&
        lastScreen &&
        Math.hypot(lastScreen[0] - x, lastScreen[1] - y) < POLYGON_CLOSE_PX)
    ) {
      showRipple(x, y);
      closeDraft();
      return;
    }
    showRipple(x, y, true);
    addDraftVertex(point);
  };

  window.addEventListener("pointerdown", (event) => {
    if ((event.target as Element).closest?.(".pixel-tooltip")) {
      return;
    }
    hideTooltip();
    window.clearTimeout(tooltipTimer);
    if (
      event.target !== deck.getCanvas() ||
      event.button !== 0 ||
      cloud.isShown()
    ) {
      return;
    }
    const point = toMap(event.clientX, event.clientY, map.getViewport());
    if (point) {
      press = { screen: [event.clientX, event.clientY], point };
    }
  });

  window.addEventListener("pointermove", (event) => {
    // The pointer may move onto the tooltip, to scroll its list or click it
    if ((event.target as Element).closest?.(".pixel-tooltip")) {
      window.clearTimeout(tooltipTimer);
      return;
    }
    const onCanvas = event.target === deck.getCanvas();
    pointer = onCanvas
      ? toMap(event.clientX, event.clientY, map.getViewport())
      : null;
    pointerScreen = onCanvas ? [event.clientX, event.clientY] : null;
    // The tooltip waits until the pointer rests on a pixel, and goes when it moves on
    hideTooltip();
    window.clearTimeout(tooltipTimer);
    if (onCanvas && event.buttons === 0) {
      const { clientX, clientY } = event;
      tooltipTimer = window.setTimeout(
        () => showTooltipAt(clientX, clientY),
        TOOLTIP_DELAY_MS,
      );
    }
    if (!cloud.isShown()) {
      if (store.getState().tool === "polygon") {
        applyControls();
      }
      context.animate();
    }
  });

  window.addEventListener("pointerup", (event) => {
    const ended = press;
    press = null;
    if (!ended || cloud.isShown()) {
      return;
    }
    // A press that moved panned the map
    const moved = Math.hypot(
      event.clientX - ended.screen[0],
      event.clientY - ended.screen[1],
    );
    if (moved < CLICK_MAX_MOVE_PX) {
      click(event.clientX, event.clientY, ended.point);
    }
  });

  window.addEventListener("wheel", () => {
    hideTooltip();
    window.clearTimeout(tooltipTimer);
  });

  window.addEventListener("keydown", (event) => {
    // Keys typed into a field belong to it
    const { draft } = store.getState();
    if (event.target instanceof HTMLInputElement || !draft) {
      return;
    }
    // Enter closes the polygon, Escape drops it and Backspace takes its last vertex back
    if (event.key === "Enter") {
      closeDraft();
    } else if (event.key === "Escape") {
      store.setState({ draft: null });
    } else if (event.key === "Backspace") {
      store.setState({ draft: draft.length > 1 ? draft.slice(0, -1) : null });
    }
  });

  return {
    applyControls,

    /** Return the tools' layers on the map at rest: the polygon being drawn and the pixel a click would act on. */
    getLayers(): Layer[] {
      if (cloud.isShown()) {
        return [];
      }
      const { draft, tool } = store.getState();
      const layers: Layer[] = [];
      if (draft) {
        layers.push(...draftLayers(draft, pointer, isNearFirstVertex()));
      }
      if (pointer && tool === "pixel") {
        const cell = findHoveredCell(pointer);
        if (cell) {
          layers.push(...hoverCellLayers(cell));
        }
      }
      return layers;
    },
  };
}

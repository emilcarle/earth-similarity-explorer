import type { Point, Ring } from "../data/geometry";
import type { ReleaseMetadata } from "../data/release";
import {
  addCell,
  countCellPixels,
  countCells,
  findCell,
  findClickedCell,
  findPolygonAt,
  findPolygonProblem,
  listCells,
  removeCell,
  type Selection,
  type SelectionShape,
  toSelectionPolygons,
} from "../data/selection";
import { getThreshold } from "../data/slider";
import { SELECTION_MAX_CELLS, SELECTION_MAX_CLASSES } from "../settings";
import { text } from "../theme/text";
import { loadClassScores } from "./classScores";
import {
  type AppState,
  describeError,
  type ItemRef,
  showToast,
  store,
} from "./store";

// The selection's actions and what the page derives from the selection. A change of the
// selection starts a new search (search.ts), and the scene draws it again.

/** The parts of the state that make up the selection. */
type SelectionState = Pick<
  AppState,
  "polygons" | "cells" | "similar" | "classParts"
>;

/** Return whether anything is selected. */
export function hasSelection(state: SelectionState): boolean {
  return (
    state.polygons.length > 0 ||
    countCells(state.cells) > 0 ||
    state.similar !== null ||
    state.classParts.length > 0
  );
}

/** Return the selection as the masks and the cloud's marks draw it. */
export function getSelectionShape(state: SelectionState): SelectionShape {
  return {
    polygons: state.polygons.map(({ ring }) => ring),
    cells: state.cells,
    highlights: [
      ...(state.similar ? [state.similar] : []),
      ...state.classParts,
    ].map(({ scores, threshold }) => ({ scores, threshold })),
  };
}

/** Return the selection as the API reads it. */
export function buildApiSelection(
  state: SelectionState,
  metadata: ReleaseMetadata,
): Selection {
  return {
    cells: listCells(state.cells, metadata),
    polygons:
      state.polygons.length > 0
        ? toSelectionPolygons(
            state.polygons.map(({ ring }) => ring),
            metadata,
          )
        : null,
    similar: state.similar
      ? [{ query: state.similar.query, threshold: state.similar.threshold }]
      : [],
    classes: state.classParts.map(({ key }) => key),
  };
}

/** Return the number of selected pixels the selection panel shows for clicks and the similar part, and whether it is estimated. The similar part's pixels are its share of the area's pixels. */
export function countSelectedPixels(
  state: Pick<AppState, "cells" | "similar" | "areaPixels">,
): { count: number; estimated: boolean } {
  const similarPixels = state.similar
    ? Math.round(state.similar.share * state.areaPixels)
    : 0;
  return {
    count: countCellPixels(state.cells) + similarPixels,
    estimated: state.similar !== null,
  };
}

/** Act on a click with the pixel tool on the map, and return whether the selection changed. A click on a selected cell removes it, and a click elsewhere in the area selects the full-resolution pixel under it. A click inside a drawn polygon, whose pixels are selected already, changes nothing. */
export function clickMapPixel(point: Point, inArea: boolean): boolean {
  const { release, cells, polygons } = store.getState();
  if (!release) {
    return false;
  }
  const { metadata } = release;
  const clicked = findClickedCell(cells, metadata, point);
  if (clicked) {
    store.setState({ cells: removeCell(cells, clicked.level, clicked.index) });
    return true;
  }
  if (
    findPolygonAt(
      polygons.map(({ ring }) => ring),
      point,
    ) >= 0
  ) {
    return false;
  }
  const index = inArea ? findCell(metadata, 0, point) : null;
  return index !== null && selectCell(0, index);
}

/** Select a cell of a level, or remove it when it is selected, and return whether the selection changed. A click on a cloud point selects its pixel at the cloud's level. */
export function toggleCell(level: number, index: number): boolean {
  const { cells } = store.getState();
  if (cells.get(level)?.has(index)) {
    store.setState({ cells: removeCell(cells, level, index) });
    return true;
  }
  return selectCell(level, index);
}

/** Add a cell to the selection within the API's cap, and return whether it was added. */
function selectCell(level: number, index: number): boolean {
  const { release, cells } = store.getState();
  if (!release) {
    return false;
  }
  if (countCells(cells) >= SELECTION_MAX_CELLS) {
    showToast(text.toasts.tooManyCells(SELECTION_MAX_CELLS));
    return false;
  }
  const next = addCell(cells, release.metadata, level, index);
  if (next) {
    store.setState({ cells: next });
  }
  return next !== null;
}

/** Close the polygon being drawn and add it to the selection, or explain why it can't be added. */
export function closeDraft(): void {
  const { draft, polygons } = store.getState();
  if (!draft) {
    return;
  }
  const problem = findPolygonProblem(
    polygons.map(({ ring }) => ring),
    draft,
  );
  if (problem) {
    showToast(problem);
    return;
  }
  // A new polygon's ID is one more than the largest so far
  const id = Math.max(0, ...polygons.map((polygon) => polygon.id)) + 1;
  store.setState({ draft: null, polygons: [...polygons, { id, ring: draft }] });
}

/** Add a vertex to the polygon being drawn. */
export function addDraftVertex(vertex: Point): void {
  const { draft } = store.getState();
  store.setState({ draft: [...(draft ?? []), vertex] as Ring });
}

/** Remove one item of the selection panel from the selection. */
export function removeItem(item: ItemRef): void {
  const state = store.getState();
  if (item.kind === "polygon") {
    store.setState({
      polygons: state.polygons.filter((polygon) => polygon.id !== item.id),
    });
  } else if (item.kind === "pixels") {
    store.setState({ cells: new Map(), similar: null });
  } else {
    store.setState({
      classParts: state.classParts.filter((part) => part.key !== item.key),
    });
  }
}

/** Remove the whole selection. */
export function clearSelection(): void {
  store.setState({
    polygons: [],
    cells: new Map(),
    similar: null,
    classParts: [],
    draft: null,
  });
}

/** Add the pixels the slider lights across the area to the selection as its similar part, in place of an earlier similar part. */
export function selectSimilar(): void {
  const { search, sliderPosition } = store.getState();
  if (!search) {
    return;
  }
  store.setState({
    similar: {
      scores: search.scores,
      threshold: getThreshold(sliderPosition, search.slider),
      query: search.query,
      share: search.slider.shares[sliderPosition],
    },
  });
}

/** Add a class's pixels to the selection, once its own search has arrived. */
export async function selectClass(key: string): Promise<void> {
  const { classParts } = store.getState();
  if (classParts.some((part) => part.key === key)) {
    return;
  }
  if (classParts.length >= SELECTION_MAX_CLASSES) {
    showToast(text.toasts.tooManyClasses(SELECTION_MAX_CLASSES));
    return;
  }
  try {
    const { scores, threshold } = await loadClassScores(key);
    const latest = store.getState().classParts;
    // The class may have been added by an earlier click while its scores were on their way
    if (
      !latest.some((part) => part.key === key) &&
      latest.length < SELECTION_MAX_CLASSES
    ) {
      store.setState({ classParts: [...latest, { key, scores, threshold }] });
    }
  } catch (error) {
    showToast(text.toasts.classFailed(describeError(error)));
  }
}

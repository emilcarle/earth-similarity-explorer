import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { CloudClass, PixelClass, SearchResult } from "../data/api";
import type { Ring } from "../data/geometry";
import type { ReleaseLabels, ReleaseMetadata } from "../data/release";
import type { Cells, Highlight } from "../data/selection";
import type { Overlay, View } from "../settings";
import type { Rgb } from "../theme/colors";

// The page's state in one store, which the React components render and the scene reads
// outside React. It holds plain data. The modules beside it change it (selection.ts,
// search.ts, classScores.ts, tooltip.ts), and the scene keeps what lives on the GPU.

/** The area's release with what the page derives from it once. */
export type Release = {
  metadata: ReleaseMetadata;
  labels: ReleaseLabels;
  // Each class's ID (its place in labels.json) and colour, by the class's key
  classIds: Map<string, number>;
  classColors: Rgb[];
  // The short name of each class's label set, by the class's key
  setNames: Map<string, string>;
};

/** A drawn polygon of the selection, with an ID that stays while it is selected. */
export type PolygonItem = { id: number; ring: Ring };

/** The pixels a search lit when Select similar was pressed, with the search's query and the share of the area they cover. */
export type SimilarPart = Highlight & { query: number[]; share: number };

/** A class's pixels in the selection, those its own search lights at its threshold. */
export type ClassPart = Highlight & { key: string };

/** An item of the selection panel, which a click zooms to. */
export type ItemRef =
  | { kind: "polygon"; id: number }
  | { kind: "pixels" }
  | { kind: "class"; key: string };

/** What the cloud shown holds, as the panels describe it. */
export type CloudSummary = {
  pointCount: number;
  explainedVariance: number[];
  // The slider positions (fractions) at the two ends of the cloud's first axis while it
  // follows the latest search, or null
  similarityRange: [number, number] | null;
  classes: CloudClass[];
};

/** What a pixel's tooltip shows, which depends on the overlay. */
export type TooltipContent =
  | { kind: "loading" }
  | { kind: "classes"; classes: PixelClass[] }
  | { kind: "class"; pixelClass: PixelClass | null }
  | { kind: "rank"; position: number; share: number }
  | { kind: "similarity"; position: number }
  | {
      kind: "codes";
      packedId: number;
      stage1Code: number;
      stage2Code: number;
    }
  | { kind: "message"; text: string };

/** A pixel's tooltip at a place on the screen. */
export type Tooltip = { x: number; y: number; content: TooltipContent };

/** A polygon's label on the screen, with the polygon's number in the selection. */
export type PolygonLabel = { id: number; number: number; x: number; y: number };

/** The state of the page. */
export type AppState = {
  // The release, and whether it is still loading or couldn't be reached
  release: Release | null;
  status: "loading" | "ready" | "unavailable";
  // The area's number of full-resolution pixels, counted from its coarsest tiles (0 until
  // they have loaded)
  areaPixels: number;
  // The view shown, and whether the scene is moving between views
  view: View;
  transitioning: boolean;
  overlay: Overlay;
  tool: "pixel" | "polygon";
  panel: "selection" | "classes";
  // The selection's parts and the polygon whose vertices are being placed
  polygons: PolygonItem[];
  cells: Cells;
  similar: SimilarPart | null;
  classParts: ClassPart[];
  draft: Ring | null;
  // The classes of the class panel that are switched on, by key, and whether their scores
  // are on their way
  activeClasses: string[];
  classesLoading: boolean;
  // The latest search, whether one is on its way, and the slider's position
  search: SearchResult | null;
  searching: boolean;
  sliderPosition: number;
  // The cloud shown, and whether one is on its way
  cloud: CloudSummary | null;
  cloudLoading: boolean;
  tooltip: Tooltip | null;
  polygonLabels: PolygonLabel[];
  toast: { id: number; text: string } | null;
  aboutOpen: boolean;
  classSearchOpen: boolean;
};

export const store = createStore<AppState>(() => ({
  release: null,
  status: "loading",
  areaPixels: 0,
  view: "map",
  transitioning: false,
  overlay: "trueColour",
  tool: "pixel",
  panel: "selection",
  polygons: [],
  cells: new Map(),
  similar: null,
  classParts: [],
  draft: null,
  activeClasses: [],
  classesLoading: false,
  search: null,
  searching: false,
  sliderPosition: 0,
  cloud: null,
  cloudLoading: false,
  tooltip: null,
  polygonLabels: [],
  toast: null,
  aboutOpen: false,
  classSearchOpen: false,
}));

/** Return a value from the store in a React component, which renders again when it changes. */
export function useAppStore<T>(selector: (state: AppState) => T): T {
  return useStore(store, selector);
}

/** Show an error message for a few seconds. */
export function showToast(text: string): void {
  store.setState({ toast: { id: Date.now(), text } });
}

/** Return an error's message, or the value as text. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

import type { Overlay } from "./settings";

export const TEXT = {
  pageTitle: "Earth Similarity Explorer",
  title: "Earth Similarity Explorer",
  subtitle: "Upper Bavaria · AlphaEarth 2024",
  selectionTab: "Selection",
  classesTab: "Classes",
  sidebarSwitch: "Selection or classes",
  polygons: "Polygons",
  classes: "Classes",
  clearGroup: "Clear",
  clearItem: "Remove",
  emptySelection:
    "Nothing selected yet. Draw a polygon on the map, or add classes from the Classes tab.",
  addClass: "Add to selection",
  classF1: "F1",
  viewToggle: "View",
  mapView: "Map View",
  cloudView: "Cloud View",
  overlayPanel: "Overlay",
  inspect: "Inspect",
  inspectTip: "Click a pixel to see its classes",
  polygon: "Polygon",
  polygonTip: "Click to place vertices, Enter closes",
  polygonCloudTip: "Polygons are drawn on the map",
  clear: "Clear",
  clearTip: "Clear the selection",
  about: "About",
  similarityScore: "similarity score",
  slider: "Similarity threshold",
  legend: "Legend",
  legendScale: "Similarity score",
  legendThreshold: "Above the similarity threshold",
  legendSelection: "Selection",
  hintStart:
    '<strong>Draw a polygon</strong> to find similar places, or <strong>inspect</strong> a pixel. <span class="keys">Drag to pan · scroll to zoom</span>',
  hintSearch:
    '<strong>Drag the slider</strong> to set the similarity threshold. <strong>Clear</strong> starts over. <span class="keys">Add classes from the Classes tab</span>',
  smallScreenHeading: "Made for desktop browsers",
  smallScreenBody:
    "This map needs a large screen and a mouse or trackpad to inspect places, draw polygons and turn the point cloud. On this device, parts of it may not fit or respond.",
  smallScreenContinue: "Continue anyway",
  unavailableHeading: "Not available right now",
  unavailableBody:
    "The explorer can't be reached. It may be paused after unusual traffic, so please try again later.",
  aboutHeading: "About this map",
  aboutBody: [
    "Every 10 m pixel of Upper Bavaria carries 64 numbers that describe its surface through the year, from Google's AlphaEarth satellite embeddings of 2024. Draw polygons, or add land cover and crop classes, and the map highlights similar places.",
    "A place is similar when it shares what sets your selection apart from Upper Bavaria as a whole. A difference counts more the less the area varies in it, so a trait that few places have weighs more than one that most places share.",
    "The slider sets the similarity threshold on a linear scale from 100 % (the area's most similar pixel) to 0 % (its least similar). Marks above it point out where the highlight best matches a land cover or crop class from the maps below, with its F1 score there (1 for a perfect match).",
    "The overlays colour the map and the cloud alike: true colour, desaturated imagery, a similarity heatmap, and in the cloud each pixel's most probable class. Inspect a pixel to see the classes it most likely belongs to.",
    "The Cloud places the pixels in view in three dimensions. With a selection, the first axis is each pixel's similarity, stretched to fill the cloud, and a plane marks the slider's threshold. The other axes are the directions in which the pixels differ most apart from their similarity (a principal component analysis), and without a selection all three are. Points close together in the cloud are often similar, but not always, since three directions keep only part of the 64 numbers.",
  ],
  aboutSources:
    'Imagery <a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024). Embeddings from the AlphaEarth Foundations Satellite Embedding dataset, produced by Google and Google DeepMind. Boundary © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors.',
  attribution:
    'Imagery: <a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024) · Embeddings: AlphaEarth Foundations Satellite Embedding dataset, produced by Google and Google DeepMind, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, compressed into a codebook · Boundary: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Land cover: © BKG (2026) · Crop types: © 2025 Tetteh et al., Thünen-Institut · both CC BY 4.0 and changed, see About',
  tooltipPixel: "Pixel",
  tooltipLoading: "Reading the classes…",
  tooltipNoClasses: "No active class",
  tooltipSimilarity: "Similarity",
  tooltipClose: "Close",
  cloudReading: "Reading the points…",
  outsideView: "Move the area into view to see its cloud",
  searchFailed: "Search failed.",
  cloudFailed: "No cloud.",
  inspectFailed: "Could not read the pixel.",
  classFailed: "Could not load the class.",
  loadFailed: "Could not load the area.",
  unreachable:
    "The explorer can't be reached. It may be paused after unusual traffic, so please try again later.",
  busy: "The explorer is busy. Please try again in a moment.",
  searchMismatch: "The search answer doesn't match the page's slider settings",
  cloudMismatch: "The cloud answer doesn't match the page's release",
  emptyView: "The view is empty",
  noCanvas: "The browser has no 2D canvas",
  similarityAxis: "Similarity (stretched)",
} as const;

export const OVERLAY_NAMES: Record<Overlay, string> = {
  trueColour: "True Colour",
  desaturated: "Desaturated",
  similarity: "Similarity",
  classes: "Classes",
};

export const OVERLAY_TIPS: Record<Overlay, string> = {
  trueColour: "True colour imagery",
  desaturated: "Desaturated imagery",
  similarity: "Similarity heatmap",
  classes: "Most probable class · in the cloud",
};

export function formatPercent(value: number, digits = 1): string {
  return `${value.toFixed(digits)} %`;
}

export function polygonName(index: number): string {
  return `Polygon ${index + 1}`;
}

export function classSelectionName(setName: string, className: string): string {
  return `${setName}, ${className}`;
}

export function classLabel(setName: string, className: string): string {
  return `${className} · ${setName}`;
}

export function groupCount(count: number, max: number): string {
  return `${count} / ${max}`;
}

export function polygonLimit(max: number): string {
  return `At most ${max} polygons. Remove one to draw a new one`;
}

export function vertexLimit(max: number): string {
  return `At most ${max} vertices. Remove a polygon or draw a simpler one`;
}

export function classLimit(max: number): string {
  return `At most ${max} classes. Remove one to add another`;
}

export const TOO_FEW_VERTICES = "Place at least 3 vertices";

export function cloudInfo(points: number, explained: number): string {
  return `${points.toLocaleString("en")} points · axes explain ${Math.round(explained * 100)} %`;
}

export function principalAxis(rank: number, share: number): string {
  return `PC${rank} · ${Math.round(share * 100)} %`;
}

export function markText(classes: string[], percent: string): string {
  return `${classes.join(", ")} at ${percent}`;
}

export function markClass(name: string, f1: number): string {
  return `${name} (F1 ${f1.toFixed(2)})`;
}

export function noRelease(area: string): string {
  return `No release of ${area} is pinned`;
}

export function answered(what: string, status: number): string {
  return `${what} answered ${status}`;
}

export function labelSources(
  names: string[],
  producer: string,
  attribution: string,
  changes: string,
): [string, string] {
  return [
    `${names.join(" and ")} classes from `,
    ` by ${producer}. ${attribution.replace(/\.$/, "")}. Changes: ${changes}.`,
  ];
}

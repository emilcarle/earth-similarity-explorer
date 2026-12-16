import type { Overlay } from "./settings";

export const TEXT = {
  pageTitle: "The Signature Atlas",
  title: "The Signature Atlas",
  subtitle: "Upper Bavaria, 2024",
  atlasTip: "Open the Signature Atlas",
  atlasHeading: "Signature Atlas",
  atlasIntro:
    "Signatures of land cover and crop types, derived from official maps. Activate a signature to show it in the overlays, inspect it, or add it to the search.",
  polygons: "Polygons",
  cells: "Pixels",
  signatures: "Signatures",
  clearGroup: "Clear",
  clearItem: "Remove",
  inspectItem: "Inspect",
  tooltipClose: "Close",
  emptySelection:
    "Nothing selected yet. Click pixels, draw polygons, or add signatures from the Signature Atlas, which opens from the title.",
  signature: "Search signature",
  signatureTip: "Show the search signature",
  signatureHeading: "Search signature",
  signatureIntro:
    "The search ranks every pixel by this signature. Polygons, pixels and signatures weigh the same, and so does each part of a kind.",
  addSignature: "Add to search",
  signatureAdded: "In the search",
  datasetAll: "Activate every signature of this dataset",
  datasetNone: "Deactivate every signature of this dataset",
  f1: "F1",
  viewToggle: "View",
  mapView: "Map View",
  cloudView: "Cloud View",
  overlayPanel: "Overlay",
  inspect: "Inspect",
  pixel: "Pixel",
  polygon: "Polygon",
  clear: "Clear",
  clearTip: "Clear the selection",
  about: "About",
  similarityScore: "similarity score",
  slider: "Similarity threshold",
  legend: "Legend",
  legendScale: "Similarity score",
  legendAssociation: "Probability of the most probable signature",
  legendThreshold: "Above the similarity threshold",
  legendSelection: "Selection",
  smallScreenHeading: "Made for desktop browsers",
  smallScreenBody:
    "This map needs a large screen and a mouse or trackpad to inspect places, draw polygons and turn the point cloud. On this device, parts of it may not fit or respond.",
  smallScreenContinue: "Continue anyway",
  unavailableHeading: "Not available right now",
  unavailableBody:
    "The atlas can't be reached. It may be paused after unusual traffic, so please try again later.",
  aboutHeading: "About the Signature Atlas",
  aboutClose: "Close",
  aboutPrevious: "Previous page",
  aboutNext: "Next page",
  tooltipNothingSelected: "Similarity: nothing selected",
  tooltipCells: "Clicked pixels",
  tooltipNoSignatures: "No active signature",
  outsideView: "Move the area into view to see its cloud",
  searchFailed: "Search failed.",
  cloudFailed: "No cloud.",
  inspectFailed: "Could not read the pixel.",
  signatureFailed: "Could not load the signature.",
  loadFailed: "Could not load the area.",
  unreachable:
    "The atlas can't be reached. It may be paused after unusual traffic, so please try again later.",
  busy: "The atlas is busy. Please try again in a moment.",
  searchMismatch: "The search answer doesn't match the page's slider settings",
  cloudMismatch: "The cloud answer doesn't match the page's release",
  emptyView: "The view is empty",
  noCanvas: "The browser has no 2D canvas",
  similarityAxis: "Similarity",
} as const;

export const OVERLAY_NAMES: Record<Overlay, string> = {
  trueColour: "True Colour",
  desaturated: "Desaturated",
  similarity: "Similarity",
  classes: "Signatures",
  association: "Association",
};

export const OVERLAY_TIPS: Record<Overlay, string> = {
  trueColour: "True colour imagery",
  desaturated: "Desaturated imagery",
  similarity: "Similarity heatmap",
  classes: "Most probable active signature",
  association: "Probability of the most probable active signature",
};

export function formatPercent(value: number, digits = 1): string {
  return `${value.toFixed(digits)} %`;
}

export function polygonName(index: number): string {
  return `Polygon ${index + 1}`;
}

export function signatureName(setName: string, className: string): string {
  return `${setName}, ${className}`;
}

export function groupCount(count: number, max: number): string {
  return `${count.toLocaleString("en")} / ${max.toLocaleString("en")}`;
}

export function polygonLimit(max: number): string {
  return `At most ${max} polygons. Remove one to draw a new one`;
}

export function vertexLimit(max: number): string {
  return `At most ${max} vertices. Remove a polygon or draw a simpler one`;
}

export function signatureOverlayLimit(max: number): string {
  return `Activate between 1 and ${max} signatures`;
}

export function cellLimit(max: number): string {
  return `At most ${max.toLocaleString("en")} pixels. Remove some to click new ones`;
}

export function signatureLimit(max: number): string {
  return `At most ${max} signatures in the search. Remove one to add another`;
}

export const TOO_FEW_VERTICES = "Place at least 3 vertices";

export function pixelCount(count: number): string {
  return `${count.toLocaleString("en")} ${count === 1 ? "pixel" : "pixels"}`;
}

/** Describe a part's full-resolution pixels and its weight in the search. */
export function partFacts(pixels: number, weight: number): string {
  return `${pixels.toLocaleString("en")} px · weight ${formatPercent(weight * 100, 0)}`;
}

export function signatureFacts(f1: number, weight: number | null): string {
  return weight === null
    ? `F1 ${f1.toFixed(2)}`
    : `F1 ${f1.toFixed(2)} · weight ${formatPercent(weight * 100, 0)}`;
}

export function partWeight(weight: number): string {
  return `${formatPercent(weight * 100, 0)} weight`;
}

export function tooltipSimilarity(percent: string): string {
  return `Similarity: ${percent}`;
}

export function principalAxis(rank: number, share: number): string {
  return `PC${rank} · ${Math.round(share * 100)} %`;
}

export function markText(classes: string[], percent: string): string {
  return `${classes.join(", ")} at ${percent}`;
}

export function markSignature(name: string, f1: number): string {
  return `${name} (F1 ${f1.toFixed(2)})`;
}

export function noRelease(area: string): string {
  return `No release of ${area} is pinned`;
}

export function answered(what: string, status: number): string {
  return `${what} answered ${status}`;
}

/** Join the names of label sets that share a source into one data cell's prefix. */
export function labelSetNames(names: string[]): string {
  return `${names.join(" and ")} signatures, from `;
}

export const ABOUT = {
  pages: [
    "What is the Signature Atlas?",
    "How is the Signature Atlas built?",
    "Sources",
  ],
  description:
    "The Signature Atlas turns land-cover classes into signatures in an embedding space instead of areas on a map. Query them for similar pixels, combine them into new land-cover maps, or search for land cover no existing signature captures.",
  whyColumns: ["The Signature Atlas", "Land-cover products"],
  whyRows: [
    [
      "A signature is defined by <b>what characterizes it</b>",
      "A class is defined by <b>where it is</b>",
    ],
    [
      "Signatures from every source dataset exist together and can be combined freely",
      "Each product holds one fixed set of classes",
    ],
    [
      "Every pixel has a probability for every signature",
      "Most products give each pixel exactly one class",
    ],
    ["The user sets the boundary on-the-fly", "Class boundaries are fixed"],
    [
      "Shows both the spatial distribution and the relationships between signatures",
      "Shows the spatial distribution of classes",
    ],
  ],
  searchHeading: "How a search works",
  functionsHeading: "Beyond a search",
  termsHeading: "Terms",
  terms: [
    [
      "Signature",
      "A direction in embedding space. It points to what sets the selection apart from the area.",
    ],
    [
      "Similarity score",
      "A pixel's position along the signature, from 100 % (most similar) to 0 % (least similar).",
    ],
    [
      "Threshold",
      "The slider's similarity score. Every pixel above it lights up. A marker above the slider shows the threshold where the highlight best matches an active signature, with the F1 it reaches there.",
    ],
    [
      "Association",
      "A pixel's probability for its most probable active signature.",
    ],
    [
      "F1",
      "Always the best F1. It is the harmonic mean of precision and recall against the signature's class in the source dataset, at the threshold where the signature performs best. 0–1, higher is better.",
    ],
  ],
  designLead:
    "An offline pipeline and an online system that serves its output.",
  pipelineHeading: "Offline · the DVC pipeline",
  pipelineStages: [
    ["Inputs", "Config, boundary, source datasets", ""],
    ["Export", "Earth Engine embeddings as int8 tiles", ""],
    ["Sampling", "Held-out pixels, rarity-weighted sample", ""],
    ["Training", "Sweep of 15 two-stage k-means codebooks", "codebook"],
    ["Assignment", "Two codes per pixel", "codebook"],
    ["Labels", "Signatures and their F1 from source datasets", "labels"],
    ["Evaluation", "Metrics on held-out pixels", "evaluation"],
    ["Release", "Files the API and the page serve", "release"],
  ],
  pipelineNote:
    "dvc.lock records the code, parameters and outputs of every stage, so dvc repro only reruns what changed. Tuned variables live in params.yaml, the data in a DVC remote in Google Drive.",
  resultsHeading: "What the pipeline produces",
  servingHeading: "Online · serving the release",
  compressionHeading: "Compression: a two-stage codebook",
  compressionStats: [
    ["11.2 GB → 66 MB", "in memory, −99.42 %"],
    ["6.23 GB → 422 MB", "in storage, −93.23 %"],
  ],
  evaluationHeading: "Evaluation",
  evaluationStats: [
    ["93.6 %", "variance explained by the codebook"],
    ["96–98 %", "of the raw search's F1 reached"],
  ],
  chartHeading: "Median best F1",
  chartSeries: ["Class signature", "Polygon", "Single pixel"],
  chartRows: [
    ["LBM-DE", [0.514, 0.311, 0.245]],
    ["CORINE", [0.493, 0.32, 0.275]],
    ["Crop types", [0.355, 0.188, 0.148]],
  ] as [string, number[]][],
  sourcesLead:
    'The code is released under the <a href="https://github.com/emilcarle/signature-atlas/blob/main/LICENSE">MIT License</a>. The data comes from third parties and keeps their licenses.',
  sourcesColumns: ["Data", "License", "Attribution", "Changes"],
  sources: [
    [
      "AlphaEarth Foundations Satellite Embedding, 2024, read through Earth Engine",
      '<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>',
      "The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind.",
      "Compressed into a codebook",
    ],
    [
      '<a href="https://cloudless.eox.at">EOxCloudless</a> Sentinel-2 cloudless 2024, EOX\'s tile service',
      '<a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>, <a href="https://cloudless.eox.at/license-non-commercial">noncommercial use</a>',
      'EOxCloudless <a href="https://cloudless.eox.at">https://cloudless.eox.at</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)',
      "None",
    ],
    [
      "OpenStreetMap administrative boundaries",
      '<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>',
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      "None",
    ],
  ],
} as const;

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
    "Attribution",
  ],
  description:
    "The Signature Atlas turns land-cover classes into signatures in an embedding space instead of areas on a map. Query them for similar pixels, combine them into new land-cover maps, or search for land cover no existing signature captures.",
  whyColumns: ["The Signature Atlas", "Land-cover products"],
  whyRows: [
    [
      "A signature is <b>what characterizes it</b>",
      "A class is <b>where it is</b>",
    ],
    [
      "All signatures unified, combined freely",
      "One fixed set of classes each",
    ],
    ["A probability for every signature", "One class per pixel"],
    ["Boundaries set by you", "Fixed boundaries"],
    ["Distribution and relationships", "Distribution only"],
  ],
  features: [
    "Select examples",
    "Derive signature",
    "Score pixels",
    "Highlight matches",
    "Blend selections",
    "Compose maps",
    "Understand association",
    "Inspect pixels",
    "Assess quality",
    "Delimit classes",
    "Explore embeddings",
    "See relationships",
  ],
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
  pipelineNote:
    "dvc.lock records every stage's code, parameters and outputs, so dvc repro reruns only what changed.",
  pipelineStages: [
    ["Inputs", "Config, boundary, source datasets"],
    ["Export", "Earth Engine embeddings as int8 tiles"],
    ["Sampling", "Held-out pixels, rarity-weighted sample"],
    ["Training", "Sweep of 15 two-stage k-means codebooks"],
    ["Assignment", "Two codes per pixel"],
    ["Labels", "Signatures and their F1 from source datasets"],
    ["Evaluation", "Metrics on held-out pixels"],
    ["Release", "Files the API and the page serve"],
  ],
  publish: "publish.sh",
  quantizationHeading: "Residual vector quantization",
  quantizationLead:
    "Scoring 175 M pixels of 64 dimensions on every click is too slow, and too large to host for free. So every pixel stores two code IDs instead. The first points to the mean of a stage-1 cluster, the second to an offset that corrects what the mean misses.",
  quantizationStats: [
    ["175 M → 65,791", "vectors scored per search"],
    ["11.2 GB → 66 MB", "in memory, −99.4 %"],
    ["6.23 GB → 692 MB", "in storage, −88.9 %"],
  ],
  evaluationHeading: "Signatures and evaluation",
  evaluationSteps: [
    [
      "From class to signature",
      "73 classes from 3 source datasets, each set against the whole area.",
    ],
    [
      "Best F1",
      "1 M held-out pixels ranked, F1 against the class map at the best threshold.",
    ],
    [
      "Codebook accuracy",
      "The codebook keeps 96–98 % of the raw F1 and explains 93.6 % of the variance.",
    ],
  ],
  chartSeries: ["Raw search", "Codebook"],
  chartRows: [
    ["LBM-DE", [0.524, 0.514]],
    ["CORINE", [0.504, 0.493]],
    ["Crop types", [0.351, 0.355]],
  ] as [string, number[]][],
  servingHeading: "Online · serving the release",
  servingNote:
    "Always-free tiers, with a concurrency cap, alarms and a kill switch.",
  servingNodes: [
    ["pages", "GitHub Pages", "the page", 1, 1, ""],
    ["actions", "GitHub Actions", "CI, deploy on merge", 1, 2, "dashed"],
    ["browser", "Browser · deck.gl", "renders on the GPU", 3, 1, "accent"],
    ["eox", "EOX", "Sentinel-2 imagery", 3, 2, "narrow"],
    ["killswitch", "Kill switch", "stops the API", 4, 2, "dashed narrow"],
    ["cloudfront", "CloudFront", "HTTPS and cache", 5, 1, ""],
    ["lambda", "Lambda · FastAPI", "scores the codes", 5, 2, "accent"],
    ["s3", "S3", "release files", 8, 1, ""],
  ] as [string, string, string, number, number, string][],
  servingLabels: {
    codeTiles: "code tiles",
    tilesAndScores: "tiles and scores",
    page: "the page",
  },
  sourcesColumns: ["Data", "License", "Attribution", "Changes"],
  sources: [
    [
      'The Signature Atlas, <a href="https://github.com/emilcarle/signature-atlas">its code</a>',
      '<a href="https://github.com/emilcarle/signature-atlas/blob/main/LICENSE">MIT License</a>',
      "Copyright (c) 2026 Emil Dietrich",
      "None",
    ],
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

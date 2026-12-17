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
  whyColumns: ["Land-cover products", "The Signature Atlas"],
  whyCaptions: [
    "Arable land is the polygons it was mapped in",
    "Arable land's signature finds it anywhere",
  ],
  whyRows: [
    [
      "A class is defined by <b>where it is</b>",
      "A signature is defined by <b>what characterizes it</b>",
    ],
    [
      "Each product holds one fixed set of classes",
      "Signatures from every source dataset exist together and can be combined freely",
    ],
    [
      "Most products give each pixel exactly one class",
      "Every pixel has a probability for every signature",
    ],
    ["Class boundaries are fixed", "The user sets the boundary on-the-fly"],
    [
      "Shows the spatial distribution of classes",
      "Shows both the spatial distribution and the relationships between signatures",
    ],
  ],
  // The example signatures of the figures, in the order of their colour slots
  exampleSignatures: ["Arable land", "Maize", "Grassland"],
  searchHeading: "How a search works",
  searchSteps: [
    "Select examples",
    "Derive signature",
    "Score pixels",
    "Highlight matches",
  ],
  featuresHeading: "Features",
  features: [
    "Blend signatures",
    "Compose maps",
    "Understand association",
    "Inspect pixels",
    "Understand quality",
    "Delimit classes",
    "Follow pixels",
    "See relationships",
  ],
  legends: {
    compose: "Each pixel takes the colour of its strongest active signature.",
    association:
      "Brightness is the probability of a pixel's most probable active signature. Pixels where signatures meet stay dim.",
    associationEnds: ["low", "high"],
    relationships:
      "Pixels in the 3D cloud, coloured by their strongest signature. Clouds that overlap belong to signatures that look alike.",
  },
  termsHeading: "Terms",
  terms: [
    [
      "Embedding space",
      "Google's AlphaEarth embeddings contain 64-dimensional vectors in a 10 m spatial resolution learned from a year of satellite observations. Pixels with similar land cover have similar vectors.",
    ],
    [
      "Signature",
      "The vector that best separates a pixel or a group of pixels from the rest of the area. A pixel's similarity is its projection onto the signature.",
    ],
    [
      "Threshold",
      "The slider's similarity score. Every pixel above it lights up.",
    ],
    [
      "Association",
      "A pixel's probability for its most probable active signature.",
    ],
    [
      "Best F1",
      "The harmonic mean of precision and recall against the signature's class in the source dataset, at the similarity threshold for which the signature performed best. 0–1, higher is better.",
    ],
  ],
  offline: ["Offline:", "A DVC pipeline prepares files for release."],
  online: [
    "Online:",
    "The app is served via an API on AWS Lambda and deck.gl in the browser.",
  ],
  pipelineStages: [
    [
      "Inputs",
      "A config file, a boundary (GeoJSON) and source datasets (a map plus a YAML file with source, license, attribution and classes).",
    ],
    [
      "Export",
      "Download embeddings from Google Earth Engine as int8 GeoTIFFs in 20 km tiles.",
    ],
    [
      "Sampling",
      "Random pixels held out for evaluation. Training samples are drawn with weight based on rarity.",
    ],
    [
      "Training",
      "A sweep trains 15 two-stage k-means codebooks (5 bit splits × 3 sample weightings) in parallel.",
    ],
    [
      "Assignment",
      "Each pixel is assigned two codes based on the winning codebook.",
    ],
    [
      "Labels",
      "Each class gets a signature (from its mean), its quality (best F1) and a probability curve.",
    ],
    [
      "Evaluation",
      "Creates evaluation metrics for the best codebook based on the held-out pixels.",
    ],
    ["Release", "Writes the files the API and page serve."],
  ],
  publish: "publish.sh",
  quantizationHeading: "Residual vector quantization",
  quantizationLead:
    "The raw embeddings are too large to be hostable and instantly queryable at scale, especially within free-tier limits. Each pixel's 64 bytes (int8) become 4: two codes and an inverse length.",
  quantizationSteps: [
    ["1 · Group pixels", "K₁ = 65,535 means"],
    ["2 · Subtract the mean", "Residuals around zero"],
    ["3 · Group residuals", "K₂ = 256 shared offsets"],
    ["4 · Rebuild a pixel", "Mean + offset ≈ pixel"],
    ["5 · Store two codes", "4 bytes instead of 64"],
  ],
  quantizationBytes: ["mean, 16 bits", "offset, 8 bits", "length, 8 bits"],
  quantizationStats: [
    ["175 M → 65,791", "vectors scored per search"],
    ["11.2 GB → 66 MB", "in memory, −99.4 %"],
    ["6.23 GB → 692 MB", "in storage, −88.9 %"],
  ],
  evaluationHeading: "Signatures and evaluation",
  evaluationSteps: [
    [
      "From class to signature",
      "Each signature is built from the mean of all of the class's pixels, calculated with Fisher's linear discriminant.",
    ],
    [
      "Best F1",
      "The signature searches the held-out pixels, and a precision-recall curve identifies the best F1.",
    ],
    [
      "Codebook fidelity",
      "93.6 % of the variance explained. The codebook search reaches 96–98 % of the raw search's F1.",
    ],
  ],
  signatureLabels: {
    map: "source map",
    space: "class vs area",
    signature: "signature",
  },
  f1Labels: { retrieved: "retrieved", best: "best F1", legend: "similarity" },
  chartSeries: ["Raw search", "Codebook"],
  chartRows: [
    ["LBM-DE", [0.524, 0.514]],
    ["CORINE", [0.504, 0.493]],
    ["Crop types", [0.351, 0.355]],
  ] as [string, number[]][],
  servingNodes: [
    ["pages", "GitHub Pages", "hosts the page", 1, 1, ""],
    ["actions", "GitHub Actions", "tests and deploys", 1, 2, "dashed"],
    [
      "browser",
      "Browser · deck.gl",
      "the GPU renders the visuals",
      3,
      1,
      "accent",
    ],
    ["eox", "EOX", "Sentinel-2 imagery", 3, 2, "narrow"],
    ["killswitch", "Kill switch", "stops a usage spike", 4, 2, "dashed narrow"],
    ["cloudfront", "CloudFront", "delivers the release files", 5, 1, ""],
    ["lambda", "Lambda · FastAPI", "calculates the scores", 5, 2, "accent"],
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

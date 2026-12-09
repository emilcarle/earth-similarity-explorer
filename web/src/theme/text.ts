// Every text the page shows, in one place. Texts that hold a value are functions of it.
import type { Overlay, View } from "../settings";

/** Write a whole number with thousands separators. */
function formatCount(count: number): string {
  return count.toLocaleString("en");
}

export const text = {
  title: "Earth Similarity Explorer",
  subtitle: "Upper Bavaria, 2024",

  views: {
    title: "View",
    names: { map: "Map", cloud: "Cloud" } satisfies Record<View, string>,
    descriptions: {
      map: "The area on the map",
      cloud: "The pixels in view as a point cloud",
    } satisfies Record<View, string>,
    cloudInfo: (points: number, explained: number) =>
      `${formatCount(points)} points · axes explain ${Math.round(explained * 100)} %`,
    cloudLoading: "Building the cloud…",
  },

  overlays: {
    title: "Overlay",
    // One word under each toggle, and the full name for its tooltip
    captions: {
      trueColour: "Imagery",
      selection: "Selection",
      similarity: "Heatmap",
      codes: "Codes",
      classes: "Classes",
      association: "Association",
    } satisfies Record<Overlay, string>,
    names: {
      trueColour: "True colour imagery",
      selection: "Selection on grey imagery",
      similarity: "Similarity heatmap",
      codes: "Codebook codes",
      classes: "Most probable class",
      association: "Class association",
    } satisfies Record<Overlay, string>,
  },

  legend: {
    title: "Legend",
    lit: "Above the threshold",
    selected: "Selected",
    similarityRamp: ["0 %", "Similarity", "100 %"],
    associationRamp: ["0", "Probability of the class", "1"],
    codes: "One colour per code pair",
    classes: "Most probable active class",
    noSearch: "Select something to see similarity",
    classesLoading: "Loading the classes…",
  },

  panel: {
    selection: "Selection",
    classes: "Classes",
    empty: "No current selection",
    polygons: "Polygons",
    pixels: "Pixels",
    selectedClasses: "Classes",
    polygon: (number: number) => `Polygon ${number}`,
    pixelCount: (count: number, estimated: boolean) =>
      `${estimated ? "≈ " : ""}${formatCount(count)} ${count === 1 ? "pixel" : "pixels"}`,
    remove: (item: string) => `Remove ${item}`,
    zoom: (item: string) => `Zoom to ${item}`,
    f1: "F1",
    classHint: "Switch classes on or off for the overlays, tooltips and cloud.",
    all: "All",
    none: "None",
    activeCount: (active: number, total: number) => `${active} of ${total} on`,
  },

  toolbar: {
    selectionTitle: "Selection",
    tools: {
      pixel: "Pixel",
      polygon: "Polygon",
      search: "Search",
      similar: "Similar",
      clear: "Clear",
      about: "About",
    },
    toolDescriptions: {
      pixel: "Select pixels by clicking, click again to remove",
      polygon: "Draw a polygon, click the first vertex to close it",
      search: "Add a class to the selection",
      similar: "Add everything above the threshold to the selection",
      clear: "Clear the selection",
      about: "About this map",
    },
    sliderTitle: "Similarity threshold",
    sliderDescription:
      "Lights every pixel at least this similar to the selection, from its most similar pixel (100 %) to its least similar (0 %).",
    litShare: (share: string) => `${share} of the area lit`,
    searching: "Searching…",
    drafting: (vertices: number) =>
      `${vertices} ${vertices === 1 ? "vertex" : "vertices"} · Enter closes, Esc cancels`,
    classMark: (name: string, set: string, f1: number) =>
      `${name} (${set}), F1 ${f1.toFixed(2)}`,
    cloudRange: "Range of the cloud",
    loupe: "Drag up or down for finer steps",
  },

  classSearch: {
    placeholder: "Search a class to select…",
    empty: "No class matches",
    full: (max: number) => `At most ${max} classes`,
  },

  tooltip: {
    noSearch: "Select something to compare this pixel",
    rank: (share: string) => `Top ${share} of the area`,
    rankAction: "Click to set the threshold here",
    similarity: (value: string) => `Similarity ${value}`,
    codes: (stage1: number, stage2: number) => `Code ${stage1} · ${stage2}`,
    packedId: (packedId: number) => `Pair ${formatCount(packedId)}`,
    classesTitle: "Active classes, most probable first",
    probability: "P",
    classSimilarity: "Sim",
    noClass: "No active class",
    loading: "Reading the pixel…",
  },

  cloud: {
    similarityAxis: "Similarity",
    principalAxis: (number: number, share: number) =>
      `PC${number} · ${Math.round(share * 100)} %`,
  },

  toasts: {
    tooManyCells: (max: number) =>
      `At most ${formatCount(max)} clicked pixels. Draw a polygon to select more`,
    tooManyClasses: (max: number) =>
      `At most ${max} classes. Remove one to add another`,
    classFailed: (reason: string) => `The class could not be loaded. ${reason}`,
    searchFailed: (reason: string) => `Search failed. ${reason}`,
    cloudFailed: (reason: string) => `No cloud. ${reason}`,
    noCloudView: "Move the area into view to see its cloud",
    classesFailed: (reason: string) =>
      `The classes could not be loaded. ${reason}`,
    loadFailed: (reason: string) => `Could not load the area. ${reason}`,
  },

  about: {
    title: "About this map",
    paragraphs: [
      "Every 10 m pixel of Upper Bavaria carries 64 numbers that describe its surface through the year, from Google's AlphaEarth satellite embeddings of 2024. Select pixels, polygons or classes, and the map lights the places similar to them.",
      "A place is similar when it shares what sets your selection apart from Upper Bavaria as a whole. A difference counts more the less the area varies in it, so a trait that few places have weighs more than one that most places share.",
      "The slider sets the threshold of similarity, from the area's most similar pixel (100 %) to its least similar (0 %). Marks on it point out where the lit pixels best match a land cover or crop class, with its F1 score there (1 for a perfect match).",
      "The overlays colour the pixels by their imagery, their similarity, their codes in the codebook that compresses the embeddings, or their most probable class. The class probabilities come from the class maps below.",
      "The cloud places the pixels in view in three dimensions. With a selection, the first axis is each pixel's similarity, and a plane marks the threshold. The other axes are the directions in which the pixels differ most (a principal component analysis). Points close together are often similar, but not always, since three directions keep only part of the 64 numbers.",
    ],
    imagery:
      "Imagery EOxCloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024). Embeddings from the AlphaEarth Foundations Satellite Embedding dataset, produced by Google and Google DeepMind. Boundary © OpenStreetMap contributors.",
    classesFrom: (setNames: string) => `${setNames} classes from `,
    sourceDetails: (producer: string, attribution: string, changes: string) =>
      ` by ${producer}. ${attribution.replace(/\.$/, "")}. Changes: ${changes}.`,
    close: "Close",
  },

  // The sources whose licenses ask to be named wherever their data is shown, as text and
  // links
  attribution: [
    "Imagery: ",
    { label: "EOxCloudless", url: "https://cloudless.eox.at" },
    " by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024) · Embeddings: AlphaEarth Foundations Satellite Embedding dataset, produced by Google and Google DeepMind, ",
    { label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
    ", compressed into a codebook · Boundary: © ",
    { label: "OpenStreetMap", url: "https://www.openstreetmap.org/copyright" },
    " contributors · Land cover: © BKG (2026) · Crop types: © 2025 Tetteh et al., Thünen-Institut · both CC BY 4.0 and changed, see About",
  ] as (string | { label: string; url: string })[],

  notes: {
    smallScreenTitle: "Made for desktop browsers",
    smallScreen:
      "This map needs a large screen and a mouse or trackpad to click places, draw polygons and turn the point cloud. On this device, parts of it may not fit or respond.",
    continue: "Continue anyway",
    unavailableTitle: "Not available right now",
    unavailable:
      "The explorer can't be reached. It may be paused after unusual traffic, so please try again later.",
  },
};

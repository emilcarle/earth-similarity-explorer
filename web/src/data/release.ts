import { PINNED_RELEASES, RELEASE_URL } from "../settings";

/** What metadata.json says about an area's release, with the same fields as ReleaseMetadata in the Python package. */
export type ReleaseMetadata = {
  // The area's UTM zone as an EPSG code, e.g. 32632 for zone 32N
  epsg: number;
  // Top-left corner of the code raster in UTM metres
  west: number;
  north: number;
  pixel_size_m: number;
  // Size of the code raster in pixels
  width: number;
  height: number;
  // Codes in each stage of the codebook (K1 and K2)
  stage1_codes: number;
  stage2_codes: number;
  // A pixel's packed ID holds its stage-2 code in this many lowest bits and its
  // stage-1 code in the bits above them
  stage2_bits: number;
  // Side of the square code tiles in pixels, and per pyramid level (from full resolution
  // up, each level half as fine) the column and row of every tile with pixels of the area
  tile_size_px: number;
  tiles: [number, number][][];
  // The inverse lengths that a code tile's alpha byte stands for at 0 and at 255
  inverse_length_min: number;
  inverse_length_max: number;
  // A search's stage-1 and stage-2 scores lie between minus and plus these bounds
  stage1_score_bound: number;
  stage2_score_bound: number;
  // Alphas of the signature matrix of a selection without ground pixels and of one with
  // ground pixels only, which only the API uses
  class_signature_alpha: number;
  ground_signature_alpha: number;
  // Pyramid level whose code tiles the API's code pixel counts come from
  code_pixel_counts_level: number;
  // Total size in bytes of the release's binary files and code tiles
  size_bytes: number;
};

/** Return the address of the folder that holds an area's pinned release. */
export function getReleaseUrl(area: string): string {
  const release = PINNED_RELEASES[area];
  if (release === undefined) {
    throw new Error(`No release of ${area} is pinned`);
  }
  // A template may leave out the release name, as the dev server's does
  return RELEASE_URL.replaceAll("{area}", area).replaceAll(
    "{release}",
    release,
  );
}

/** A label set of a release, with the fields of labels.json that the page shows. */
export type LabelSet = {
  id: string;
  // Short name, e.g. CORINE
  name: string;
  // Full name of the source, its producer and its address
  source: string;
  producer: string;
  url: string;
  license: string;
  // The attribution the license asks for, and how the release changed the source
  attribution: string;
  changes: string;
};

/** A class of a release's label sets, with the fields of labels.json that the page uses. */
export type LabelClass = {
  // Key of the class, <label set>:<code>
  key: string;
  label_set: string;
  name: string;
  // Best F1 of the search by the class's signature over the evaluation pixels
  best_f1: number;
  // Score at which that search reaches its best F1, unscaled
  threshold: number;
  // Lowest and highest score of the class's search over the area, unscaled
  score_min: number;
  score_max: number;
  // The class's probability curve, scores (lowest first) and the probability that a
  // pixel belongs to the class at each of them
  curve_scores: number[];
  curve_probabilities: number[];
};

/** What labels.json says about an area's label sets and their classes. */
export type ReleaseLabels = {
  label_sets: LabelSet[];
  classes: LabelClass[];
};

/** Load a JSON file of an area's release. */
async function fetchReleaseJson<T>(area: string, file: string): Promise<T> {
  const response = await fetch(`${getReleaseUrl(area)}/${file}`);
  // fetch only fails when the server can't be reached, so error statuses are checked here
  if (!response.ok) {
    throw new Error(`The release of ${area} answered ${response.status}`);
  }
  return response.json();
}

/** Load an area's release metadata. */
export function fetchReleaseMetadata(area: string): Promise<ReleaseMetadata> {
  return fetchReleaseJson(area, "metadata.json");
}

/** Load an area's label sets and their classes. */
export function fetchReleaseLabels(area: string): Promise<ReleaseLabels> {
  return fetchReleaseJson(area, "labels.json");
}

/** Return the label set's short name of each class, by the class's key. */
export function getClassSetNames(labels: ReleaseLabels): Map<string, string> {
  const setNames = new Map(labels.label_sets.map((set) => [set.id, set.name]));
  return new Map(
    labels.classes.map((labelClass) => [
      labelClass.key,
      setNames.get(labelClass.label_set) ?? labelClass.label_set,
    ]),
  );
}

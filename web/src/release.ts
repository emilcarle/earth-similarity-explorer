import { PINNED_RELEASES, RELEASE_URL } from "./settings";
import { answered, noRelease } from "./text";

export type ReleaseMetadata = {
  epsg: number;
  west: number;
  north: number;
  pixel_size_m: number;
  width: number;
  height: number;
  stage1_codes: number;
  stage2_codes: number;
  stage2_bits: number;
  tile_size_px: number;
  tiles: [number, number][][];
  inverse_length_min: number;
  inverse_length_max: number;
  stage1_score_bound: number;
  stage2_score_bound: number;
  class_signature_alpha: number;
  ground_signature_alpha: number;
  code_pixel_counts_level: number;
  size_bytes: number;
};

export type LabelSet = {
  id: string;
  name: string;
  source: string;
  producer: string;
  url: string;
  license: string;
  attribution: string;
  changes: string;
};

export type LabelClass = {
  key: string;
  label_set: string;
  name: string;
  pixels: number;
  best_f1: number;
  threshold: number;
  curve_scores: number[];
  curve_probabilities: number[];
};

export type ReleaseLabels = {
  label_sets: LabelSet[];
  classes: LabelClass[];
};

export function getReleaseUrl(area: string): string {
  const release = PINNED_RELEASES[area];
  if (release === undefined) {
    throw new Error(noRelease(area));
  }
  return RELEASE_URL.replaceAll("{area}", area).replaceAll(
    "{release}",
    release,
  );
}

async function fetchReleaseJson<T>(area: string, file: string): Promise<T> {
  const response = await fetch(`${getReleaseUrl(area)}/${file}`);
  if (!response.ok) {
    throw new Error(answered(file, response.status));
  }
  return response.json();
}

export function fetchReleaseMetadata(area: string): Promise<ReleaseMetadata> {
  return fetchReleaseJson(area, "metadata.json");
}

export function fetchReleaseLabels(area: string): Promise<ReleaseLabels> {
  return fetchReleaseJson(area, "labels.json");
}

export function getClassesByKey(
  labels: ReleaseLabels,
): Map<string, LabelClass> {
  return new Map(
    labels.classes.map((labelClass) => [labelClass.key, labelClass]),
  );
}

export function getSetNames(labels: ReleaseLabels): Map<string, string> {
  return new Map(labels.label_sets.map((set) => [set.id, set.name]));
}

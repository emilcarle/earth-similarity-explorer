import type { ReleaseMetadata } from "./release";
import type { Selection } from "./selection";
import {
  API_URL,
  BODY_HASH_HEADER,
  CLOUD_EXPLAINED_VARIANCE_HEADER,
  QUERY_HEADER,
  SELECTION_LEVEL_HEADER,
  SLIDER_BREAKS_HEADER,
  SLIDER_SHARE_POSITIONS,
} from "./settings";
import type { SliderTable } from "./slider";

/** The scores of one search, one 16-bit level per code in ID order, for each stage. */
export type Scores = {
  stage1: Uint16Array;
  stage2: Uint16Array;
};

/** The answer to one search: the scores of every code, the slider's thresholds and shares, and the search's query (64 numbers), which a search of its highlight sends back. */
export type SearchResult = {
  scores: Scores;
  slider: SliderTable;
  query: number[];
};

/** The answer to one cloud request. */
export type CloudResult = {
  // Three 16-bit floats (x, y, z) per stage-1 code and then per stage-2 code, kept as
  // their raw bits, which the GPU reads as half floats
  positions: Uint16Array;
  // Share of the selection's variance along each of the three axes
  explainedVariance: number[];
  // The pyramid level the API read the selection at
  level: number;
};

/** Return the SHA-256 of a request body as lowercase hexadecimal. */
async function hashBody(body: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Wake the search API without waiting, so a cold start overlaps the first look at the map. */
export function wakeApi(): void {
  fetch(`${API_URL}/health`).catch(() => {});
}

/** Send a request to the search API, and fail with its message if it answers with an error. */
async function request(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  // A request with a body carries the body's SHA-256, since CloudFront signs the body too
  const headers = new Headers(init.headers);
  if (typeof init.body === "string") {
    headers.set(BODY_HASH_HEADER, await hashBody(init.body));
  }
  // fetch fails when the API can't be reached, as when the kill switch has disabled
  // CloudFront after unusual traffic
  const response = await fetch(`${API_URL}${path}`, { ...init, headers }).catch(
    () => {
      throw new Error(
        "The explorer can't be reached. It may be paused after unusual traffic, so please try again later.",
      );
    },
  );
  // Lambda refuses a request when every allowed copy of the API is busy
  if (response.status === 429) {
    throw new Error("The explorer is busy. Please try again in a moment.");
  }
  // Error statuses don't make fetch fail, so they are checked here. FastAPI explains its
  // own errors in the detail field of a JSON body.
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : `${path} answered ${response.status}`,
    );
  }
  return response;
}

/** Read a search response, the stage-1 and stage-2 score levels and then the slider's thresholds and shares, and the slider positions of the natural breaks and the query from its headers. */
export async function readSearchResult(
  response: Response,
  release: ReleaseMetadata,
): Promise<SearchResult> {
  const buffer = await response.arrayBuffer();
  // Two bytes per code, then four bytes per position for the thresholds and again for the
  // shares. A different length means the API's slider settings differ from the page's.
  const codeCount = release.stage1_codes + release.stage2_codes;
  const scoreBytes = 2 * codeCount;
  if (buffer.byteLength !== scoreBytes + 2 * 4 * SLIDER_SHARE_POSITIONS) {
    throw new Error(
      "The search answer doesn't match the page's slider settings",
    );
  }
  // Little-endian uint16 and float32, the byte order typed arrays read on every common
  // processor
  const levels = new Uint16Array(buffer, 0, codeCount);
  // A Float32Array must start at a multiple of 4 bytes, so the table gets its own copy
  const table = new Float32Array(buffer.slice(scoreBytes));
  // The breaks are positions separated by commas, and the header is empty without one
  const breaks = (response.headers.get(SLIDER_BREAKS_HEADER) ?? "")
    .split(",")
    .filter((position) => position !== "")
    .map(Number);
  return {
    scores: {
      stage1: levels.subarray(0, release.stage1_codes),
      stage2: levels.subarray(release.stage1_codes),
    },
    slider: {
      thresholds: table.subarray(0, SLIDER_SHARE_POSITIONS),
      shares: table.subarray(SLIDER_SHARE_POSITIONS),
      breaks,
    },
    // The API writes each number so that it reads back as exactly the same number
    query: (response.headers.get(QUERY_HEADER) ?? "").split(",").map(Number),
  };
}

/** Search an area for the codes similar to the mean of a selection's pixels, and return the pyramid level the API read them at. */
export async function fetchSelectionSearch(
  area: string,
  selection: Selection,
  release: ReleaseMetadata,
): Promise<SearchResult & { level: number }> {
  const response = await request(`/areas/${area}/similar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selection),
  });
  return {
    ...(await readSearchResult(response, release)),
    level: Number(response.headers.get(SELECTION_LEVEL_HEADER)),
  };
}

/** Search an area for the codes similar to the mean of the pixels that an earlier search highlights at a threshold, across the whole area. */
export async function fetchHighlightSearch(
  area: string,
  query: number[],
  threshold: number,
  release: ReleaseMetadata,
): Promise<SearchResult> {
  const response = await request(`/areas/${area}/similar/highlight`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, threshold }),
  });
  return readSearchResult(response, release);
}

/** Read a cloud response, three 16-bit floats per stage-1 code and then per stage-2 code, with the explained variance and the level read from its headers. */
export async function readCloudResult(
  response: Response,
  release: ReleaseMetadata,
): Promise<CloudResult> {
  const buffer = await response.arrayBuffer();
  // Three positions of two bytes per code. A different length means the API serves
  // another release than the page loaded.
  const codeCount = release.stage1_codes + release.stage2_codes;
  if (buffer.byteLength !== 3 * 2 * codeCount) {
    throw new Error("The cloud answer doesn't match the page's release");
  }
  return {
    positions: new Uint16Array(buffer),
    explainedVariance: (
      response.headers.get(CLOUD_EXPLAINED_VARIANCE_HEADER) ?? ""
    )
      .split(",")
      .map(Number),
    level: Number(response.headers.get(SELECTION_LEVEL_HEADER)),
  };
}

/** Ask the API for the cloud of the pixels that an earlier search highlights at a threshold, across the whole area. */
export async function fetchHighlightCloud(
  area: string,
  query: number[],
  threshold: number,
  release: ReleaseMetadata,
): Promise<CloudResult> {
  const response = await request(`/areas/${area}/cloud/highlight`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, threshold }),
  });
  return readCloudResult(response, release);
}

/** Ask the API for the cloud of a selection, the position of every code from a PCA of the selected pixels. */
export async function fetchCloud(
  area: string,
  selection: Selection,
  release: ReleaseMetadata,
): Promise<CloudResult> {
  const response = await request(`/areas/${area}/cloud`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selection),
  });
  return readCloudResult(response, release);
}

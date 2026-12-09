import {
  API_URL,
  BODY_HASH_HEADER,
  CLASS_THRESHOLD_HEADER,
  CLOUD_CENTRE_HEADER,
  CLOUD_CLASSES_HEADER,
  CLOUD_EXPLAINED_VARIANCE_HEADER,
  CLOUD_SIMILARITY_UNIT_HEADER,
  PINNED_RELEASES,
  QUERY_HEADER,
  SELECTION_LEVEL_HEADER,
  SLIDER_MARKS_HEADER,
  SLIDER_STEPS,
} from "../settings";
import type { ClassScores } from "./classes";
import type { ReleaseMetadata } from "./release";
import type { Scores } from "./scores";
import type { Selection, SelectionPolygons } from "./selection";
import type { ClassMark, SliderTable } from "./slider";

/** The answer to one search: the scores of every code, the slider's thresholds and shares, the search's query (64 numbers), which a search of its highlight sends back, and the pyramid level the API read the selection at. */
export type SearchResult = {
  scores: Scores;
  slider: SliderTable;
  query: number[];
  level: number;
};

/** A class that labels a cloud, with the share of the cloud's pixels it is most probable for and the place of its mean in the cloud (in cloud units). */
export type CloudClass = {
  key: string;
  share: number;
  position: [number, number, number];
};

/** The answer to one cloud request. A pixel lies at its inverse length times the sum of its two codes' positions, minus the centre. */
export type CloudResult = {
  // Position (x, y, z) of every stage-1 code and then of every stage-2 code, in cloud
  // units (about ±1 for nearly all pixels)
  positions: Float32Array;
  // The cloud's centre along each axis, in cloud units
  centre: [number, number, number];
  // Share of the pixels' variance along each of the three axes
  explainedVariance: number[];
  // With a query, the similarity per cloud unit along the first axis, which places the
  // slider's threshold in the cloud, and null without one
  similarityUnit: number | null;
  // The classes that best describe the cloud, the largest share first
  classes: CloudClass[];
};

/** A class's probability and similarity for one pixel, both from 0 to 1. */
export type PixelClass = {
  key: string;
  probability: number;
  similarity: number;
};

/** The number of slider positions in a search's table. */
const SLIDER_POSITIONS = SLIDER_STEPS + 1;

/** Return the numbers of a response header that lists them separated by commas. */
function readNumbers(response: Response, header: string): number[] {
  return (response.headers.get(header) ?? "").split(",").map(Number);
}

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
  // CloudFront after unusual traffic. A stopped request fails as it was stopped.
  const response = await fetch(`${API_URL}${path}`, { ...init, headers }).catch(
    (error: unknown) => {
      if (init.signal?.aborted) {
        throw error;
      }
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

/** Send a JSON body to the search API with POST. */
function post(path: string, body: unknown): Promise<Response> {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Read the stage-1 and then the stage-2 score levels at the start of a response's bytes. */
function readScores(buffer: ArrayBuffer, release: ReleaseMetadata): Scores {
  // Little-endian uint16, the byte order typed arrays read on every common processor
  const levels = new Uint16Array(
    buffer,
    0,
    release.stage1_codes + release.stage2_codes,
  );
  return {
    stage1: levels.subarray(0, release.stage1_codes),
    stage2: levels.subarray(release.stage1_codes),
  };
}

/** Read a search response, the stage-1 and stage-2 score levels and then the slider's thresholds and shares, and the class marks, the query and the level from its headers. */
export async function readSearchResult(
  response: Response,
  release: ReleaseMetadata,
): Promise<SearchResult> {
  const buffer = await response.arrayBuffer();
  // Two bytes per code, then four bytes per position for the thresholds and again for the
  // shares. A different length means the API's slider settings differ from the page's.
  const scoreBytes = 2 * (release.stage1_codes + release.stage2_codes);
  if (buffer.byteLength !== scoreBytes + 2 * 4 * SLIDER_POSITIONS) {
    throw new Error(
      "The search answer doesn't match the page's slider settings",
    );
  }
  // A Float32Array must start at a multiple of 4 bytes, so the table gets its own copy
  const table = new Float32Array(buffer.slice(scoreBytes));
  // The class marks are a JSON list, which is empty when no class gets a mark
  const marks: ClassMark[] = JSON.parse(
    response.headers.get(SLIDER_MARKS_HEADER) ?? "[]",
  );
  return {
    scores: readScores(buffer, release),
    slider: {
      thresholds: table.subarray(0, SLIDER_POSITIONS),
      shares: table.subarray(SLIDER_POSITIONS),
      marks,
    },
    // The API writes each number so that it reads back as exactly the same number
    query: readNumbers(response, QUERY_HEADER),
    level: Number(response.headers.get(SELECTION_LEVEL_HEADER)),
  };
}

/** Search an area for the pixels similar to a selection. */
export async function fetchSearch(
  area: string,
  selection: Selection,
  release: ReleaseMetadata,
): Promise<SearchResult> {
  return readSearchResult(
    await post(`/areas/${area}/similar`, selection),
    release,
  );
}

/** Read a cloud response, three float32 positions per stage-1 code and then per stage-2 code, with the centre, the explained variance, the similarity unit and the classes read from its headers. */
export async function readCloudResult(
  response: Response,
  release: ReleaseMetadata,
): Promise<CloudResult> {
  const buffer = await response.arrayBuffer();
  // Three positions of four bytes per code. A different length means the API serves
  // another release than the page loaded.
  if (
    buffer.byteLength !==
    3 * 4 * (release.stage1_codes + release.stage2_codes)
  ) {
    throw new Error("The cloud answer doesn't match the page's release");
  }
  const [x, y, z] = readNumbers(response, CLOUD_CENTRE_HEADER);
  const similarityUnit = response.headers.get(CLOUD_SIMILARITY_UNIT_HEADER);
  return {
    // Little-endian float32, the byte order typed arrays read on every common processor
    positions: new Float32Array(buffer),
    centre: [x, y, z],
    explainedVariance: readNumbers(response, CLOUD_EXPLAINED_VARIANCE_HEADER),
    similarityUnit: similarityUnit === null ? null : Number(similarityUnit),
    classes: JSON.parse(response.headers.get(CLOUD_CLASSES_HEADER) ?? "[]"),
  };
}

/** Ask the API for the cloud of the pixels in view, the position of every code and the active classes that best describe it. With the query of a search, the cloud's first axis is the similarity to it. */
export async function fetchCloud(
  area: string,
  view: SelectionPolygons,
  query: number[] | null,
  classes: string[],
  release: ReleaseMetadata,
): Promise<CloudResult> {
  return readCloudResult(
    await post(`/areas/${area}/cloud`, { view, query, classes }),
    release,
  );
}

/** Ask the API for a class's own search, the score of every code and the class's threshold. The answer may be cached for good. */
export async function fetchClassScores(
  area: string,
  key: string,
  release: ReleaseMetadata,
): Promise<ClassScores> {
  const response = await request(
    `/areas/${area}/classes/${encodeURIComponent(key)}?release=${PINNED_RELEASES[area]}`,
  );
  return {
    scores: readScores(await response.arrayBuffer(), release),
    threshold: Number(response.headers.get(CLASS_THRESHOLD_HEADER)),
  };
}

/** Ask the API how probable and how similar every class is for a pixel, given by its packed ID and inverse length byte. The most probable class comes first. */
export async function fetchPixelClasses(
  area: string,
  packedId: number,
  inverseLengthByte: number,
  signal: AbortSignal,
): Promise<PixelClass[]> {
  const response = await request(
    `/areas/${area}/pixel-info?release=${PINNED_RELEASES[area]}&packed_id=${packedId}&inverse_length_byte=${inverseLengthByte}`,
    { signal },
  );
  return (await response.json()).classes;
}

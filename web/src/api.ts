import type { ReleaseMetadata } from "./release";
import type { SelectionPolygons } from "./selection";
import {
  API_URL,
  BODY_HASH_HEADER,
  CLASS_SCALE_HEADER,
  CLASS_THRESHOLD_HEADER,
  CLOUD_CENTRE_HEADER,
  CLOUD_EXPLAINED_VARIANCE_HEADER,
  CLOUD_SIMILARITY_UNIT_HEADER,
  PINNED_RELEASES,
  QUERY_HEADER,
  SLIDER_MARKS_HEADER,
  SLIDER_POSITIONS,
} from "./settings";
import { answered, TEXT } from "./text";

export type Scores = {
  stage1: Uint16Array;
  stage2: Uint16Array;
};

export type ClassMark = {
  key: string;
  position: number;
  f1: number;
};

export type SliderTable = {
  thresholds: Float32Array;
  shares: Float32Array;
  marks: ClassMark[];
};

export type SearchResult = {
  scores: Scores;
  table: SliderTable;
  query: number[];
};

export type CloudClass = {
  key: string;
  share: number;
  position: [number, number, number];
};

export type CloudResult = {
  positions: Float32Array;
  centre: [number, number, number];
  explainedVariance: number[];
  similarityUnit: number | null;
  classes: CloudClass[];
};

export type ClassScores = {
  scores: Scores;
  threshold: number;
  scale: number;
};

export type PixelClass = {
  key: string;
  probability: number;
  similarity: number;
};

function readNumbers(response: Response, header: string): number[] {
  return (response.headers.get(header) ?? "").split(",").map(Number);
}

async function hashBody(body: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function wakeApi(): void {
  fetch(`${API_URL}/health`).catch(() => {});
}

async function request(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof init.body === "string") {
    headers.set(BODY_HASH_HEADER, await hashBody(init.body));
  }
  const response = await fetch(`${API_URL}${path}`, { ...init, headers }).catch(
    () => {
      throw new Error(TEXT.unreachable);
    },
  );
  if (response.status === 429) {
    throw new Error(TEXT.busy);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : answered(path, response.status),
    );
  }
  return response;
}

function post(path: string, body: unknown): Promise<Response> {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function readScores(buffer: ArrayBuffer, release: ReleaseMetadata): Scores {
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

export async function readSearchResult(
  response: Response,
  release: ReleaseMetadata,
): Promise<SearchResult> {
  const buffer = await response.arrayBuffer();
  const scoreBytes = 2 * (release.stage1_codes + release.stage2_codes);
  if (buffer.byteLength !== scoreBytes + 2 * 4 * SLIDER_POSITIONS) {
    throw new Error(TEXT.searchMismatch);
  }
  const table = new Float32Array(buffer.slice(scoreBytes));
  return {
    scores: readScores(buffer, release),
    table: {
      thresholds: table.subarray(0, SLIDER_POSITIONS),
      shares: table.subarray(SLIDER_POSITIONS),
      marks: JSON.parse(response.headers.get(SLIDER_MARKS_HEADER) ?? "[]"),
    },
    query: readNumbers(response, QUERY_HEADER),
  };
}

export async function fetchSelectionSearch(
  area: string,
  polygons: SelectionPolygons | null,
  classes: string[],
  release: ReleaseMetadata,
): Promise<SearchResult> {
  const response = await post(`/areas/${area}/similar`, { polygons, classes });
  return readSearchResult(response, release);
}

export async function readCloudResult(
  response: Response,
  release: ReleaseMetadata,
): Promise<CloudResult> {
  const buffer = await response.arrayBuffer();
  // Three float32 values per code come first, then the cloud classes as JSON
  const positionBytes = 3 * 4 * (release.stage1_codes + release.stage2_codes);
  if (buffer.byteLength < positionBytes) {
    throw new Error(TEXT.cloudMismatch);
  }
  const [x, y, z] = readNumbers(response, CLOUD_CENTRE_HEADER);
  const similarityUnit = response.headers.get(CLOUD_SIMILARITY_UNIT_HEADER);
  return {
    positions: new Float32Array(buffer.slice(0, positionBytes)),
    centre: [x, y, z],
    explainedVariance: readNumbers(response, CLOUD_EXPLAINED_VARIANCE_HEADER),
    similarityUnit: similarityUnit === null ? null : Number(similarityUnit),
    classes: JSON.parse(
      new TextDecoder().decode(new Uint8Array(buffer, positionBytes)),
    ),
  };
}

export async function fetchCloud(
  area: string,
  view: SelectionPolygons,
  query: number[] | null,
  release: ReleaseMetadata,
): Promise<CloudResult> {
  const response = await post(`/areas/${area}/cloud`, { view, query });
  return readCloudResult(response, release);
}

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
    scale: Number(response.headers.get(CLASS_SCALE_HEADER)),
  };
}

export async function fetchPixelClasses(
  area: string,
  packedId: number,
  inverseLengthByte: number,
): Promise<PixelClass[]> {
  const query = new URLSearchParams({
    release: PINNED_RELEASES[area],
    packed_id: String(packedId),
    inverse_length_byte: String(inverseLengthByte),
  });
  const response = await request(`/areas/${area}/pixel-info?${query}`);
  return (await response.json()).classes;
}

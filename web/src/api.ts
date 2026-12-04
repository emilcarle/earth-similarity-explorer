import type { Selection } from "./selection";
import { API_URL, SELECTION_LEVEL_HEADER } from "./settings";

/** The scores of one search, one 16-bit level per code in ID order, for each stage. */
export type Scores = {
  stage1: Uint16Array;
  stage2: Uint16Array;
};

/** Send a request to the search API, and fail with its message if it answers with an error. */
async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`, init);
  // fetch only fails when the API can't be reached, so error statuses are checked here.
  // FastAPI explains its own errors in the detail field of a JSON body.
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

/** Read the scores of a search response, the K1 stage-1 levels and then the stage-2 levels. */
async function readScores(
  response: Response,
  stage1Codes: number,
): Promise<Scores> {
  // Little-endian uint16, the byte order a Uint16Array reads on every common processor
  const levels = new Uint16Array(await response.arrayBuffer());
  return {
    stage1: levels.subarray(0, stage1Codes),
    stage2: levels.subarray(stage1Codes),
  };
}

/** Score every stage-1 and every stage-2 code of an area against a clicked code pair. */
export async function fetchPixelScores(
  area: string,
  stage1Code: number,
  stage2Code: number,
  stage1Codes: number,
): Promise<Scores> {
  const response = await request(
    `/areas/${area}/similar?stage1_code=${stage1Code}&stage2_code=${stage2Code}`,
  );
  return readScores(response, stage1Codes);
}

/** Score every stage-1 and every stage-2 code of an area against the mean of a selection's pixels, and return the pyramid level the API read them at. */
export async function fetchSelectionScores(
  area: string,
  selection: Selection,
  stage1Codes: number,
): Promise<{ scores: Scores; level: number }> {
  const response = await request(`/areas/${area}/similar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selection),
  });
  return {
    scores: await readScores(response, stage1Codes),
    level: Number(response.headers.get(SELECTION_LEVEL_HEADER)),
  };
}

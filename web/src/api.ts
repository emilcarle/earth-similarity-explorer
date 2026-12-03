import { API_URL } from "./settings";

/** The scores of one search, one 16-bit level per code in ID order, for each stage. */
export type Scores = {
  stage1: Uint16Array;
  stage2: Uint16Array;
};

/** Ask the search API for a path, and fail with its message if it answers with an error. */
async function get(path: string): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`);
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

/** Score every stage-1 and every stage-2 code of an area against a clicked code pair. */
export async function fetchScores(
  area: string,
  stage1Code: number,
  stage2Code: number,
  stage1Codes: number,
): Promise<Scores> {
  const response = await get(
    `/areas/${area}/similar?stage1_code=${stage1Code}&stage2_code=${stage2Code}`,
  );
  // The body holds the K1 stage-1 levels, then the stage-2 levels, as little-endian
  // uint16, the byte order a Uint16Array reads on every common processor
  const levels = new Uint16Array(await response.arrayBuffer());
  return {
    stage1: levels.subarray(0, stage1Codes),
    stage2: levels.subarray(stage1Codes),
  };
}

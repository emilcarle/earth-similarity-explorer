import { fetchPixelClasses, type PixelClass } from "../data/api";
import { getLitShare, getSimilarityPosition } from "../data/slider";
import { AREA_ID, MAX_CACHED_PIXEL_INFOS } from "../settings";
import { text } from "../theme/text";
import { describeError, store, type TooltipContent } from "./store";

// A pixel's tooltip shows what the overlay is about. Some overlays ask the API for the
// pixel's classes, whose answers are kept, and a request still on its way stops when the
// pointer moves on.

/** A pixel under the pointer, as a code tile or a cloud point holds it, with its similarity to the latest search (null without one). */
export type HoveredPixel = {
  packedId: number;
  stage1Code: number;
  stage2Code: number;
  inverseLengthByte: number;
  similarity: number | null;
};

// The API's answers by pixel, the least recently asked first (a Map keeps insertion order)
const answers = new Map<string, PixelClass[]>();
let request: AbortController | null = null;

/** Return a pixel's classes, from the kept answers or from the API. */
async function getPixelClasses(
  pixel: HoveredPixel,
  signal: AbortSignal,
): Promise<PixelClass[]> {
  const key = `${pixel.packedId}:${pixel.inverseLengthByte}`;
  const kept = answers.get(key);
  if (kept) {
    // Move the answer to the end, the most recently asked
    answers.delete(key);
    answers.set(key, kept);
    return kept;
  }
  const classes = await fetchPixelClasses(
    AREA_ID,
    pixel.packedId,
    pixel.inverseLengthByte,
    signal,
  );
  answers.set(key, classes);
  // Forget the least recently asked answer beyond the limit
  if (answers.size > MAX_CACHED_PIXEL_INFOS) {
    answers.delete(answers.keys().next().value ?? key);
  }
  return classes;
}

/** Show the tooltip of a pixel at a place on the screen, with what the overlay is about. */
export async function showPixelTooltip(
  x: number,
  y: number,
  pixel: HoveredPixel,
): Promise<void> {
  hideTooltip();
  const { overlay, search, activeClasses } = store.getState();
  const show = (content: TooltipContent) =>
    store.setState({ tooltip: { x, y, content } });
  if (overlay === "codes") {
    show({ kind: "codes", ...pixel });
    return;
  }
  if (overlay === "selection" || overlay === "similarity") {
    if (!search || pixel.similarity === null) {
      show({ kind: "message", text: text.tooltip.noSearch });
      return;
    }
    // The pixel's similarity on the slider's scale, and the share of the area at least as
    // similar, which ranks it
    const position = getSimilarityPosition(pixel.similarity, search.slider);
    show(
      overlay === "selection"
        ? {
            kind: "rank",
            position,
            share: getLitShare(position, search.slider),
          }
        : { kind: "similarity", position },
    );
    return;
  }
  // The other overlays show the pixel's active classes, most probable first
  const controller = new AbortController();
  request = controller;
  show({ kind: "loading" });
  try {
    const active = new Set(activeClasses);
    const classes = (await getPixelClasses(pixel, controller.signal)).filter(
      (pixelClass) => active.has(pixelClass.key),
    );
    if (request !== controller) {
      return;
    }
    show(
      overlay === "trueColour"
        ? { kind: "classes", classes }
        : { kind: "class", pixelClass: classes[0] ?? null },
    );
  } catch (error) {
    if (request === controller && !controller.signal.aborted) {
      show({ kind: "message", text: describeError(error) });
    }
  }
}

/** Hide the tooltip, and stop its request if it is still on its way. */
export function hideTooltip(): void {
  request?.abort();
  request = null;
  if (store.getState().tooltip) {
    store.setState({ tooltip: null });
  }
}

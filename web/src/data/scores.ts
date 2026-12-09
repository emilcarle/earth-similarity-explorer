import { NO_CODE_ID, SCORE_LEVEL_MAX } from "../settings";
import type { ReleaseMetadata } from "./release";

// A pixel's similarity to a search is the sum of the scores of its two codes times its
// inverse length. The API sends each code's score as a 16-bit level, and a code tile holds
// each pixel's packed ID in its red, green and blue bytes and its inverse length in its
// alpha byte. The GPU decodes them by the same rules in its shaders.

/** The scores of one search, one 16-bit level per code in ID order, for each stage. */
export type Scores = {
  stage1: Uint16Array;
  stage2: Uint16Array;
};

/** Return a score from its level, from minus to plus the stage's score bound. */
export function decodeScore(level: number, bound: number): number {
  return (level / SCORE_LEVEL_MAX) * 2 * bound - bound;
}

/** Return the packed ID of the pixel at an index of a code tile's RGBA bytes, with R holding the high byte. */
export function readPackedId(rgba: ArrayLike<number>, pixel: number): number {
  return (
    (rgba[4 * pixel] << 16) | (rgba[4 * pixel + 1] << 8) | rgba[4 * pixel + 2]
  );
}

/** Return whether a packed ID belongs to a pixel of the area. */
export function isAreaPixel(packedId: number): boolean {
  return packedId !== NO_CODE_ID;
}

/** Return the stage-1 code (high bits) and the stage-2 code (low bits) of a packed ID. */
export function splitPackedId(
  packedId: number,
  metadata: ReleaseMetadata,
): [number, number] {
  return [
    packedId >> metadata.stage2_bits,
    packedId & ((1 << metadata.stage2_bits) - 1),
  ];
}

/** Return the inverse length that an alpha byte stands for on the release's range. */
export function decodeInverseLength(
  byte: number,
  metadata: ReleaseMetadata,
): number {
  return (
    metadata.inverse_length_min +
    (byte / 255) * (metadata.inverse_length_max - metadata.inverse_length_min)
  );
}

/** Return the alpha byte nearest to an inverse length. */
export function encodeInverseLength(
  inverseLength: number,
  metadata: ReleaseMetadata,
): number {
  return Math.round(
    ((inverseLength - metadata.inverse_length_min) /
      (metadata.inverse_length_max - metadata.inverse_length_min)) *
      255,
  );
}

/** Return a pixel's similarity to a search from its codes and its inverse length. */
export function getSimilarity(
  stage1Code: number,
  stage2Code: number,
  inverseLength: number,
  scores: Scores,
  metadata: ReleaseMetadata,
): number {
  return (
    (decodeScore(scores.stage1[stage1Code], metadata.stage1_score_bound) +
      decodeScore(scores.stage2[stage2Code], metadata.stage2_score_bound)) *
    inverseLength
  );
}

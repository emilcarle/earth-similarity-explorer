import { expect, test } from "vitest";
import { readSearchResult } from "../src/api";
import type { ReleaseMetadata } from "../src/release";
import { SLIDER_BREAKS_HEADER, SLIDER_SHARE_POSITIONS } from "../src/settings";

// HELPER FUNCTIONS

/** Return the body of a search response for 3 stage-1 and 2 stage-2 codes, the scores 1 to 5 and then a table that counts up in halves. */
function buildBody(): Uint8Array<ArrayBuffer> {
  const levels = Uint16Array.from([1, 2, 3, 4, 5]);
  const table = Float32Array.from(
    { length: 2 * SLIDER_SHARE_POSITIONS },
    (_, i) => i / 2,
  );
  const body = new Uint8Array(levels.byteLength + table.byteLength);
  body.set(new Uint8Array(levels.buffer), 0);
  body.set(new Uint8Array(table.buffer), levels.byteLength);
  return body;
}

const release = { stage1_codes: 3, stage2_codes: 2 } as ReleaseMetadata;

// TESTS

test("a search response splits into each stage's scores and the slider's thresholds and shares", async () => {
  // The 10 bytes of scores put the table at an offset that a Float32Array can't start at
  const body = buildBody();

  const result = await readSearchResult(new Response(body), release);

  expect([...result.scores.stage1]).toEqual([1, 2, 3]);
  expect([...result.scores.stage2]).toEqual([4, 5]);
  expect(result.slider.thresholds[1]).toBe(0.5);
  expect(result.slider.shares[0]).toBe(SLIDER_SHARE_POSITIONS / 2);
  // An answer with a different number of positions is refused
  await expect(
    readSearchResult(new Response(body.subarray(4)), release),
  ).rejects.toThrow();
});

test.each([
  ["63,169", [63, 169]],
  ["", []],
])(
  "the natural breaks %j are read from the response's header as %j",
  async (header, breaks) => {
    const response = new Response(buildBody(), {
      headers: { [SLIDER_BREAKS_HEADER]: header },
    });

    const result = await readSearchResult(response, release);

    expect(result.slider.breaks).toEqual(breaks);
  },
);

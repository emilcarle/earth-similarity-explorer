import { expect, test } from "vitest";
import { readCloudResult, readSearchResult } from "../src/api";
import type { ReleaseMetadata } from "../src/release";
import {
  CLOUD_CENTRE_HEADER,
  CLOUD_EXPLAINED_VARIANCE_HEADER,
  CLOUD_SIMILARITY_UNIT_HEADER,
  SELECTION_ALPHA_HEADER,
  SELECTION_PARTS_HEADER,
  SLIDER_MARKS_HEADER,
  SLIDER_POSITIONS,
} from "../src/settings";

function buildBody(): Uint8Array<ArrayBuffer> {
  const levels = Uint16Array.from([1, 2, 3, 4, 5]);
  const table = Float32Array.from(
    { length: 2 * SLIDER_POSITIONS },
    (_, i) => i / 2,
  );
  const body = new Uint8Array(levels.byteLength + table.byteLength);
  body.set(new Uint8Array(levels.buffer), 0);
  body.set(new Uint8Array(table.buffer), levels.byteLength);
  return body;
}

const release = { stage1_codes: 3, stage2_codes: 2 } as ReleaseMetadata;

test("a search response splits into each stage's scores and the slider's thresholds and shares", async () => {
  const body = buildBody();

  const result = await readSearchResult(new Response(body), release);

  expect([...result.scores.stage1]).toEqual([1, 2, 3]);
  expect([...result.scores.stage2]).toEqual([4, 5]);
  expect(result.table.thresholds[1]).toBe(0.5);
  expect(result.table.shares[0]).toBe(SLIDER_POSITIONS / 2);
  await expect(
    readSearchResult(new Response(body.subarray(4)), release),
  ).rejects.toThrow();
});

test.each([
  [
    '[{"key":"water","position":63,"f1":0.912}]',
    [{ key: "water", position: 63, f1: 0.912 }],
  ],
  ["[]", []],
])(
  "the class marks %s are read from the response's header as %j",
  async (header, marks) => {
    const response = new Response(buildBody(), {
      headers: { [SLIDER_MARKS_HEADER]: header },
    });

    const result = await readSearchResult(response, release);

    expect(result.table.marks).toEqual(marks);
  },
);

test("a search response names each part's pixels and weight by kind, and the signature's alpha", async () => {
  const response = new Response(buildBody(), {
    headers: {
      [SELECTION_PARTS_HEADER]:
        '{"cells":[{"pixels":1,"weight":0.5}],"polygons":[],"similar":[],"classes":[{"pixels":800,"weight":0.5}]}',
      [SELECTION_ALPHA_HEADER]: "0.09486832980505139",
    },
  });

  const result = await readSearchResult(response, release);

  expect(result.parts.cells).toEqual([{ pixels: 1, weight: 0.5 }]);
  expect(result.parts.polygons).toEqual([]);
  expect(result.parts.classes).toEqual([{ pixels: 800, weight: 0.5 }]);
  expect(result.alpha).toBe(0.09486832980505139);
});

test.each([
  ["with a query", "0.5", 0.5],
  ["without a query", null, null],
])(
  "a cloud response %s gives three positions per code, its centre, explained variance, similarity unit and classes",
  async (_, unitHeader, similarityUnit) => {
    const positions = Float32Array.from({ length: 15 }, (_, i) => i / 4);
    const classes = [{ key: "set:1", share: 0.4, position: [0.1, -0.2, 0] }];
    const body = new Blob([positions, JSON.stringify(classes)]);
    const headers: Record<string, string> = {
      [CLOUD_CENTRE_HEADER]: "0.25,-0.5,0",
      [CLOUD_EXPLAINED_VARIANCE_HEADER]: "0.2998,0.1355,0.0989",
    };
    if (unitHeader !== null) {
      headers[CLOUD_SIMILARITY_UNIT_HEADER] = unitHeader;
    }
    const response = new Response(body, { headers });

    const result = await readCloudResult(response, release);

    expect([...result.positions]).toEqual([...positions]);
    expect(result.centre).toEqual([0.25, -0.5, 0]);
    expect(result.explainedVariance).toEqual([0.2998, 0.1355, 0.0989]);
    expect(result.similarityUnit).toBe(similarityUnit);
    expect(result.classes).toEqual(classes);
    await expect(
      readCloudResult(new Response(positions.subarray(3)), release),
    ).rejects.toThrow();
  },
);

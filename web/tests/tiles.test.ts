import { luma } from "@luma.gl/core";
import { webgl2Adapter } from "@luma.gl/webgl";
import { encode } from "fast-png";
import { expect, test } from "vitest";
import type { ReleaseMetadata } from "../src/release";
import { SCORE_LEVEL_MAX } from "../src/settings";
import {
  createTileTexture,
  decodeCodeTile,
  findHighlightedPixels,
} from "../src/tiles";

function encodeTile(
  width: number,
  height: number,
  rgba: Uint8Array,
): ArrayBuffer {
  const png = encode({ width, height, data: rgba, channels: 4, depth: 8 });
  return png.slice().buffer;
}

test("a code tile reaches the GPU byte for byte, whatever its alpha byte", async () => {
  const width = 256;
  const height = 16;
  const rgba = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const column = pixel % width;
    rgba.set(
      column === 0
        ? [255, 255, 255, 0]
        : [(pixel * 7) % 256, (pixel * 13) % 256, (pixel * 29) % 256, column],
      pixel * 4,
    );
  }
  const device = await luma.createDevice({
    type: "webgl",
    adapters: [webgl2Adapter],
    createCanvasContext: true,
  });

  const texture = createTileTexture(
    device,
    decodeCodeTile(encodeTile(width, height, rgba)),
  );

  const read = texture.readDataSyncWebGL();
  const onGpu = ArrayBuffer.isView(read)
    ? new Uint8Array(read.buffer, read.byteOffset, read.byteLength)
    : new Uint8Array(read);
  expect(onGpu).toEqual(rgba);
  device.destroy();
});

test("a decoded code tile marks the pixels of the area, whatever their alpha byte", () => {
  const packedIds = [0, 293 * 32 + 21, 2 ** 24 - 2, 2 ** 24 - 1];
  const rgba = new Uint8Array(
    packedIds.flatMap((id, i) => [
      id >> 16,
      (id >> 8) & 255,
      id & 255,
      i === 3 ? 0 : 10,
    ]),
  );

  const decoded = decodeCodeTile(encodeTile(2, 2, rgba));

  expect([...decoded.area]).toEqual([1, 1, 1, 0]);
  expect(decoded.rgba).toEqual(rgba);
});

test("a pixel of the area is highlighted when any part's similarity reaches its threshold", () => {
  const metadata = {
    stage2_bits: 1,
    stage1_score_bound: 1,
    stage2_score_bound: 1,
    inverse_length_min: 1,
    inverse_length_max: 1,
  } as ReleaseMetadata;
  const packedIds = [0 * 2, 1 * 2, 2 * 2, 2 ** 24 - 1];
  const rgba = new Uint8Array(
    packedIds.flatMap((id) => [id >> 16, (id >> 8) & 255, id & 255, 255]),
  );
  const half = SCORE_LEVEL_MAX / 2;
  const part = (stage1: number[], threshold: number) => ({
    scores: {
      stage1: Uint16Array.from(stage1),
      stage2: Uint16Array.from([half, half]),
    },
    threshold,
  });

  const highlighted = findHighlightedPixels(
    encodeTile(2, 2, rgba),
    [part([SCORE_LEVEL_MAX, 0, 0], 0.5), part([0, 0, SCORE_LEVEL_MAX], 0.5)],
    metadata,
  );

  expect([...highlighted]).toEqual([1, 0, 1, 0]);
});

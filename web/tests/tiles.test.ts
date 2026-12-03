import { luma } from "@luma.gl/core";
import { webgl2Adapter } from "@luma.gl/webgl";
import { encode } from "fast-png";
import { expect, test } from "vitest";
import { createTileTexture, readCodePair } from "../src/tiles";

// HELPER FUNCTIONS

/** Encode RGBA pixels as a PNG, as the release stage writes code tiles. */
function encodeTile(
  width: number,
  height: number,
  rgba: Uint8Array,
): ArrayBuffer {
  const png = encode({ width, height, data: rgba, channels: 4, depth: 8 });
  return png.slice().buffer;
}

// TESTS

test("a code tile reaches the GPU byte for byte, whatever its alpha byte", async () => {
  // 256 × 16 pixels with varied codes and every alpha byte from 0 to 255 in each row,
  // and the outside marker (255, 255, 255, alpha 0) in the first column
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
  // WebGL needs a canvas to draw into, even when nothing is drawn
  const device = await luma.createDevice({
    type: "webgl",
    adapters: [webgl2Adapter],
    createCanvasContext: true,
  });

  const texture = await createTileTexture(
    device,
    encodeTile(width, height, rgba),
  );

  // Read the texture back from the GPU, row by row from the top as in the PNG
  // luma.gl may return the bytes as a buffer or as a view on part of one
  const read = texture.readDataSyncWebGL();
  const onGpu = ArrayBuffer.isView(read)
    ? new Uint8Array(read.buffer, read.byteOffset, read.byteLength)
    : new Uint8Array(read);
  expect(onGpu).toEqual(rgba);
  device.destroy();
});

test.each([
  // Stage-1 code 293 and stage-2 code 21 with 5 stage-2 bits pack into 293 × 32 + 21
  { x: 0, y: 0, expected: [293, 21] },
  // The smallest and the largest pair below the outside marker
  { x: 1, y: 0, expected: [0, 0] },
  { x: 0, y: 1, expected: [524_287, 30] },
  // The outside marker
  { x: 1, y: 1, expected: null },
])(
  "the clicked pixel ($x, $y) gives its code pair, or null outside the area",
  ({ x, y, expected }) => {
    // A 2 × 2 tile whose packed IDs are big-endian in R, G and B, and alpha bytes that
    // would change the codes if the decoding multiplied by them
    const packedIds = [293 * 32 + 21, 0, 2 ** 24 - 2, 2 ** 24 - 1];
    const rgba = new Uint8Array(
      packedIds.flatMap((id, i) => [
        id >> 16,
        (id >> 8) & 255,
        id & 255,
        i === 3 ? 0 : 10,
      ]),
    );

    expect(readCodePair(encodeTile(2, 2, rgba), x, y, 5)).toEqual(expected);
  },
);

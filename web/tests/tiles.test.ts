import { luma } from "@luma.gl/core";
import { webgl2Adapter } from "@luma.gl/webgl";
import { encode } from "fast-png";
import { expect, test } from "vitest";
import {
  buildMarginArea,
  createTileTexture,
  decodeCodeTile,
} from "../src/tiles";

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

  const texture = createTileTexture(
    device,
    decodeCodeTile(encodeTile(width, height, rgba)),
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

test("a decoded code tile marks the pixels of the area, whatever their alpha byte", () => {
  // A 2 × 2 tile whose packed IDs are big-endian in R, G and B (the smallest, a middle
  // and the largest ID below the outside marker, then the marker), with alpha bytes that
  // would change the codes if the decoding multiplied by them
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

test("a margin of one pixel takes the area of the loaded neighbours and is empty beside the others", () => {
  // A 2 × 2 tile wholly in the area, and its right neighbour with the area in its top-right
  // and bottom-left pixels. The other neighbours are not loaded.
  const centre = new Uint8Array([1, 1, 1, 1]);
  const right = new Uint8Array([0, 1, 1, 0]);
  const neighbourAreas = [
    [null, null, null],
    [null, centre, right],
    [null, null, null],
  ];

  const marginArea = buildMarginArea(2, 1, neighbourAreas);

  // 4 × 4 pixels, the tile in the middle and the right neighbour's left column on the right
  expect([...marginArea]).toEqual([
    0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0,
  ]);
});

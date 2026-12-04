import { luma } from "@luma.gl/core";
import {
  type WEBGLTexture,
  type WebGLDevice,
  webgl2Adapter,
} from "@luma.gl/webgl";
import { expect, test } from "vitest";
import { createPositionTexture } from "../src/cloud";

// TESTS

test("each code's three half-float positions reach the GPU in a texel of their own, in code order", async () => {
  // Two codes at (1, −1, 0.5) and (0.5, 0, 1), as the raw bits of 16-bit floats
  const one = 0x3c00;
  const minusOne = 0xbc00;
  const half = 0x3800;
  const positions = Uint16Array.from([one, minusOne, half, half, 0, one]);
  // WebGL needs a canvas to draw into, even when nothing is drawn
  const device = (await luma.createDevice({
    type: "webgl",
    adapters: [webgl2Adapter],
    createCanvasContext: true,
  })) as WebGLDevice;

  const texture = createPositionTexture(device, positions) as WEBGLTexture;

  // WebGL reads a half-float texture back only as 32-bit floats, from a framebuffer that
  // draws into it. Read the first two texels, four values each with the fourth unused.
  const gl = device.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture.handle,
    0,
  );
  const texels = new Float32Array(8);
  gl.readPixels(0, 0, 2, 1, gl.RGBA, gl.FLOAT, texels);
  expect([...texels]).toEqual([1, -1, 0.5, 0, 0.5, 0, 1, 0]);
  device.destroy();
});

import { luma } from "@luma.gl/core";
import {
  type WEBGLTexture,
  type WebGLDevice,
  webgl2Adapter,
} from "@luma.gl/webgl";
import { expect, test } from "vitest";
import { createPositionTexture } from "../src/scene/layers/cloud";

// TESTS

test("each code's three float32 positions reach the GPU in a texel of their own, in code order", async () => {
  // Two codes at (1, −1, 0.5) and (0.5, 0, 1.25)
  const positions = Float32Array.from([1, -1, 0.5, 0.5, 0, 1.25]);
  // WebGL needs a canvas to draw into, even when nothing is drawn
  const device = (await luma.createDevice({
    type: "webgl",
    adapters: [webgl2Adapter],
    createCanvasContext: true,
  })) as WebGLDevice;

  const texture = createPositionTexture(device, positions) as WEBGLTexture;

  // WebGL reads a texture back from a framebuffer that draws into it. Read the first two
  // texels, four values each with the fourth unused.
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
  expect([...texels]).toEqual([1, -1, 0.5, 0, 0.5, 0, 1.25, 0]);
  device.destroy();
});

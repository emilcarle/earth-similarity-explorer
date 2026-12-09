import type { Device, Texture } from "@luma.gl/core";
import type { Bounds } from "../data/geometry";
import type { Projection } from "../data/imagery";
import type { Release } from "../state/store";
import { createPositionTexture } from "./layers/cloud";
import {
  createClassTexture,
  createScoreTexture,
  createSelectionMask,
} from "./layers/codes";

// What the parts of the scene share: the release, the GPU's textures that fill empty slots,
// and the frame loop's hooks.

/** Textures that fill the GPU's slots until there is something to show. */
export type Placeholders = {
  // Scores of "no search yet", an empty selection mask, no classes and no cloud
  scores: Texture;
  mask: Texture;
  classes: Texture;
  positions: Texture;
  // An edge texture of one full pixel, which doesn't fade the map until the real one exists
  edge: Texture;
};

/** What every part of the scene can read and call. */
export type SceneContext = {
  release: Release;
  projection: Projection;
  // The code raster's extent, and the scene metres that a cloud position of 1 stands for
  rasterBounds: Bounds;
  cloudHalfWidth: number;
  // The GPU and its placeholders, once the GPU is ready
  device: Device | null;
  placeholders: Placeholders | null;
  // Free a texture once the layers drawn next no longer use it
  retire: (texture: Texture | null | undefined) => void;
  // Ask for the next frame, and keep frames coming until a time (seconds on the page's
  // clock), so fades run to their end
  animate: (until?: number) => void;
  onError: (error: unknown) => void;
};

/** Create the placeholder textures on a GPU that is ready. */
export function createPlaceholders(
  device: Device,
  context: SceneContext,
): Placeholders {
  const { metadata } = context.release;
  // One white texel, read through linear filtering like the real edge texture
  const edge = device.createTexture({
    format: "rgba8unorm",
    width: 1,
    height: 1,
    mipLevels: 1,
    data: new Uint8Array([255, 255, 255, 255]),
  });
  return {
    scores: createScoreTexture(device, {
      stage1: new Uint16Array(metadata.stage1_codes),
      stage2: new Uint16Array(metadata.stage2_codes),
    }),
    mask: createSelectionMask(device, new Uint8Array(1), 1, 1),
    classes: createClassTexture(device, new Uint8Array(2), 1, 1),
    positions: createPositionTexture(device, new Float32Array(3)),
    edge,
  };
}

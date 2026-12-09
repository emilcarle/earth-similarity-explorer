import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import type { Device, Texture } from "@luma.gl/core";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "../../data/release";
import type { Scores } from "../../data/scores";
import {
  CODE_TEXTURE_WIDTH,
  MAX_TILE_PIXELS_PER_AXIS,
  NO_CODE_ID,
  SCORE_LEVEL_MAX,
} from "../../settings";
import {
  BACKGROUND_COLOR,
  SELECTED_COLOR,
  SELECTED_GLOW_OPACITY,
  SELECTED_GLOW_PX,
  SELECTED_OPACITY,
} from "../../theme/colors";
import { type OverlayUniforms, overlayModule } from "../shaders/overlay";

// A layer extension adds GPU code to an existing deck.gl layer. This one makes a BitmapLayer
// of a code tile draw each pixel in the overlay's colours, lit where the search finds it
// similar. A new search's highlight fades in over the previous one, and a new overlay over
// the one before. Selected pixels show in white with a glow around them. The GPU reads the
// selection masks of the tile and of the eight tiles around it, so the glow of a selected
// pixel next to a tile's edge also shows on the tile beside it. Towards the area's edge
// the map fades softly into the background.

/** The extra props a layer with this extension takes. */
export type CodeExtensionProps = {
  // The release the tile belongs to, for its ID bits, score bounds and inverse lengths
  release: ReleaseMetadata | null;
  // The scores of every code, from createScoreTexture, for the latest search and for the
  // search before it
  scoreTexture: Texture | null;
  previousScoreTexture: Texture | null;
  // Similarity at or above which a pixel is lit, for the latest search and for the search
  // before it, whether each has scored the codes, and how far the latest highlight has
  // faded in over the previous one (0 to 1)
  threshold: number;
  previousThreshold: number;
  searched: boolean;
  previousSearched: boolean;
  fade: number;
  // Which pixels are selected, from createSelectionMask, for the tile of this layer's
  // texture and the eight tiles around it, row by row from the north-west one (so the
  // tile's own is the fifth). Null for a tile without a mask.
  selectionMasks: (Texture | null)[];
  // A texture of one empty pixel, bound in place of a missing selection mask, since the
  // GPU needs a texture in every slot
  emptyMask: Texture | null;
  // Each pixel's most probable class, from createClassTexture, or null while unknown, with
  // a texture of one empty pixel to bind in its place
  classTexture: Texture | null;
  emptyClasses: Texture | null;
  // The blurred area mask that fades the map towards the area's edge, and where the
  // layer's square lies in it (its top-left corner and its size as shares of the raster)
  edgeTexture: Texture | null;
  rasterOffset: [number, number];
  rasterScale: [number, number];
  // Opacity of what the layer shows of the area (0 to 1), which fades the map in and out,
  // and of the selection on top of that, which fades in when the tile's mask arrives.
  // The cover outside the area stays opaque, so the imagery there never shows.
  contentOpacity: number;
  selectionOpacity: number;
  // The overlay module's values, the same for every tile and for the cloud
  overlayProps: OverlayUniforms | null;
  // The part of the tile's texture the layer shows, as its top-left corner and its width,
  // both as a share of the texture. A loaded tile shows all of it, a stand-in only the
  // part that the missing tile covers.
  textureOffset?: [number, number];
  textureScale?: number;
};

type Vec4 = [number, number, number, number];
// Values the GPU code reads. Uniforms are single values, bindings are textures.
type CodeUniforms = {
  backgroundColor: Vec4;
  textureOffset: [number, number];
  rasterOffset: [number, number];
  rasterScale: [number, number];
  textureScale: number;
  threshold: number;
  previousThreshold: number;
  fade: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  inverseLengthMin: number;
  inverseLengthMax: number;
  stage1Count: number;
  stage2Bits: number;
  searched: number;
  previousSearched: number;
  masked: number;
  contentOpacity: number;
  selectionOpacity: number;
};
type CodeBindings = {
  codes_tileTexture: Texture;
  codes_scores: Texture;
  codes_previousScores: Texture;
  codes_classTexture: Texture;
  codes_edgeTexture: Texture;
  codes_mask0: Texture;
  codes_mask1: Texture;
  codes_mask2: Texture;
  codes_mask3: Texture;
  codes_mask4: Texture;
  codes_mask5: Texture;
  codes_mask6: Texture;
  codes_mask7: Texture;
  codes_mask8: Texture;
};

/** Write a colour from 0 to 255 as a GLSL vec3 from 0 to 1. */
function toGlslColor(color: [number, number, number]): string {
  return `vec3(${color.map((channel) => (channel / 255).toFixed(4)).join(", ")})`;
}

// GPU code (GLSL) shared by the whole fragment shader. The order of the values in the
// uniform block must match uniformTypes below.
const fs = /* glsl */ `\
layout(std140) uniform codesUniforms {
  vec4 backgroundColor;
  vec2 textureOffset;
  vec2 rasterOffset;
  vec2 rasterScale;
  float textureScale;
  float threshold;
  float previousThreshold;
  float fade;
  float stage1ScoreBound;
  float stage2ScoreBound;
  float inverseLengthMin;
  float inverseLengthMax;
  int stage1Count;
  int stage2Bits;
  int searched;
  int previousSearched;
  int masked;
  float contentOpacity;
  float selectionOpacity;
} codes;

// The tile again, in a binding of its own, since the layer's own binding is declared
// after this module
uniform sampler2D codes_tileTexture;
uniform sampler2D codes_classTexture;
uniform sampler2D codes_edgeTexture;
// Integer textures have no default precision in a fragment shader.
// The selection masks of the tile and of the eight tiles around it, row by row from the
// north-west one
uniform highp usampler2D codes_mask0;
uniform highp usampler2D codes_mask1;
uniform highp usampler2D codes_mask2;
uniform highp usampler2D codes_mask3;
uniform highp usampler2D codes_mask4;
uniform highp usampler2D codes_mask5;
uniform highp usampler2D codes_mask6;
uniform highp usampler2D codes_mask7;
uniform highp usampler2D codes_mask8;
uniform highp usampler2D codes_scores;
uniform highp usampler2D codes_previousScores;

// The score of the code at an index of the score texture, which sits at column index %
// width and row index / width. The level (0 to SCORE_LEVEL_MAX) is decoded onto minus to
// plus the stage's score bound.
float codes_score(highp usampler2D scores, int index, float bound) {
  uint level = texelFetch(scores, ivec2(index % ${CODE_TEXTURE_WIDTH}, index / ${CODE_TEXTURE_WIDTH}), 0).r;
  return float(level) / ${SCORE_LEVEL_MAX}.0 * 2.0 * bound - bound;
}

// The packed ID of a tile pixel (R holds the high byte and B the low byte). texelFetch
// reads exactly one pixel, so neighbouring codes are never blended.
int codes_id(ivec2 pixel) {
  ivec3 rgb = ivec3(round(texelFetch(codes_tileTexture, pixel, 0).rgb * 255.0));
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b;
}

// The similarity of a pixel of the area to one search's query. Add the pixel's two scores
// (the stage-2 codes follow the stage-1 codes in the texture) and multiply by its inverse
// length (the alpha byte on the release's range).
float codes_similarity(ivec2 pixel, int id, highp usampler2D scores) {
  float inverseLength = mix(
    codes.inverseLengthMin,
    codes.inverseLengthMax,
    texelFetch(codes_tileTexture, pixel, 0).a
  );
  return (
    codes_score(scores, id >> codes.stage2Bits, codes.stage1ScoreBound)
    + codes_score(scores, codes.stage1Count + (id & ((1 << codes.stage2Bits) - 1)), codes.stage2ScoreBound)
  ) * inverseLength;
}

// Whether a pixel is selected in a mask. The empty mask of one pixel stands in for a
// tile without a mask, whose pixels are not selected.
bool codes_readMask(highp usampler2D mask, ivec2 pixel) {
  return textureSize(mask, 0).x > 1 && texelFetch(mask, pixel, 0).r == 1u;
}

// Whether a tile pixel is selected. A pixel beyond the tile's edges lies on the tile
// beside it (one tile away at most), whose mask holds it at the same place less a tile's
// width or height.
bool codes_isSelected(ivec2 pixel, ivec2 size) {
  ivec2 side = ivec2(floor(vec2(pixel) / vec2(size)));
  if (any(lessThan(side, ivec2(-1))) || any(greaterThan(side, ivec2(1)))) {
    return false;
  }
  ivec2 inside = pixel - side * size;
  switch ((side.y + 1) * 3 + side.x + 1) {
    case 0: return codes_readMask(codes_mask0, inside);
    case 1: return codes_readMask(codes_mask1, inside);
    case 2: return codes_readMask(codes_mask2, inside);
    case 3: return codes_readMask(codes_mask3, inside);
    case 4: return codes_readMask(codes_mask4, inside);
    case 5: return codes_readMask(codes_mask5, inside);
    case 6: return codes_readMask(codes_mask6, inside);
    case 7: return codes_readMask(codes_mask7, inside);
    default: return codes_readMask(codes_mask8, inside);
  }
}
`;

const codesModule = {
  name: "codes",
  fs,
  dependencies: [overlayModule],
  inject: {
    // Runs for every screen pixel just before its colour is written
    "fs:DECKGL_FILTER_COLOR": /* glsl */ `
      // Find the tile pixels whose centres lie in this screen pixel, from first to last
      // in each direction (fwidth gives the screen pixel's width in tile pixels), within
      // the part of the tile the layer shows
      ivec2 size = textureSize(codes_tileTexture, 0);
      vec2 position = (codes.textureOffset + geometry.uv * codes.textureScale) * vec2(size);
      vec2 footprint = fwidth(position);
      // One screen pixel to the right and one screen pixel up, in tile pixels
      vec2 screenRight = dFdx(position);
      vec2 screenUp = dFdy(position);
      ivec2 first = ivec2(ceil(position - 0.5 * footprint - 0.5));
      ivec2 last = ivec2(floor(position + 0.5 * footprint - 0.5));
      // Zoomed in, a screen pixel may hold no tile pixel centre, so it shows the tile
      // pixel under it
      ivec2 under = clamp(ivec2(floor(position)), ivec2(0), size - 1);
      if (last.x < first.x) {
        first.x = under.x;
        last.x = under.x;
      }
      if (last.y < first.y) {
        first.y = under.y;
        last.y = under.y;
      }
      first = clamp(first, ivec2(0), size - 1);
      last = clamp(last, ivec2(0), size - 1);
      // Go through these tile pixels. The screen pixel shows the area when any of them
      // belongs to it, is lit when any of them is lit (so a small feature stays visible when
      // zoomed out) and takes the highest similarity for the ramp. The first pixel of the
      // area sets the colours that belong to one pixel (its code pair and class).
      bool inArea = false;
      bool lit = false;
      bool previousLit = false;
      float similarity = -1e9;
      float previousSimilarity = -1e9;
      bool selectedInside = false;
      int areaId = 0;
      ivec2 areaPixel = under;
      for (int dy = 0; dy < ${MAX_TILE_PIXELS_PER_AXIS}; dy++) {
        for (int dx = 0; dx < ${MAX_TILE_PIXELS_PER_AXIS}; dx++) {
          ivec2 pixel = first + ivec2(dx, dy);
          if (pixel.x > last.x || pixel.y > last.y) {
            continue;
          }
          int id = codes_id(pixel);
          if (id == ${NO_CODE_ID}) {
            continue;
          }
          if (!inArea) {
            areaId = id;
            areaPixel = pixel;
          }
          inArea = true;
          if (codes.masked == 1 && codes_isSelected(pixel, size)) {
            selectedInside = true;
          }
          if (codes.searched == 1) {
            float pixelSimilarity = codes_similarity(pixel, id, codes_scores);
            similarity = max(similarity, pixelSimilarity);
            lit = lit || pixelSimilarity >= codes.threshold;
          }
          if (codes.previousSearched == 1 && codes.fade < 1.0) {
            float pixelSimilarity = codes_similarity(pixel, id, codes_previousScores);
            previousSimilarity = max(previousSimilarity, pixelSimilarity);
            previousLit = previousLit || pixelSimilarity >= codes.previousThreshold;
          }
        }
      }
      // Pixels outside the area cover the imagery in the page's background colour, which
      // stays opaque while the map fades
      if (!inArea) {
        color = codes.backgroundColor;
        return;
      }
      // The class texture holds the place of the class's colour plus 1 and its probability
      vec2 classInfo = texelFetch(codes_classTexture, min(areaPixel, textureSize(codes_classTexture, 0) - 1), 0).rg;
      float classColor = classInfo.r * 255.0;
      float probability = classInfo.g;
      // Paint the overlay and its highlight, crossfading from the previous search to the
      // latest, and from the previous overlay to the current one
      vec4 painted = overlay_layer(overlay.overlay, lit, similarity, codes.searched == 1, areaId, classColor, probability);
      if (codes.fade < 1.0) {
        painted = overlay_mix(
          overlay_layer(overlay.overlay, previousLit, previousSimilarity, codes.previousSearched == 1, areaId, classColor, probability),
          painted,
          codes.fade
        );
      }
      if (overlay.overlayFade < 1.0) {
        painted = overlay_mix(
          overlay_layer(overlay.previousOverlay, lit, similarity, codes.searched == 1, areaId, classColor, probability),
          painted,
          overlay.overlayFade
        );
      }
      painted.a *= codes.contentOpacity;
      // Fade softly into the background towards the area's edge
      vec2 rasterUv = codes.rasterOffset + geometry.uv * codes.rasterScale;
      float edge = smoothstep(0.35, 0.95, texture(codes_edgeTexture, rasterUv).r);
      painted = overlay_over(vec4(codes.backgroundColor.rgb, 1.0 - edge), painted);
      vec4 selectionColor = vec4(0.0);
      if (selectedInside) {
        selectionColor = vec4(${toGlslColor(SELECTED_COLOR)}, ${SELECTED_OPACITY.toFixed(3)});
      } else if (codes.masked == 1) {
        // Light the map around selected pixels as a glow, fading with the distance in
        // screen pixels. The search runs outward in rings of eight directions, 45 degrees
        // apart, and stops at the first ring that meets a selected pixel.
        const vec2 directions[8] = vec2[8](
          vec2(1.0, 0.0), vec2(0.7071, 0.7071), vec2(0.0, 1.0), vec2(-0.7071, 0.7071),
          vec2(-1.0, 0.0), vec2(-0.7071, -0.7071), vec2(0.0, -1.0), vec2(0.7071, -0.7071)
        );
        float glow = 0.0;
        for (int step = 1; step <= ${SELECTED_GLOW_PX} && glow == 0.0; step++) {
          for (int direction = 0; direction < 8; direction++) {
            vec2 offset = (screenRight * directions[direction].x + screenUp * directions[direction].y) * float(step);
            if (codes_isSelected(ivec2(floor(position + offset)), size)) {
              glow = 1.0 - float(step - 1) / ${SELECTED_GLOW_PX}.0;
            }
          }
        }
        selectionColor = vec4(${toGlslColor(SELECTED_COLOR)}, glow * glow * ${SELECTED_GLOW_OPACITY.toFixed(3)});
      }
      selectionColor.a *= codes.contentOpacity * codes.selectionOpacity;
      // The selection lies over the overlay and its highlight
      color = overlay_over(selectionColor, painted);
    `,
  },
  uniformTypes: {
    backgroundColor: "vec4<f32>",
    textureOffset: "vec2<f32>",
    rasterOffset: "vec2<f32>",
    rasterScale: "vec2<f32>",
    textureScale: "f32",
    threshold: "f32",
    previousThreshold: "f32",
    fade: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    inverseLengthMin: "f32",
    inverseLengthMax: "f32",
    stage1Count: "i32",
    stage2Bits: "i32",
    searched: "i32",
    previousSearched: "i32",
    masked: "i32",
    contentOpacity: "f32",
    selectionOpacity: "f32",
  },
  getUniforms: (props?: Partial<CodeUniforms & CodeBindings>) => props ?? {},
} as const satisfies ShaderModule<
  CodeUniforms & CodeBindings,
  CodeUniforms,
  CodeBindings
>;

/** Colours a BitmapLayer of a code tile by the overlay and the latest search, on the GPU. */
export class CodeExtension extends LayerExtension {
  static extensionName = "CodeExtension";
  static defaultProps = {
    release: null,
    scoreTexture: null,
    previousScoreTexture: null,
    threshold: Number.POSITIVE_INFINITY,
    previousThreshold: Number.POSITIVE_INFINITY,
    searched: false,
    previousSearched: false,
    fade: 1,
    selectionMasks: [],
    emptyMask: null,
    classTexture: null,
    emptyClasses: null,
    edgeTexture: null,
    rasterOffset: [0, 0],
    rasterScale: [1, 1],
    contentOpacity: 1,
    selectionOpacity: 1,
    overlayProps: null,
    textureOffset: [0, 0],
    textureScale: 1,
  };

  /** Add the codes module, and the overlay module it uses, to the layer's shaders. */
  getShaders() {
    return { modules: [overlayModule, codesModule] };
  }

  /** Hand the tile, the scores, the thresholds, the selection and the overlay to the GPU before each draw. */
  draw(this: Layer<CodeExtensionProps & { image: Texture }>) {
    const props = this.props;
    const {
      release,
      scoreTexture,
      emptyMask,
      emptyClasses,
      edgeTexture,
      overlayProps,
    } = props;
    if (
      !release ||
      !scoreTexture ||
      !emptyMask ||
      !emptyClasses ||
      !edgeTexture ||
      !overlayProps
    ) {
      return;
    }
    // The nine slots of the masks, with the empty mask where a tile has none
    const masks = Array.from(
      { length: 9 },
      (_, i) => props.selectionMasks[i] ?? emptyMask,
    );
    this.setShaderModuleProps({
      overlay: overlayProps,
      codes: {
        codes_tileTexture: props.image,
        codes_scores: scoreTexture,
        // Without a previous search the latest scores fill its slot
        codes_previousScores: props.previousScoreTexture ?? scoreTexture,
        codes_classTexture: props.classTexture ?? emptyClasses,
        codes_edgeTexture: edgeTexture,
        codes_mask0: masks[0],
        codes_mask1: masks[1],
        codes_mask2: masks[2],
        codes_mask3: masks[3],
        codes_mask4: masks[4],
        codes_mask5: masks[5],
        codes_mask6: masks[6],
        codes_mask7: masks[7],
        codes_mask8: masks[8],
        threshold: props.threshold,
        previousThreshold: props.previousThreshold,
        fade: props.fade,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        inverseLengthMin: release.inverse_length_min,
        inverseLengthMax: release.inverse_length_max,
        stage1Count: release.stage1_codes,
        stage2Bits: release.stage2_bits,
        searched: props.searched ? 1 : 0,
        previousSearched: props.previousSearched ? 1 : 0,
        masked: props.selectionMasks.some((mask) => mask !== null) ? 1 : 0,
        contentOpacity: props.contentOpacity,
        selectionOpacity: props.selectionOpacity,
        backgroundColor: [...BACKGROUND_COLOR.map((c) => c / 255), 1] as Vec4,
        textureOffset: props.textureOffset ?? [0, 0],
        rasterOffset: props.rasterOffset,
        rasterScale: props.rasterScale,
        textureScale: props.textureScale ?? 1,
      },
    });
  }
}

/** Put which pixels of a tile are selected (1 or 0, row by row from the top-left pixel) into a texture that the GPU reads pixel by pixel. */
export function createSelectionMask(
  device: Device,
  selected: Uint8Array,
  width: number,
  height: number,
): Texture {
  // One unsigned byte per texel (r8uint), without mipmaps or filtering, so each texel
  // stays one pixel
  const texture = device.createTexture({
    format: "r8uint",
    width,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(selected);
  return texture;
}

/** Put each pixel's most probable class (two bytes per pixel, row by row from the top-left pixel) into a texture that the GPU reads pixel by pixel. */
export function createClassTexture(
  device: Device,
  classes: Uint8Array,
  width: number,
  height: number,
): Texture {
  // Two bytes per texel read as 0 to 1 (rg8unorm), without mipmaps or filtering
  const texture = device.createTexture({
    format: "rg8unorm",
    width,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(classes);
  return texture;
}

/** Put a search's 16-bit score levels into a texture that the GPU can look up by code, the stage-1 codes first and the stage-2 codes after them. */
export function createScoreTexture(device: Device, scores: Scores): Texture {
  // Rows of CODE_TEXTURE_WIDTH codes, as many as needed, with the last row padded
  const count = scores.stage1.length + scores.stage2.length;
  const height = Math.ceil(count / CODE_TEXTURE_WIDTH);
  const data = new Uint16Array(CODE_TEXTURE_WIDTH * height);
  data.set(scores.stage1);
  data.set(scores.stage2, scores.stage1.length);
  // One unsigned 16-bit integer per texel (r16uint), no mipmaps and no filtering, which
  // integer textures don't allow
  const texture = device.createTexture({
    format: "r16uint",
    width: CODE_TEXTURE_WIDTH,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(data);
  return texture;
}

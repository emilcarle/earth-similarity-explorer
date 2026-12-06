import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import type { Device, Texture } from "@luma.gl/core";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "./release";
import {
  BACKGROUND_COLOR,
  CODE_TEXTURE_WIDTH,
  HEATMAP_OPACITY,
  HEATMAP_RAMP,
  HIGHLIGHT_OPACITY,
  MAX_TILE_PIXELS_PER_AXIS,
  NO_CODE_ID,
  SCORE_LEVEL_MAX,
  SELECTED_GLOW_OPACITY,
  SELECTED_GLOW_PX,
  SELECTED_OPACITY,
  SELECTED_SHADOW_OPACITY,
  SELECTED_SHADOW_PX,
} from "./settings";

// A layer extension adds GPU code to an existing deck.gl layer. This one makes a BitmapLayer
// of a code tile draw each pixel by its similarity to the query. Selected pixels (the
// clicked code pair or the pixels inside the drawn polygons) are drawn strongest, with a
// glow around them and a shadow below them, so they seem to float above the map.

/** The extra props a layer with this extension takes. */
export type CodeExtensionProps = {
  // The release the tile belongs to, for its ID bits, score bounds and inverse lengths
  release: ReleaseMetadata | null;
  // One 16-bit score level per stage-1 and per stage-2 code, from createScoreTexture
  stage1ScoreTexture: Texture | null;
  stage2ScoreTexture: Texture | null;
  // Similarity at or above which a pixel is highlighted (infinity highlights nothing)
  threshold: number;
  // Whether a search has scored the codes. Before the first search, and after the drawn
  // polygons are cleared, nothing is highlighted.
  searched: boolean;
  // The clicked stage-1 and stage-2 code, or null when no pixel was clicked (before the
  // first search, or for a search by drawn polygons)
  queryCodes: [number, number] | null;
  // The pixels of this layer's texture inside the drawn polygons (255 inside, 0 outside),
  // from createSelectionMask, or null without drawn polygons
  selectionMask: Texture | null;
  // A texture of one empty pixel, bound in place of a missing selection mask, since the
  // GPU needs a texture in every slot
  emptyMask: Texture | null;
  // The view's accent colour (red, green, blue from 0 to 255)
  accentColor: [number, number, number];
  // Whether the heatmap colours the highlighted pixels by their similarity, from the
  // threshold up to rampTop, instead of in the accent
  heatmap: boolean;
  rampTop: number;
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
  accentColor: Vec4;
  textureOffset: [number, number];
  textureScale: number;
  threshold: number;
  rampTop: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  inverseLengthMin: number;
  inverseLengthMax: number;
  stage2Bits: number;
  searched: number;
  heatmap: number;
  masked: number;
  queryStage1Code: number;
  queryStage2Code: number;
};
type CodeBindings = {
  codes_tileTexture: Texture;
  codes_stage1Scores: Texture;
  codes_stage2Scores: Texture;
  codes_selectionMask: Texture;
};

// The heatmap's colours as a GLSL array of vec3 from 0 to 1
const rampGlsl = `vec3[${HEATMAP_RAMP.length}](${HEATMAP_RAMP.map(
  (rgb) =>
    `vec3(${rgb.map((channel) => (channel / 255).toFixed(4)).join(", ")})`,
).join(", ")})`;

// GPU code (GLSL) shared by the whole fragment shader. The order of the values in the
// uniform block must match uniformTypes below.
const fs = /* glsl */ `\
layout(std140) uniform codesUniforms {
  vec4 backgroundColor;
  vec4 accentColor;
  vec2 textureOffset;
  float textureScale;
  float threshold;
  float rampTop;
  float stage1ScoreBound;
  float stage2ScoreBound;
  float inverseLengthMin;
  float inverseLengthMax;
  int stage2Bits;
  int searched;
  int heatmap;
  int masked;
  int queryStage1Code;
  int queryStage2Code;
} codes;

uniform sampler2D codes_tileTexture;
uniform sampler2D codes_selectionMask;
// Integer textures have no default precision in a fragment shader
uniform highp usampler2D codes_stage1Scores;
uniform highp usampler2D codes_stage2Scores;

// The score of a code, which sits at column code % width and row code / width. The level
// (0 to 65535) is decoded onto minus to plus the stage's score bound.
float codes_score(highp usampler2D scores, int code, float bound) {
  int width = textureSize(scores, 0).x;
  uint level = texelFetch(scores, ivec2(code % width, code / width), 0).r;
  return float(level) / ${SCORE_LEVEL_MAX}.0 * 2.0 * bound - bound;
}

// What a tile pixel shows, in order of importance
const int codes_OUTSIDE = 0;
const int codes_AREA = 1;
const int codes_HIGHLIGHTED = 2;
const int codes_SELECTED = 3;

// The packed ID of a tile pixel (R holds the high byte and B the low byte). texelFetch
// reads exactly one pixel, so neighbouring codes are never blended.
int codes_id(ivec2 pixel) {
  ivec3 rgb = ivec3(round(texelFetch(codes_tileTexture, pixel, 0).rgb * 255.0));
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b;
}

// Whether a pixel of the area with this ID is selected, as one of the clicked code pair or
// as a pixel inside the drawn polygons
bool codes_isSelected(ivec2 pixel, int id) {
  // Split the ID into the stage-1 code (high bits) and the stage-2 code (low bits)
  int stage1Code = id >> codes.stage2Bits;
  int stage2Code = id & ((1 << codes.stage2Bits) - 1);
  if (stage1Code == codes.queryStage1Code && stage2Code == codes.queryStage2Code) {
    return true;
  }
  return codes.masked == 1 && texelFetch(codes_selectionMask, pixel, 0).r > 0.5;
}

// Whether a tile pixel is a selected pixel of the area. A pixel beyond the tile's edge
// counts as not selected.
bool codes_isSelectedAt(ivec2 pixel, ivec2 size) {
  if (any(lessThan(pixel, ivec2(0))) || any(greaterThanEqual(pixel, size))) {
    return false;
  }
  int id = codes_id(pixel);
  return id != ${NO_CODE_ID} && codes_isSelected(pixel, id);
}

// Decide what a tile pixel shows, and write its similarity for a highlighted pixel
int codes_classify(ivec2 pixel, out float similarity) {
  similarity = -2.0;
  int id = codes_id(pixel);
  if (id == ${NO_CODE_ID}) {
    return codes_OUTSIDE;
  }
  if (codes_isSelected(pixel, id)) {
    return codes_SELECTED;
  }
  // Before the first search nothing is highlighted
  if (codes.searched == 0) {
    return codes_AREA;
  }
  // Add the pixel's two scores and multiply by its inverse length (the alpha byte on the
  // release's range) to get its similarity
  float inverseLength = mix(
    codes.inverseLengthMin,
    codes.inverseLengthMax,
    texelFetch(codes_tileTexture, pixel, 0).a
  );
  similarity = (
    codes_score(codes_stage1Scores, id >> codes.stage2Bits, codes.stage1ScoreBound)
    + codes_score(codes_stage2Scores, id & ((1 << codes.stage2Bits) - 1), codes.stage2ScoreBound)
  ) * inverseLength;
  return similarity >= codes.threshold ? codes_HIGHLIGHTED : codes_AREA;
}

// The heatmap's colour at t from 0 (the threshold) to 1 (the ramp's top), between the
// two stops t lies between
vec3 codes_ramp(float t) {
  const vec3 stops[${HEATMAP_RAMP.length}] = ${rampGlsl};
  float scaled = clamp(t, 0.0, 1.0) * float(${HEATMAP_RAMP.length - 1});
  int below = min(int(floor(scaled)), ${HEATMAP_RAMP.length - 2});
  return mix(stops[below], stops[below + 1], scaled - float(below));
}

// A colour drawn over another, both with straight (not premultiplied) alpha
vec4 codes_over(vec4 top, vec4 bottom) {
  float alpha = top.a + bottom.a * (1.0 - top.a);
  vec3 rgb = top.rgb * top.a + bottom.rgb * bottom.a * (1.0 - top.a);
  return alpha > 0.0 ? vec4(rgb / alpha, alpha) : vec4(0.0);
}
`;

const codesModule = {
  name: "codes",
  fs,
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
      ivec2 under = ivec2(floor(position));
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
      // Show the most important of these tile pixels (a selected pixel, then a highlight,
      // then the area), so a small feature stays visible when zoomed out. Keep the highest
      // similarity among the highlighted pixels for the heatmap.
      int shown = codes_OUTSIDE;
      float similarity = -2.0;
      for (int dy = 0; dy < ${MAX_TILE_PIXELS_PER_AXIS}; dy++) {
        for (int dx = 0; dx < ${MAX_TILE_PIXELS_PER_AXIS}; dx++) {
          ivec2 pixel = first + ivec2(dx, dy);
          if (pixel.x <= last.x && pixel.y <= last.y) {
            float pixelSimilarity;
            shown = max(shown, codes_classify(pixel, pixelSimilarity));
            similarity = max(similarity, pixelSimilarity);
          }
        }
      }
      // Colour the screen pixel by what it shows. Highlights take the accent or, in the
      // heatmap, the ramp's colour at the similarity's place between the threshold and
      // the ramp's top. Other pixels of the area are fully transparent, so the imagery
      // shows through and a click still reaches the tile. Pixels outside the area cover
      // the imagery in the page's background colour.
      float t = codes.rampTop > codes.threshold
        ? (similarity - codes.threshold) / (codes.rampTop - codes.threshold)
        : 1.0;
      vec4 shownColor = shown == codes_SELECTED ? vec4(codes.accentColor.rgb, ${SELECTED_OPACITY.toFixed(3)})
        : shown == codes_HIGHLIGHTED && codes.heatmap == 1 ? vec4(codes_ramp(t), ${HEATMAP_OPACITY.toFixed(3)})
        : shown == codes_HIGHLIGHTED ? vec4(codes.accentColor.rgb, ${HIGHLIGHT_OPACITY.toFixed(3)})
        : shown == codes_AREA ? vec4(0.0)
        : codes.backgroundColor;
      // Around the selected pixels, darken the pixels just below them as a shadow and
      // light those around them in the accent as a glow, both fading with the distance in
      // screen pixels
      bool selecting = codes.masked == 1 || codes.queryStage1Code >= 0;
      if (selecting && (shown == codes_AREA || shown == codes_HIGHLIGHTED)) {
        float shadow = 0.0;
        for (int step = 1; step <= ${SELECTED_SHADOW_PX}; step++) {
          if (codes_isSelectedAt(ivec2(floor(position + screenUp * float(step))), size)) {
            shadow = max(shadow, 1.0 - float(step - 1) / ${SELECTED_SHADOW_PX}.0);
          }
        }
        float glow = 0.0;
        for (int step = 1; step <= ${SELECTED_GLOW_PX}; step++) {
          for (int direction = 0; direction < 8; direction++) {
            // Eight directions around the pixel, 45 degrees apart
            float angle = float(direction) * 0.785398;
            vec2 offset = (screenRight * cos(angle) + screenUp * sin(angle)) * float(step);
            if (codes_isSelectedAt(ivec2(floor(position + offset)), size)) {
              glow = max(glow, 1.0 - float(step - 1) / ${SELECTED_GLOW_PX}.0);
            }
          }
        }
        shownColor = codes_over(vec4(0.0, 0.0, 0.0, shadow * ${SELECTED_SHADOW_OPACITY.toFixed(3)}), shownColor);
        shownColor = codes_over(vec4(codes.accentColor.rgb, glow * ${SELECTED_GLOW_OPACITY.toFixed(3)}), shownColor);
      }
      color = shownColor;
    `,
  },
  uniformTypes: {
    backgroundColor: "vec4<f32>",
    accentColor: "vec4<f32>",
    textureOffset: "vec2<f32>",
    textureScale: "f32",
    threshold: "f32",
    rampTop: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    inverseLengthMin: "f32",
    inverseLengthMax: "f32",
    stage2Bits: "i32",
    searched: "i32",
    heatmap: "i32",
    masked: "i32",
    queryStage1Code: "i32",
    queryStage2Code: "i32",
  },
  getUniforms: (props?: Partial<CodeUniforms & CodeBindings>) => props ?? {},
} as const satisfies ShaderModule<
  CodeUniforms & CodeBindings,
  CodeUniforms,
  CodeBindings
>;

/** Turn a colour from 0 to 255 into the GPU's 0 to 1, fully opaque. */
function toVec4([red, green, blue]: [number, number, number]): Vec4 {
  return [red / 255, green / 255, blue / 255, 1];
}

/** Colours a BitmapLayer of a code tile by the scores of the latest search, on the GPU. */
export class CodeExtension extends LayerExtension {
  static extensionName = "CodeExtension";
  static defaultProps = {
    release: null,
    stage1ScoreTexture: null,
    stage2ScoreTexture: null,
    threshold: Number.POSITIVE_INFINITY,
    searched: false,
    queryCodes: null,
    selectionMask: null,
    emptyMask: null,
    accentColor: [255, 255, 255],
    heatmap: false,
    rampTop: Number.POSITIVE_INFINITY,
    textureOffset: [0, 0],
    textureScale: 1,
  };

  /** Add the codes module to the layer's shaders. */
  getShaders() {
    return { modules: [codesModule] };
  }

  /** Hand the tile, the scores, the threshold, the selection and the colours to the GPU before each draw. */
  draw(this: Layer<CodeExtensionProps & { image: Texture }>) {
    const {
      image,
      release,
      stage1ScoreTexture,
      stage2ScoreTexture,
      threshold,
      searched,
      queryCodes,
      selectionMask,
      emptyMask,
      accentColor,
      heatmap,
      rampTop,
      textureOffset,
      textureScale,
    } = this.props;
    const mask = selectionMask ?? emptyMask;
    if (!release || !stage1ScoreTexture || !stage2ScoreTexture || !mask) {
      return;
    }
    this.setShaderModuleProps({
      codes: {
        codes_tileTexture: image,
        codes_stage1Scores: stage1ScoreTexture,
        codes_stage2Scores: stage2ScoreTexture,
        codes_selectionMask: mask,
        threshold,
        rampTop,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        inverseLengthMin: release.inverse_length_min,
        inverseLengthMax: release.inverse_length_max,
        stage2Bits: release.stage2_bits,
        searched: searched ? 1 : 0,
        heatmap: heatmap ? 1 : 0,
        masked: selectionMask ? 1 : 0,
        // −1 matches no code, so without a clicked pixel no pixel is selected by its code
        queryStage1Code: queryCodes?.[0] ?? -1,
        queryStage2Code: queryCodes?.[1] ?? -1,
        backgroundColor: toVec4(BACKGROUND_COLOR),
        accentColor: toVec4(accentColor),
        textureOffset: textureOffset ?? [0, 0],
        textureScale: textureScale ?? 1,
      },
    });
  }
}

/** Put a tile's selection (one byte per pixel, row by row from the top-left pixel) into a texture that the GPU reads pixel by pixel. */
export function createSelectionMask(
  device: Device,
  inside: Uint8Array,
  width: number,
  height: number,
): Texture {
  // One byte per texel read as 0 to 1 (r8unorm), without mipmaps or filtering, so each
  // texel stays one pixel. Rows of one byte need no padding to four bytes.
  const texture = device.createTexture({
    format: "r8unorm",
    width,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(inside);
  return texture;
}

/** Put one 16-bit score level per code into a texture that the GPU can look up by code. */
export function createScoreTexture(
  device: Device,
  levels: Uint16Array,
): Texture {
  // Rows of CODE_TEXTURE_WIDTH codes, as many as needed, with the last row padded
  const height = Math.ceil(levels.length / CODE_TEXTURE_WIDTH);
  const data = new Uint16Array(CODE_TEXTURE_WIDTH * height);
  data.set(levels);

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

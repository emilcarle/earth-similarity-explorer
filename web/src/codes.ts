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
  SELECTION_LIFT_MAX_PX,
  SELECTION_LIFT_PX,
  SELECTION_RISE_S,
  SELECTION_SIDE_BRIGHTNESS,
} from "./settings";

// A layer extension adds GPU code to an existing deck.gl layer. This one makes a BitmapLayer
// of a code tile draw each pixel by its similarity to the query. A new search's highlight
// fades in over the previous one. Selected pixels rise from the map as small raised blocks
// in the accent, each from the time it was selected, with a glow around their tops and a
// shadow below them. The GPU reads the selection masks of the tile and of the eight tiles
// around it, so a raised pixel next to a tile's edge also shows on the tile beside it.

/** The extra props a layer with this extension takes. */
export type CodeExtensionProps = {
  // The release the tile belongs to, for its ID bits, score bounds and inverse lengths
  release: ReleaseMetadata | null;
  // One 16-bit score level per stage-1 and per stage-2 code, from createScoreTexture, for
  // the latest search and for the search before it
  stage1ScoreTexture: Texture | null;
  stage2ScoreTexture: Texture | null;
  previousStage1ScoreTexture: Texture | null;
  previousStage2ScoreTexture: Texture | null;
  // Similarity at or above which a pixel is highlighted (infinity highlights nothing), for
  // the latest search and for the search before it
  threshold: number;
  previousThreshold: number;
  // Whether each of the two searches has scored the codes. Before the first search, and
  // after the selection is cleared, nothing is highlighted.
  searched: boolean;
  previousSearched: boolean;
  // How far the latest highlight has faded in over the previous one (0 to 1)
  fade: number;
  // The time each pixel was selected, from createSelectionMask, for the tile of this
  // layer's texture and the eight tiles around it, row by row from the north-west one (so
  // the tile's own is the fifth). Null for a tile without a mask. A negative time is when
  // the pixel was deselected, and 0 marks a pixel that isn't selected.
  selectionMasks: (Texture | null)[];
  // Opacity of what the layer shows of the area (0 to 1), which fades the map in and out,
  // and of the raised pixels on top of that, which fade in when the tile's mask arrives.
  // The cover outside the area stays opaque, so the imagery there never shows.
  contentOpacity: number;
  selectionOpacity: number;
  // A texture of one empty pixel, bound in place of a missing selection mask, since the
  // GPU needs a texture in every slot
  emptyMask: Texture | null;
  // The current time in seconds since the page loaded, on the same clock as the mask
  now: number;
  // The view's accent colour (red, green, blue from 0 to 255)
  accentColor: [number, number, number];
  // Whether the heatmap colours the highlighted pixels by their similarity, from the
  // threshold up to the ramp's top, instead of in the accent
  heatmap: boolean;
  rampTop: number;
  previousRampTop: number;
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
  previousThreshold: number;
  rampTop: number;
  previousRampTop: number;
  fade: number;
  now: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  inverseLengthMin: number;
  inverseLengthMax: number;
  stage2Bits: number;
  searched: number;
  previousSearched: number;
  heatmap: number;
  masked: number;
  contentOpacity: number;
  selectionOpacity: number;
};
type CodeBindings = {
  codes_tileTexture: Texture;
  codes_stage1Scores: Texture;
  codes_stage2Scores: Texture;
  codes_previousStage1Scores: Texture;
  codes_previousStage2Scores: Texture;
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
  float previousThreshold;
  float rampTop;
  float previousRampTop;
  float fade;
  float now;
  float stage1ScoreBound;
  float stage2ScoreBound;
  float inverseLengthMin;
  float inverseLengthMax;
  int stage2Bits;
  int searched;
  int previousSearched;
  int heatmap;
  int masked;
  float contentOpacity;
  float selectionOpacity;
} codes;

uniform sampler2D codes_tileTexture;
// The selection masks of the tile and of the eight tiles around it, row by row from the
// north-west one
uniform sampler2D codes_mask0;
uniform sampler2D codes_mask1;
uniform sampler2D codes_mask2;
uniform sampler2D codes_mask3;
uniform sampler2D codes_mask4;
uniform sampler2D codes_mask5;
uniform sampler2D codes_mask6;
uniform sampler2D codes_mask7;
uniform sampler2D codes_mask8;
// Integer textures have no default precision in a fragment shader
uniform highp usampler2D codes_stage1Scores;
uniform highp usampler2D codes_stage2Scores;
uniform highp usampler2D codes_previousStage1Scores;
uniform highp usampler2D codes_previousStage2Scores;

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

// The packed ID of a tile pixel (R holds the high byte and B the low byte). texelFetch
// reads exactly one pixel, so neighbouring codes are never blended.
int codes_id(ivec2 pixel) {
  ivec3 rgb = ivec3(round(texelFetch(codes_tileTexture, pixel, 0).rgb * 255.0));
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b;
}

// The similarity of a pixel of the area to one search's query. Add the pixel's two scores
// and multiply by its inverse length (the alpha byte on the release's range).
float codes_similarity(ivec2 pixel, int id, highp usampler2D stage1Scores, highp usampler2D stage2Scores) {
  float inverseLength = mix(
    codes.inverseLengthMin,
    codes.inverseLengthMax,
    texelFetch(codes_tileTexture, pixel, 0).a
  );
  return (
    codes_score(stage1Scores, id >> codes.stage2Bits, codes.stage1ScoreBound)
    + codes_score(stage2Scores, id & ((1 << codes.stage2Bits) - 1), codes.stage2ScoreBound)
  ) * inverseLength;
}

// The time a pixel was selected, read from a mask. The empty mask of one pixel stands in
// for a tile without a mask, whose pixels are not selected (0).
float codes_readMask(sampler2D mask, ivec2 pixel) {
  return textureSize(mask, 0).x == 1 ? 0.0 : texelFetch(mask, pixel, 0).r;
}

// The time a tile pixel was selected. A pixel beyond the tile's edges lies on the tile
// beside it (one tile away at most), whose mask holds it at the same place less a tile's
// width or height.
float codes_selectedAt(ivec2 pixel, ivec2 size) {
  ivec2 side = ivec2(floor(vec2(pixel) / vec2(size)));
  if (any(lessThan(side, ivec2(-1))) || any(greaterThan(side, ivec2(1)))) {
    return 0.0;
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

// How many screen pixels a tile pixel stands above the map, or -1 for a pixel that is
// neither selected nor still sinking
float codes_lift(ivec2 pixel, ivec2 size) {
  float selectedAt = codes_selectedAt(pixel, size);
  if (selectedAt == 0.0) {
    return -1.0;
  }
  float progress = clamp((codes.now - abs(selectedAt)) / ${SELECTION_RISE_S.toFixed(3)}, 0.0, 1.0);
  // A selected pixel (positive time) rises and overshoots a little before it settles
  // (ease out back)
  if (selectedAt > 0.0) {
    float t = progress - 1.0;
    return (1.0 + 2.0 * t * t * t + 1.0 * t * t) * ${SELECTION_LIFT_PX.toFixed(1)};
  }
  // A deselected pixel (negative time) sinks faster and faster until it lies on the map
  return progress < 1.0 ? (1.0 - progress * progress) * ${SELECTION_LIFT_PX.toFixed(1)} : -1.0;
}

// The heatmap's colour at t from 0 (the threshold) to 1 (the ramp's top), between the
// two stops t lies between
vec3 codes_ramp(float t) {
  const vec3 stops[${HEATMAP_RAMP.length}] = ${rampGlsl};
  float scaled = clamp(t, 0.0, 1.0) * float(${HEATMAP_RAMP.length - 1});
  int below = min(int(floor(scaled)), ${HEATMAP_RAMP.length - 2});
  return mix(stops[below], stops[below + 1], scaled - float(below));
}

// The colour of what a screen pixel shows for one search. Highlights take the accent or,
// in the heatmap, the ramp's colour at the similarity's place between the threshold and
// the ramp's top. Other pixels of the area are fully transparent, so the imagery shows
// through and a click still reaches the tile. Pixels outside the area cover the imagery
// in the page's background colour.
vec4 codes_color(int shown, float similarity, float threshold, float rampTop) {
  float t = rampTop > threshold ? (similarity - threshold) / (rampTop - threshold) : 1.0;
  return shown == codes_HIGHLIGHTED && codes.heatmap == 1 ? vec4(codes_ramp(t), ${HEATMAP_OPACITY.toFixed(3)})
    : shown == codes_HIGHLIGHTED ? vec4(codes.accentColor.rgb, ${HIGHLIGHT_OPACITY.toFixed(3)})
    : shown == codes_AREA ? vec4(0.0)
    : codes.backgroundColor;
}

// Two colours with straight (not premultiplied) alpha mixed by t, like a crossfade
vec4 codes_mix(vec4 a, vec4 b, float t) {
  vec4 mixed = mix(vec4(a.rgb * a.a, a.a), vec4(b.rgb * b.a, b.a), t);
  return mixed.a > 0.0 ? vec4(mixed.rgb / mixed.a, mixed.a) : vec4(0.0);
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
      // Show the most important of these tile pixels (a highlight, then the area), so a
      // small feature stays visible when zoomed out, for the latest search and, while it
      // fades in, for the previous one. Keep the highest similarity of each for the
      // heatmap, and note whether any of the pixels is selected.
      int shown = codes_OUTSIDE;
      int previousShown = codes_OUTSIDE;
      float similarity = -2.0;
      float previousSimilarity = -2.0;
      bool selectedInside = false;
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
          shown = max(shown, codes_AREA);
          previousShown = max(previousShown, codes_AREA);
          if (codes.masked == 1 && codes_selectedAt(pixel, size) > 0.0) {
            selectedInside = true;
          }
          if (codes.searched == 1) {
            float pixelSimilarity = codes_similarity(pixel, id, codes_stage1Scores, codes_stage2Scores);
            similarity = max(similarity, pixelSimilarity);
            if (pixelSimilarity >= codes.threshold) {
              shown = codes_HIGHLIGHTED;
            }
          }
          if (codes.previousSearched == 1 && codes.fade < 1.0) {
            float pixelSimilarity = codes_similarity(pixel, id, codes_previousStage1Scores, codes_previousStage2Scores);
            previousSimilarity = max(previousSimilarity, pixelSimilarity);
            if (pixelSimilarity >= codes.previousThreshold) {
              previousShown = codes_HIGHLIGHTED;
            }
          }
        }
      }
      // Crossfade from the previous search's colour to the latest one's. The cover
      // outside the area stays opaque, and the rest fades with the map.
      vec4 shownColor = codes_mix(
        codes_color(previousShown, previousSimilarity, codes.previousThreshold, codes.previousRampTop),
        codes_color(shown, similarity, codes.threshold, codes.rampTop),
        codes.fade
      );
      if (shown != codes_OUTSIDE) {
        shownColor.a *= codes.contentOpacity;
      }
      vec4 selectionColor = vec4(0.0);
      if (codes.masked == 1) {
        // Look down the screen for a raised pixel whose block covers this screen pixel.
        // The block of a pixel lifted by h stands from its own place up to h screen pixels
        // above it. The block with the lowest base lies nearest the camera and hides the
        // others, so the search starts there.
        bool raised = false;
        bool top = false;
        for (int step = ${SELECTION_LIFT_MAX_PX}; step >= 0; step--) {
          float lift = codes_lift(ivec2(floor(position - screenUp * float(step))), size);
          if (lift >= 0.0 && lift >= float(step) - 0.5) {
            raised = true;
            // The block's top is its last screen pixel up, its side the rest
            top = float(step) > lift - 1.0;
            break;
          }
        }
        // A selected pixel smaller than a screen pixel shows as a top
        if (!raised && selectedInside) {
          raised = true;
          top = true;
        }
        if (raised) {
          selectionColor = top
            ? vec4(codes.accentColor.rgb, ${SELECTED_OPACITY.toFixed(3)})
            : vec4(codes.accentColor.rgb * ${SELECTION_SIDE_BRIGHTNESS.toFixed(3)}, 0.95);
        } else if (shown != codes_OUTSIDE) {
          // Darken the map just below raised pixels as a shadow, longer and darker the
          // higher they stand, fading with the distance in screen pixels. The nearest
          // raised pixel above casts the shadow, so the search stops there.
          float shadow = 0.0;
          for (int step = 1; step <= ${SELECTED_SHADOW_PX}; step++) {
            float lift = codes_lift(ivec2(floor(position + screenUp * float(step))), size);
            if (lift > 0.0) {
              shadow = lift / ${SELECTION_LIFT_PX.toFixed(1)} * (1.0 - float(step - 1) / ${SELECTED_SHADOW_PX}.0);
              break;
            }
          }
          // Light the map around the tops of raised pixels in the accent as a glow, fading
          // with the distance in screen pixels. A top lies a full lift above its pixel. The
          // search runs outward in rings of eight directions, 45 degrees apart, and stops
          // after the first ring that meets a raised pixel, since farther ones glow less.
          const vec2 directions[8] = vec2[8](
            vec2(1.0, 0.0), vec2(0.7071, 0.7071), vec2(0.0, 1.0), vec2(-0.7071, 0.7071),
            vec2(-1.0, 0.0), vec2(-0.7071, -0.7071), vec2(0.0, -1.0), vec2(0.7071, -0.7071)
          );
          vec2 topOffset = position - screenUp * ${SELECTION_LIFT_PX.toFixed(1)};
          float glow = 0.0;
          for (int step = 1; step <= ${SELECTED_GLOW_PX}; step++) {
            for (int direction = 0; direction < 8; direction++) {
              vec2 offset = (screenRight * directions[direction].x + screenUp * directions[direction].y) * float(step);
              float lift = codes_lift(ivec2(floor(topOffset + offset)), size);
              if (lift >= 0.0) {
                glow = max(glow, max(lift / ${SELECTION_LIFT_PX.toFixed(1)}, 0.3) * (1.0 - float(step - 1) / ${SELECTED_GLOW_PX}.0));
              }
            }
            if (glow > 0.0) {
              break;
            }
          }
          selectionColor = codes_over(
            vec4(codes.accentColor.rgb, glow * ${SELECTED_GLOW_OPACITY.toFixed(3)}),
            vec4(0.0, 0.0, 0.0, shadow * ${SELECTED_SHADOW_OPACITY.toFixed(3)})
          );
        }
        selectionColor.a *= codes.contentOpacity * codes.selectionOpacity;
      }
      // The selection lies over the highlight, and over the cover outside the area
      color = codes_over(selectionColor, shownColor);
    `,
  },
  uniformTypes: {
    backgroundColor: "vec4<f32>",
    accentColor: "vec4<f32>",
    textureOffset: "vec2<f32>",
    textureScale: "f32",
    threshold: "f32",
    previousThreshold: "f32",
    rampTop: "f32",
    previousRampTop: "f32",
    fade: "f32",
    now: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    inverseLengthMin: "f32",
    inverseLengthMax: "f32",
    stage2Bits: "i32",
    searched: "i32",
    previousSearched: "i32",
    heatmap: "i32",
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
    previousStage1ScoreTexture: null,
    previousStage2ScoreTexture: null,
    threshold: Number.POSITIVE_INFINITY,
    previousThreshold: Number.POSITIVE_INFINITY,
    searched: false,
    previousSearched: false,
    fade: 1,
    selectionMasks: [],
    contentOpacity: 1,
    selectionOpacity: 1,
    emptyMask: null,
    now: 0,
    accentColor: [255, 255, 255],
    heatmap: false,
    rampTop: Number.POSITIVE_INFINITY,
    previousRampTop: Number.POSITIVE_INFINITY,
    textureOffset: [0, 0],
    textureScale: 1,
  };

  /** Add the codes module to the layer's shaders. */
  getShaders() {
    return { modules: [codesModule] };
  }

  /** Hand the tile, the scores, the thresholds, the selection and the colours to the GPU before each draw. */
  draw(this: Layer<CodeExtensionProps & { image: Texture }>) {
    const {
      image,
      release,
      stage1ScoreTexture,
      stage2ScoreTexture,
      previousStage1ScoreTexture,
      previousStage2ScoreTexture,
      threshold,
      previousThreshold,
      searched,
      previousSearched,
      fade,
      selectionMasks,
      contentOpacity,
      selectionOpacity,
      emptyMask,
      now,
      accentColor,
      heatmap,
      rampTop,
      previousRampTop,
      textureOffset,
      textureScale,
    } = this.props;
    if (!release || !stage1ScoreTexture || !stage2ScoreTexture || !emptyMask) {
      return;
    }
    // The nine slots of the masks, with the empty mask where a tile has none
    const masks = Array.from(
      { length: 9 },
      (_, i) => selectionMasks[i] ?? emptyMask,
    );
    this.setShaderModuleProps({
      codes: {
        codes_tileTexture: image,
        codes_stage1Scores: stage1ScoreTexture,
        codes_stage2Scores: stage2ScoreTexture,
        // Without a previous search the latest scores fill its slots
        codes_previousStage1Scores:
          previousStage1ScoreTexture ?? stage1ScoreTexture,
        codes_previousStage2Scores:
          previousStage2ScoreTexture ?? stage2ScoreTexture,
        codes_mask0: masks[0],
        codes_mask1: masks[1],
        codes_mask2: masks[2],
        codes_mask3: masks[3],
        codes_mask4: masks[4],
        codes_mask5: masks[5],
        codes_mask6: masks[6],
        codes_mask7: masks[7],
        codes_mask8: masks[8],
        threshold,
        previousThreshold,
        rampTop,
        previousRampTop,
        fade,
        now,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        inverseLengthMin: release.inverse_length_min,
        inverseLengthMax: release.inverse_length_max,
        stage2Bits: release.stage2_bits,
        searched: searched ? 1 : 0,
        previousSearched: previousSearched ? 1 : 0,
        heatmap: heatmap ? 1 : 0,
        masked: selectionMasks.some((mask) => mask !== null) ? 1 : 0,
        contentOpacity,
        selectionOpacity,
        backgroundColor: toVec4(BACKGROUND_COLOR),
        accentColor: toVec4(accentColor),
        textureOffset: textureOffset ?? [0, 0],
        textureScale: textureScale ?? 1,
      },
    });
  }
}

/** Put the time each pixel of a tile was selected (row by row from the top-left pixel) into a texture that the GPU reads pixel by pixel. */
export function createSelectionMask(
  device: Device,
  selectedAt: Float32Array,
  width: number,
  height: number,
): Texture {
  // One 32-bit float per texel (r32float), without mipmaps or filtering, so each texel
  // stays one pixel
  const texture = device.createTexture({
    format: "r32float",
    width,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(selectedAt);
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

import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import type { Device, Texture } from "@luma.gl/core";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "./release";
import {
  ASSOCIATION_RAMP,
  BACKGROUND_COLOR,
  CLASS_COLORS,
  CLASS_OPACITY,
  CLASS_OUTLINE_COLOR,
  CLASS_OUTLINE_OPACITY,
  CODE_TEXTURE_WIDTH,
  HEATMAP_OPACITY,
  HEATMAP_RAMP,
  HIGHLIGHT_OPACITY,
  MAX_TILE_PIXELS_PER_AXIS,
  NO_CLASS,
  NO_CODE_ID,
  OVERLAYS,
  type Overlay,
  type Rgb,
  SCORE_LEVEL_MAX,
  SELECTED_GLOW_OPACITY,
  SELECTED_GLOW_PX,
  SELECTED_OPACITY,
  SELECTION_COLOR,
} from "./settings";

export type SearchProps = {
  release: ReleaseMetadata | null;
  stage1ScoreTexture: Texture | null;
  stage2ScoreTexture: Texture | null;
  previousStage1ScoreTexture: Texture | null;
  previousStage2ScoreTexture: Texture | null;
  threshold: number;
  previousThreshold: number;
  ramp: [number, number];
  previousRamp: [number, number];
  searched: boolean;
  previousSearched: boolean;
  fade: number;
  accentColor: Rgb;
  overlay: Overlay;
};

export type CodeExtensionProps = SearchProps & {
  classTexture: Texture | null;
  selectionMasks: (Texture | null)[];
  contentOpacity: number;
  selectionOpacity: number;
  emptyMask: Texture | null;
  textureOffset?: [number, number];
  textureScale?: number;
};

type Vec4 = [number, number, number, number];
type CodeUniforms = {
  backgroundColor: Vec4;
  accentColor: Vec4;
  textureOffset: [number, number];
  textureScale: number;
  threshold: number;
  previousThreshold: number;
  rampBottom: number;
  rampTop: number;
  previousRampBottom: number;
  previousRampTop: number;
  fade: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  inverseLengthMin: number;
  inverseLengthMax: number;
  stage2Bits: number;
  searched: number;
  previousSearched: number;
  overlay: number;
  masked: number;
  contentOpacity: number;
  selectionOpacity: number;
};
type CodeBindings = {
  codes_tileTexture: Texture;
  codes_classTexture: Texture;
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

export function toGlslColor(rgb: Rgb): string {
  return `vec3(${rgb.map((channel) => (channel / 255).toFixed(4)).join(", ")})`;
}

/** Write a GLSL function that reads a colour ramp at a share between 0 and 1. */
function rampFunctionGlsl(name: string, stops: Rgb[]): string {
  return `\
vec3 ${name}(float t) {
  const vec3 stops[${stops.length}] = vec3[${stops.length}](${stops.map(toGlslColor).join(", ")});
  float scaled = clamp(t, 0.0, 1.0) * float(${stops.length - 1});
  int below = min(int(floor(scaled)), ${stops.length - 2});
  return mix(stops[below], stops[below + 1], scaled - float(below));
}
`;
}

/** Write a GLSL constant for each overlay's number, as the shaders receive it. */
function overlayConstantsGlsl(): string {
  return OVERLAYS.map(
    (overlay, i) =>
      `const int OVERLAY_${overlay.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()} = ${i};`,
  ).join("\n");
}

export const sharedGlsl = `\
${overlayConstantsGlsl()}
const int NO_CLASS = ${NO_CLASS};
const vec3 CLASS_COLORS[${CLASS_COLORS.length}] = vec3[${CLASS_COLORS.length}](${CLASS_COLORS.map(toGlslColor).join(", ")});

${rampFunctionGlsl("heatmapRamp", HEATMAP_RAMP)}
${rampFunctionGlsl("associationRamp", ASSOCIATION_RAMP)}

float scoreAt(highp usampler2D scores, int code, float bound) {
  uint level = texelFetch(scores, ivec2(code % ${CODE_TEXTURE_WIDTH}, code / ${CODE_TEXTURE_WIDTH}), 0).r;
  return float(level) / ${SCORE_LEVEL_MAX}.0 * 2.0 * bound - bound;
}
`;

const fs = `\
layout(std140) uniform codesUniforms {
  vec4 backgroundColor;
  vec4 accentColor;
  vec2 textureOffset;
  float textureScale;
  float threshold;
  float previousThreshold;
  float rampBottom;
  float rampTop;
  float previousRampBottom;
  float previousRampTop;
  float fade;
  float stage1ScoreBound;
  float stage2ScoreBound;
  float inverseLengthMin;
  float inverseLengthMax;
  int stage2Bits;
  int searched;
  int previousSearched;
  int overlay;
  int masked;
  float contentOpacity;
  float selectionOpacity;
} codes;

uniform sampler2D codes_tileTexture;
uniform highp usampler2D codes_classTexture;
uniform highp usampler2D codes_mask0;
uniform highp usampler2D codes_mask1;
uniform highp usampler2D codes_mask2;
uniform highp usampler2D codes_mask3;
uniform highp usampler2D codes_mask4;
uniform highp usampler2D codes_mask5;
uniform highp usampler2D codes_mask6;
uniform highp usampler2D codes_mask7;
uniform highp usampler2D codes_mask8;
uniform highp usampler2D codes_stage1Scores;
uniform highp usampler2D codes_stage2Scores;
uniform highp usampler2D codes_previousStage1Scores;
uniform highp usampler2D codes_previousStage2Scores;

${sharedGlsl}

const int codes_OUTSIDE = 0;
const int codes_AREA = 1;
const int codes_HIGHLIGHTED = 2;

int codes_id(ivec2 pixel) {
  ivec3 rgb = ivec3(round(texelFetch(codes_tileTexture, pixel, 0).rgb * 255.0));
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b;
}

float codes_similarity(ivec2 pixel, int id, highp usampler2D stage1Scores, highp usampler2D stage2Scores) {
  float inverseLength = mix(
    codes.inverseLengthMin,
    codes.inverseLengthMax,
    texelFetch(codes_tileTexture, pixel, 0).a
  );
  return (
    scoreAt(stage1Scores, id >> codes.stage2Bits, codes.stage1ScoreBound)
    + scoreAt(stage2Scores, id & ((1 << codes.stage2Bits) - 1), codes.stage2ScoreBound)
  ) * inverseLength;
}

bool codes_readMask(highp usampler2D mask, ivec2 pixel) {
  return textureSize(mask, 0).x > 1 && texelFetch(mask, pixel, 0).r == 1u;
}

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

// Read the most probable shown class and its probability byte at a tile position
uvec2 codes_classAt(vec2 position) {
  ivec2 size = textureSize(codes_classTexture, 0);
  return texelFetch(codes_classTexture, clamp(ivec2(floor(position)), ivec2(0), size - 1), 0).rg;
}

vec4 codes_color(int shown, bool scored, float similarity, float bottom, float top, uvec2 pixelClass) {
  if (shown == codes_OUTSIDE) {
    return codes.backgroundColor;
  }
  // Imagery overlays tint the highlight, the others fill it with the accent
  if (shown == codes_HIGHLIGHTED) {
    bool imagery = codes.overlay == OVERLAY_TRUE_COLOUR || codes.overlay == OVERLAY_DESATURATED;
    return vec4(codes.accentColor.rgb, imagery ? ${HIGHLIGHT_OPACITY.toFixed(3)} : ${HEATMAP_OPACITY.toFixed(3)});
  }
  if (codes.overlay == OVERLAY_SIMILARITY && scored) {
    return vec4(heatmapRamp((similarity - bottom) / (top - bottom)), ${HEATMAP_OPACITY.toFixed(3)});
  }
  if (pixelClass.r != uint(NO_CLASS) && codes.overlay == OVERLAY_CLASSES) {
    return vec4(CLASS_COLORS[pixelClass.r], ${CLASS_OPACITY.toFixed(3)});
  }
  if (pixelClass.r != uint(NO_CLASS) && codes.overlay == OVERLAY_ASSOCIATION) {
    return vec4(associationRamp(float(pixelClass.g) / 255.0), ${HEATMAP_OPACITY.toFixed(3)});
  }
  return vec4(0.0);
}

vec4 codes_mix(vec4 a, vec4 b, float t) {
  vec4 mixed = mix(vec4(a.rgb * a.a, a.a), vec4(b.rgb * b.a, b.a), t);
  return mixed.a > 0.0 ? vec4(mixed.rgb / mixed.a, mixed.a) : vec4(0.0);
}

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
    "fs:DECKGL_FILTER_COLOR": `
      ivec2 size = textureSize(codes_tileTexture, 0);
      vec2 position = (codes.textureOffset + geometry.uv * codes.textureScale) * vec2(size);
      vec2 footprint = fwidth(position);
      vec2 screenRight = dFdx(position);
      vec2 screenUp = dFdy(position);
      ivec2 first = ivec2(ceil(position - 0.5 * footprint - 0.5));
      ivec2 last = ivec2(floor(position + 0.5 * footprint - 0.5));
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
      int shown = codes_OUTSIDE;
      int previousShown = codes_OUTSIDE;
      float similarity = -1e9;
      float previousSimilarity = -1e9;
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
          if (codes.masked == 1 && codes_isSelected(pixel, size)) {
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
      uvec2 pixelClass = codes_classAt(position);
      vec4 shownColor = codes_mix(
        codes_color(previousShown, codes.previousSearched == 1, previousSimilarity, codes.previousRampBottom, codes.previousRampTop, pixelClass),
        codes_color(shown, codes.searched == 1, similarity, codes.rampBottom, codes.rampTop, pixelClass),
        codes.fade
      );
      // Outline the borders between classes inside the highlight, comparing the class
      // one screen pixel away on all four sides
      if (codes.overlay == OVERLAY_CLASSES && shown == codes_HIGHLIGHTED) {
        bool border = codes_classAt(position + screenRight).r != pixelClass.r
          || codes_classAt(position - screenRight).r != pixelClass.r
          || codes_classAt(position + screenUp).r != pixelClass.r
          || codes_classAt(position - screenUp).r != pixelClass.r;
        if (border) {
          shownColor = codes_over(vec4(${toGlslColor(CLASS_OUTLINE_COLOR)}, ${CLASS_OUTLINE_OPACITY.toFixed(3)}), shownColor);
        }
      }
      if (shown != codes_OUTSIDE) {
        shownColor.a *= codes.contentOpacity;
      }
      vec4 selectionColor = vec4(0.0);
      if (selectedInside) {
        selectionColor = vec4(${toGlslColor(SELECTION_COLOR)}, ${SELECTED_OPACITY.toFixed(3)});
      } else if (codes.masked == 1 && shown != codes_OUTSIDE) {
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
        selectionColor = vec4(${toGlslColor(SELECTION_COLOR)}, glow * ${SELECTED_GLOW_OPACITY.toFixed(3)});
      }
      selectionColor.a *= codes.contentOpacity * codes.selectionOpacity;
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
    rampBottom: "f32",
    rampTop: "f32",
    previousRampBottom: "f32",
    previousRampTop: "f32",
    fade: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    inverseLengthMin: "f32",
    inverseLengthMax: "f32",
    stage2Bits: "i32",
    searched: "i32",
    previousSearched: "i32",
    overlay: "i32",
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

export function toVec4([red, green, blue]: Rgb): Vec4 {
  return [red / 255, green / 255, blue / 255, 1];
}

export const searchDefaults: SearchProps = {
  release: null,
  stage1ScoreTexture: null,
  stage2ScoreTexture: null,
  previousStage1ScoreTexture: null,
  previousStage2ScoreTexture: null,
  threshold: Number.POSITIVE_INFINITY,
  previousThreshold: Number.POSITIVE_INFINITY,
  ramp: [0, 1],
  previousRamp: [0, 1],
  searched: false,
  previousSearched: false,
  fade: 1,
  accentColor: [255, 255, 255],
  overlay: "trueColour",
};

export class CodeExtension extends LayerExtension {
  static extensionName = "CodeExtension";
  static defaultProps = {
    ...searchDefaults,
    classTexture: null,
    selectionMasks: [],
    contentOpacity: 1,
    selectionOpacity: 1,
    emptyMask: null,
    textureOffset: [0, 0],
    textureScale: 1,
  };

  getShaders() {
    return { modules: [codesModule] };
  }

  draw(this: Layer<CodeExtensionProps & { image: Texture }>) {
    const props = this.props;
    const {
      release,
      stage1ScoreTexture,
      stage2ScoreTexture,
      emptyMask,
      classTexture,
    } = props;
    if (
      !release ||
      !stage1ScoreTexture ||
      !stage2ScoreTexture ||
      !emptyMask ||
      !classTexture
    ) {
      return;
    }
    const masks = Array.from(
      { length: 9 },
      (_, i) => props.selectionMasks[i] ?? emptyMask,
    );
    this.setShaderModuleProps({
      codes: {
        codes_tileTexture: props.image,
        codes_classTexture: classTexture,
        codes_stage1Scores: stage1ScoreTexture,
        codes_stage2Scores: stage2ScoreTexture,
        codes_previousStage1Scores:
          props.previousStage1ScoreTexture ?? stage1ScoreTexture,
        codes_previousStage2Scores:
          props.previousStage2ScoreTexture ?? stage2ScoreTexture,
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
        rampBottom: props.ramp[0],
        rampTop: props.ramp[1],
        previousRampBottom: props.previousRamp[0],
        previousRampTop: props.previousRamp[1],
        fade: props.fade,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        inverseLengthMin: release.inverse_length_min,
        inverseLengthMax: release.inverse_length_max,
        stage2Bits: release.stage2_bits,
        searched: props.searched ? 1 : 0,
        previousSearched: props.previousSearched ? 1 : 0,
        overlay: OVERLAYS.indexOf(props.overlay),
        masked: props.selectionMasks.some((mask) => mask !== null) ? 1 : 0,
        contentOpacity: props.contentOpacity,
        selectionOpacity: props.selectionOpacity,
        backgroundColor: toVec4(BACKGROUND_COLOR),
        accentColor: toVec4(props.accentColor),
        textureOffset: props.textureOffset ?? [0, 0],
        textureScale: props.textureScale ?? 1,
      },
    });
  }
}

export function createSelectionMask(
  device: Device,
  selected: Uint8Array,
  width: number,
  height: number,
): Texture {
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

export function createScoreTexture(
  device: Device,
  levels: Uint16Array,
): Texture {
  const height = Math.ceil(levels.length / CODE_TEXTURE_WIDTH);
  const data = new Uint16Array(CODE_TEXTURE_WIDTH * height);
  data.set(levels);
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

/** Upload a tile's most probable shown classes, two bytes per pixel. */
export function createClassTexture(
  device: Device,
  pixelClasses: Uint8Array,
  width: number,
  height: number,
): Texture {
  const texture = device.createTexture({
    format: "rg8uint",
    width,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(pixelClasses);
  return texture;
}

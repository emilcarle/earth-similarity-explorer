import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import type { Device, Texture } from "@luma.gl/core";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "./release";
import {
  AREA_COLOR,
  CODE_TEXTURE_WIDTH,
  DEFAULT_THRESHOLD,
  HIGHLIGHT_COLOR,
  NO_CODE_ID,
  QUERY_COLOR,
  SCORE_LEVEL_MAX,
} from "./settings";

// A layer extension adds GPU code to an existing deck.gl layer. This one makes a BitmapLayer
// of a code tile draw each pixel by its similarity to the clicked code pair.

/** The extra props a layer with this extension takes. */
export type CodeExtensionProps = {
  // The release the tile belongs to, for its ID bits, score bounds and inverse lengths
  release: ReleaseMetadata | null;
  // One 16-bit score level per stage-1 and per stage-2 code, from createScoreTexture
  stage1ScoreTexture: Texture | null;
  stage2ScoreTexture: Texture | null;
  // Similarity at or above which a pixel is highlighted (above 1 highlights nothing)
  threshold: number;
  // The clicked stage-1 and stage-2 code, or null before the first click
  queryCodes: [number, number] | null;
};

type Vec4 = [number, number, number, number];
// Values the GPU code reads. Uniforms are single values, bindings are textures.
type CodeUniforms = {
  areaColor: Vec4;
  highlightColor: Vec4;
  queryColor: Vec4;
  threshold: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  inverseLengthMin: number;
  inverseLengthMax: number;
  stage2Bits: number;
  queryStage1Code: number;
  queryStage2Code: number;
};
type CodeBindings = {
  codes_tileTexture: Texture;
  codes_stage1Scores: Texture;
  codes_stage2Scores: Texture;
};

// GPU code (GLSL) shared by the whole fragment shader. The order of the values in the
// uniform block must match uniformTypes below.
const fs = /* glsl */ `\
layout(std140) uniform codesUniforms {
  vec4 areaColor;
  vec4 highlightColor;
  vec4 queryColor;
  float threshold;
  float stage1ScoreBound;
  float stage2ScoreBound;
  float inverseLengthMin;
  float inverseLengthMax;
  int stage2Bits;
  int queryStage1Code;
  int queryStage2Code;
} codes;

uniform sampler2D codes_tileTexture;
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
`;

const codesModule = {
  name: "codes",
  fs,
  inject: {
    // Runs for every screen pixel just before its colour is written
    "fs:DECKGL_FILTER_COLOR": /* glsl */ `
      // Read the tile pixel under the screen pixel. texelFetch reads exactly one pixel,
      // so neighbouring codes are never blended.
      ivec2 size = textureSize(codes_tileTexture, 0);
      ivec2 pixel = clamp(ivec2(geometry.uv * vec2(size)), ivec2(0), size - 1);
      vec4 texel = texelFetch(codes_tileTexture, pixel, 0);
      // Decode the packed ID (R holds the high byte and B the low byte)
      ivec3 rgb = ivec3(round(texel.rgb * 255.0));
      int id = (rgb.r << 16) | (rgb.g << 8) | rgb.b;
      // Pixels outside the area are not drawn and can't be clicked
      if (id == ${NO_CODE_ID}) {
        discard;
      }
      // Split the ID into the stage-1 code (high bits) and the stage-2 code (low bits)
      int stage1Code = id >> codes.stage2Bits;
      int stage2Code = id & ((1 << codes.stage2Bits) - 1);
      // The clicked code pair gets its own colour
      if (stage1Code == codes.queryStage1Code && stage2Code == codes.queryStage2Code) {
        color = codes.queryColor;
      }
      // After a click, add the pixel's two scores and multiply by its inverse length
      // (the alpha byte on the release's range) to get its similarity
      else if (codes.queryStage1Code >= 0) {
        float inverseLength = mix(codes.inverseLengthMin, codes.inverseLengthMax, texel.a);
        float similarity = (
          codes_score(codes_stage1Scores, stage1Code, codes.stage1ScoreBound)
          + codes_score(codes_stage2Scores, stage2Code, codes.stage2ScoreBound)
        ) * inverseLength;
        color = similarity >= codes.threshold ? codes.highlightColor : codes.areaColor;
      }
      // Before the first click every pixel gets the area colour
      else {
        color = codes.areaColor;
      }
    `,
  },
  uniformTypes: {
    areaColor: "vec4<f32>",
    highlightColor: "vec4<f32>",
    queryColor: "vec4<f32>",
    threshold: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    inverseLengthMin: "f32",
    inverseLengthMax: "f32",
    stage2Bits: "i32",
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
    threshold: DEFAULT_THRESHOLD,
    queryCodes: null,
  };

  /** Add the codes module to the layer's shaders. */
  getShaders() {
    return { modules: [codesModule] };
  }

  /** Hand the tile, the scores, the threshold and the clicked code pair to the GPU before each draw. */
  draw(this: Layer<CodeExtensionProps & { image: Texture }>) {
    const {
      image,
      release,
      stage1ScoreTexture,
      stage2ScoreTexture,
      threshold,
      queryCodes,
    } = this.props;
    if (!release || !stage1ScoreTexture || !stage2ScoreTexture) {
      return;
    }
    this.setShaderModuleProps({
      codes: {
        codes_tileTexture: image,
        codes_stage1Scores: stage1ScoreTexture,
        codes_stage2Scores: stage2ScoreTexture,
        threshold,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        inverseLengthMin: release.inverse_length_min,
        inverseLengthMax: release.inverse_length_max,
        stage2Bits: release.stage2_bits,
        // −1 matches no code, so before the first click nothing is highlighted
        queryStage1Code: queryCodes?.[0] ?? -1,
        queryStage2Code: queryCodes?.[1] ?? -1,
        areaColor: toVec4(AREA_COLOR),
        highlightColor: toVec4(HIGHLIGHT_COLOR),
        queryColor: toVec4(QUERY_COLOR),
      },
    });
  }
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

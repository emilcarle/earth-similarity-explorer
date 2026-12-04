import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import type { Device, Texture } from "@luma.gl/core";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "./release";
import {
  BACKGROUND_COLOR,
  CODE_TEXTURE_WIDTH,
  DEFAULT_THRESHOLD,
  HIGHLIGHT_COLOR,
  MAX_TILE_PIXELS_PER_AXIS,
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
  // Whether a search has scored the codes. Before the first search, and after the drawn
  // polygons are cleared, nothing is highlighted.
  searched: boolean;
  // The clicked stage-1 and stage-2 code, or null when no pixel was clicked (before the
  // first search, or for a search by drawn polygons)
  queryCodes: [number, number] | null;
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
  highlightColor: Vec4;
  queryColor: Vec4;
  textureOffset: [number, number];
  textureScale: number;
  threshold: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  inverseLengthMin: number;
  inverseLengthMax: number;
  stage2Bits: number;
  searched: number;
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
  vec4 backgroundColor;
  vec4 highlightColor;
  vec4 queryColor;
  vec2 textureOffset;
  float textureScale;
  float threshold;
  float stage1ScoreBound;
  float stage2ScoreBound;
  float inverseLengthMin;
  float inverseLengthMax;
  int stage2Bits;
  int searched;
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

// What a tile pixel shows, in order of importance
const int codes_OUTSIDE = 0;
const int codes_AREA = 1;
const int codes_HIGHLIGHTED = 2;
const int codes_QUERY = 3;

// Decide what a tile pixel shows. texelFetch reads exactly one pixel, so neighbouring
// codes are never blended.
int codes_classify(ivec2 pixel) {
  vec4 texel = texelFetch(codes_tileTexture, pixel, 0);
  // Decode the packed ID (R holds the high byte and B the low byte)
  ivec3 rgb = ivec3(round(texel.rgb * 255.0));
  int id = (rgb.r << 16) | (rgb.g << 8) | rgb.b;
  if (id == ${NO_CODE_ID}) {
    return codes_OUTSIDE;
  }
  // Split the ID into the stage-1 code (high bits) and the stage-2 code (low bits)
  int stage1Code = id >> codes.stage2Bits;
  int stage2Code = id & ((1 << codes.stage2Bits) - 1);
  if (stage1Code == codes.queryStage1Code && stage2Code == codes.queryStage2Code) {
    return codes_QUERY;
  }
  // Before the first search nothing is highlighted
  if (codes.searched == 0) {
    return codes_AREA;
  }
  // Add the pixel's two scores and multiply by its inverse length (the alpha byte on the
  // release's range) to get its similarity
  float inverseLength = mix(codes.inverseLengthMin, codes.inverseLengthMax, texel.a);
  float similarity = (
    codes_score(codes_stage1Scores, stage1Code, codes.stage1ScoreBound)
    + codes_score(codes_stage2Scores, stage2Code, codes.stage2ScoreBound)
  ) * inverseLength;
  return similarity >= codes.threshold ? codes_HIGHLIGHTED : codes_AREA;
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
      // Show the most important of these tile pixels (the clicked code pair, then a
      // highlight, then the area), so a small feature stays visible when zoomed out
      int shown = codes_OUTSIDE;
      for (int dy = 0; dy < ${MAX_TILE_PIXELS_PER_AXIS}; dy++) {
        for (int dx = 0; dx < ${MAX_TILE_PIXELS_PER_AXIS}; dx++) {
          ivec2 pixel = first + ivec2(dx, dy);
          if (pixel.x <= last.x && pixel.y <= last.y) {
            shown = max(shown, codes_classify(pixel));
          }
        }
      }
      // Screen pixels without a tile pixel of the area cover the imagery in the page's
      // background colour. Other pixels of the area are drawn fully transparent, so the
      // imagery shows through and a click still reaches the tile.
      color = shown == codes_QUERY ? codes.queryColor
        : shown == codes_HIGHLIGHTED ? codes.highlightColor
        : shown == codes_AREA ? vec4(0.0)
        : codes.backgroundColor;
    `,
  },
  uniformTypes: {
    backgroundColor: "vec4<f32>",
    highlightColor: "vec4<f32>",
    queryColor: "vec4<f32>",
    textureOffset: "vec2<f32>",
    textureScale: "f32",
    threshold: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    inverseLengthMin: "f32",
    inverseLengthMax: "f32",
    stage2Bits: "i32",
    searched: "i32",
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
    searched: false,
    queryCodes: null,
    textureOffset: [0, 0],
    textureScale: 1,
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
      searched,
      queryCodes,
      textureOffset,
      textureScale,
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
        searched: searched ? 1 : 0,
        // −1 matches no code, so without a clicked pixel no pixel gets the query colour
        queryStage1Code: queryCodes?.[0] ?? -1,
        queryStage2Code: queryCodes?.[1] ?? -1,
        backgroundColor: toVec4(BACKGROUND_COLOR),
        highlightColor: toVec4(HIGHLIGHT_COLOR),
        queryColor: toVec4(QUERY_COLOR),
        textureOffset: textureOffset ?? [0, 0],
        textureScale: textureScale ?? 1,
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

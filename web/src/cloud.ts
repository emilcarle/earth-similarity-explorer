import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import { PointCloudLayer } from "@deck.gl/layers";
import type { Device, Texture } from "@luma.gl/core";
import { Geometry, Model } from "@luma.gl/engine";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "./release";
import {
  CLOUD_HIGHLIGHT_MIX,
  CLOUD_MIN_BRIGHTNESS,
  CLOUD_MIN_POINT_PX,
  CLOUD_SATURATION,
  CODE_TEXTURE_WIDTH,
  SCORE_LEVEL_MAX,
} from "./settings";

// This extension adds GPU code to a SquarePointCloudLayer of a selection's pixels. It
// places each point at the sum of its stage-1 and its stage-2 code's cloud position plus
// its offset within the pixels of its code pair, draws it as a square of its pixel's
// ground size, and colours it by the latest search like the map, the clicked code pair in
// the view's accent and the highlight as a tint of the point's true colour.

/** The extra props a layer with this extension takes. */
export type CloudExtensionProps = {
  // The release the points belong to, for its number of stage-1 codes and score bounds
  release: ReleaseMetadata | null;
  // Three 16-bit floats per stage-1 code and then per stage-2 code, from createPositionTexture
  positionTexture: Texture | null;
  // One 16-bit score level per stage-1 and per stage-2 code, from createScoreTexture
  stage1ScoreTexture: Texture | null;
  stage2ScoreTexture: Texture | null;
  // Similarity at or above which a point is highlighted (infinity highlights nothing)
  threshold: number;
  // Whether a search has scored the codes
  searched: boolean;
  // The clicked stage-1 and stage-2 code, or null when no pixel was clicked
  queryCodes: [number, number] | null;
  // The view's accent colour (red, green, blue from 0 to 255)
  accentColor: [number, number, number];
  // Scene metres that a cloud position of 1 stands for
  halfWidth: number;
  // Side of a point's square in scene metres, its pixel's width on the map
  pixelSize: number;
};

type Vec4 = [number, number, number, number];
// Values the GPU code reads. Uniforms are single values, bindings are textures.
type CloudUniforms = {
  accentColor: Vec4;
  threshold: number;
  halfWidth: number;
  pixelSize: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  stage1Count: number;
  searched: number;
  queryStage1Code: number;
  queryStage2Code: number;
};
type CloudBindings = {
  cloud_positions: Texture;
  cloud_stage1Scores: Texture;
  cloud_stage2Scores: Texture;
};

// GPU code (GLSL) shared by the whole vertex shader. The order of the values in the
// uniform block must match uniformTypes below.
const vs = /* glsl */ `\
layout(std140) uniform cloudUniforms {
  vec4 accentColor;
  float threshold;
  float halfWidth;
  float pixelSize;
  float stage1ScoreBound;
  float stage2ScoreBound;
  int stage1Count;
  int searched;
  int queryStage1Code;
  int queryStage2Code;
} cloud;

uniform sampler2D cloud_positions;
uniform highp usampler2D cloud_stage1Scores;
uniform highp usampler2D cloud_stage2Scores;

// Per-point values in addition to the layer's position and colour
in vec2 instanceCodes;
in float instanceInverseLengths;
in vec3 instanceStackOffsets;

// The texel of the code with this index, which sits at column index % width and row
// index / width
ivec2 cloud_texel(int index) {
  return ivec2(index % ${CODE_TEXTURE_WIDTH}, index / ${CODE_TEXTURE_WIDTH});
}

// The score of a code, its level (0 to 65535) decoded onto minus to plus the stage's
// score bound
float cloud_score(highp usampler2D scores, int code, float bound) {
  uint level = texelFetch(scores, cloud_texel(code), 0).r;
  return float(level) / ${SCORE_LEVEL_MAX}.0 * 2.0 * bound - bound;
}
`;

const cloudModule = {
  name: "cloud",
  vs,
  inject: {
    // The square's corners are placed with its position below, so deck.gl adds no size
    // of its own
    "vs:DECKGL_FILTER_SIZE": /* glsl */ `
      size = vec3(0.0);
    `,
    // Runs for every corner of every point's square after deck.gl has placed the point on
    // the screen, and replaces where the corner lies
    "vs:DECKGL_FILTER_GL_POSITION": /* glsl */ `
      // Add the positions of the point's stage-1 code and stage-2 code (the stage-2 codes
      // follow the stage-1 codes in the texture) and the point's offset within its code
      // pair, scaled to scene metres
      int stage1Code = int(instanceCodes.x);
      int stage2Code = int(instanceCodes.y);
      vec3 cloudPosition = (
        texelFetch(cloud_positions, cloud_texel(stage1Code), 0).xyz
        + texelFetch(cloud_positions, cloud_texel(cloud.stage1Count + stage2Code), 0).xyz
        + instanceStackOffsets
      ) * cloud.halfWidth;
      vec4 centre = project_position_to_clipspace(cloudPosition, vec3(0.0), vec3(0.0));
      // The square's side in screen pixels, its pixel's ground size as seen at its depth,
      // at least CLOUD_MIN_POINT_PX. deck.gl's sizes in pixels hold at the camera's focal
      // distance, and a point at depth w appears focalDistance / w times as large.
      float sidePixels = max(
        project_size_to_pixel(cloud.pixelSize) * project.focalDistance / centre.w,
        ${CLOUD_MIN_POINT_PX.toFixed(1)}
      );
      // Move this corner from the centre by half the side (geometry.uv is ±1 at the
      // corners). Multiplied by w / focalDistance, the GPU's division by the depth w leaves
      // exactly sidePixels on screen for every point, near or far.
      position = centre;
      position.xy += project_pixel_size_to_clipspace(geometry.uv * sidePixels / 2.0)
        * centre.w / project.focalDistance;
    `,
    // A square needs no round cut-out, which the layer's fragment shader makes where this
    // value lies beyond 1 from the centre
    "vs:#main-end": /* glsl */ `
      unitPosition = vec2(0.0);
    `,
    // The clicked code pair and the highlight over the point's true colour, as on the map
    "vs:DECKGL_FILTER_COLOR": /* glsl */ `
      // Lift the brightness (the brightest channel) onto CLOUD_MIN_BRIGHTNESS to 1, so dark
      // points stand out from the background. The value is written with decimals, since
      // GLSL doesn't add an integer to a float.
      float minBrightness = ${CLOUD_MIN_BRIGHTNESS.toFixed(3)};
      float brightness = max(max(color.r, color.g), color.b);
      float liftedBrightness = minBrightness + (1.0 - minBrightness) * brightness;
      // Multiply all channels by the same factor, which keeps the colour's hue and
      // saturation (a black point becomes grey at the lowest brightness)
      color.rgb = brightness > 0.0
        ? color.rgb * (liftedBrightness / brightness)
        : vec3(minBrightness);
      // Move the colour away from its grey of the same brightness by CLOUD_SATURATION
      float luminance = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      color.rgb = clamp(mix(vec3(luminance), color.rgb, ${CLOUD_SATURATION.toFixed(3)}), 0.0, 1.0);
      int pointStage1Code = int(instanceCodes.x);
      int pointStage2Code = int(instanceCodes.y);
      if (pointStage1Code == cloud.queryStage1Code && pointStage2Code == cloud.queryStage2Code) {
        color = cloud.accentColor;
      } else if (cloud.searched == 1) {
        // Add the point's two scores and multiply by its inverse length to get its similarity
        float similarity = (
          cloud_score(cloud_stage1Scores, pointStage1Code, cloud.stage1ScoreBound)
          + cloud_score(cloud_stage2Scores, pointStage2Code, cloud.stage2ScoreBound)
        ) * instanceInverseLengths;
        // Tint a highlighted point with the accent, so it keeps a trace of its true colour
        if (similarity >= cloud.threshold) {
          color.rgb = mix(color.rgb, cloud.accentColor.rgb, ${CLOUD_HIGHLIGHT_MIX.toFixed(3)});
        }
      }
    `,
  },
  uniformTypes: {
    accentColor: "vec4<f32>",
    threshold: "f32",
    halfWidth: "f32",
    pixelSize: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    stage1Count: "i32",
    searched: "i32",
    queryStage1Code: "i32",
    queryStage2Code: "i32",
  },
  getUniforms: (props?: Partial<CloudUniforms & CloudBindings>) => props ?? {},
} as const satisfies ShaderModule<
  CloudUniforms & CloudBindings,
  CloudUniforms,
  CloudBindings
>;

/** Turn a colour from 0 to 255 into the GPU's 0 to 1, fully opaque. */
function toVec4([red, green, blue]: [number, number, number]): Vec4 {
  return [red / 255, green / 255, blue / 255, 1];
}

/** Places the points of a PointCloudLayer in the cloud by their codes, and colours them by the latest search. */
export class CloudExtension extends LayerExtension {
  static extensionName = "CloudExtension";
  static defaultProps = {
    release: null,
    positionTexture: null,
    stage1ScoreTexture: null,
    stage2ScoreTexture: null,
    threshold: Number.POSITIVE_INFINITY,
    searched: false,
    queryCodes: null,
    accentColor: [255, 255, 255],
    halfWidth: 1,
    pixelSize: 1,
  };

  /** Add the cloud module to the layer's shaders. */
  getShaders() {
    return { modules: [cloudModule] };
  }

  /** Add the codes, the inverse length and the offset of each point as attributes. */
  initializeState(this: Layer<CloudExtensionProps>) {
    // With binary data, deck.gl takes them from data.attributes.getCodes,
    // getInverseLength and getStackOffset without a JavaScript call per point
    this.getAttributeManager()?.addInstanced({
      instanceCodes: { size: 2, accessor: "getCodes" },
      instanceInverseLengths: { size: 1, accessor: "getInverseLength" },
      instanceStackOffsets: { size: 3, accessor: "getStackOffset" },
    });
  }

  /** Hand the textures and values to the GPU before each draw. */
  draw(this: Layer<CloudExtensionProps>) {
    const {
      release,
      positionTexture,
      stage1ScoreTexture,
      stage2ScoreTexture,
      threshold,
      searched,
      queryCodes,
      accentColor,
      halfWidth,
      pixelSize,
    } = this.props;
    if (
      !release ||
      !positionTexture ||
      !stage1ScoreTexture ||
      !stage2ScoreTexture
    ) {
      return;
    }
    this.setShaderModuleProps({
      // The points keep their true colour. deck.gl lights a point cloud with default lights
      // whose highlight moves with the camera, also with the layer's material set to false
      // (which keeps the material's defaults), while an unlit material skips the lighting.
      gouraudMaterial: { unlit: true },
      cloud: {
        cloud_positions: positionTexture,
        cloud_stage1Scores: stage1ScoreTexture,
        cloud_stage2Scores: stage2ScoreTexture,
        threshold,
        halfWidth,
        pixelSize,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        stage1Count: release.stage1_codes,
        searched: searched ? 1 : 0,
        // −1 matches no code, so without a clicked pixel no point gets the query colour
        queryStage1Code: queryCodes?.[0] ?? -1,
        queryStage2Code: queryCodes?.[1] ?? -1,
        accentColor: toVec4(accentColor),
      },
    });
  }
}

/** Put each code's three 16-bit float positions into a texture that the GPU looks up by code, the stage-1 codes first. */
export function createPositionTexture(
  device: Device,
  positions: Uint16Array,
): Texture {
  // Four half floats (x, y, z and an unused fourth) per code in rows of
  // CODE_TEXTURE_WIDTH codes, as many rows as needed
  const codeCount = positions.length / 3;
  const height = Math.ceil(codeCount / CODE_TEXTURE_WIDTH);
  const data = new Uint16Array(CODE_TEXTURE_WIDTH * height * 4);
  for (let code = 0; code < codeCount; code++) {
    data.set(positions.subarray(3 * code, 3 * code + 3), 4 * code);
  }
  // No mipmaps and no filtering, so each texel stays one code
  const texture = device.createTexture({
    format: "rgba16float",
    width: CODE_TEXTURE_WIDTH,
    height,
    mipLevels: 1,
    sampler: { minFilter: "nearest", magFilter: "nearest" },
  });
  texture.writeData(data);
  return texture;
}

/** A PointCloudLayer whose points are squares instead of circles, for CloudExtension to size and place. */
export class SquarePointCloudLayer<
  ExtraProps extends object = object,
> extends PointCloudLayer<unknown, ExtraProps> {
  static layerName = "SquarePointCloudLayer";

  /** Return the layer's model with a square of two triangles from −1 to 1 as each point's shape. */
  protected _getModel(): Model {
    // The square's corners as x, y, z, the lower-right triangle and then the upper-left
    const corners = [
      -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0,
    ];
    // The rest as in PointCloudLayer, one square drawn per point. deck.gl's own shader
    // assembler adds the DECKGL_FILTER functions that the layer's shaders call, also when
    // this model comes from another bundle of luma.gl than deck.gl's.
    return new Model(this.context.device, {
      ...this.getShaders(),
      shaderAssembler: this.context.shaderAssembler,
      id: this.props.id,
      bufferLayout: this.getAttributeManager()?.getBufferLayouts(),
      geometry: new Geometry({
        topology: "triangle-list",
        attributes: { positions: new Float32Array(corners) },
      }),
      isInstanced: true,
    });
  }
}

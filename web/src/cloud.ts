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

// This extension adds GPU code to a SquarePointCloudLayer of the pixels in view. It
// places each point between a start and an end place, each either its pixel on the map or
// its place in the cloud. That place is the point's inverse length times the sum of its
// stage-1 and its stage-2 code's cloud position, minus the cloud's centre, plus the
// point's offset within the pixels of its code pair. On the way the points burst apart and drift in swirls. Each
// point is drawn as a square of its pixel's ground size and coloured by the latest search
// like the map, with the highlight as a tint of the point's true colour.

/** The extra props a layer with this extension takes. */
export type CloudExtensionProps = {
  // The release the points belong to, for its number of stage-1 codes and score bounds
  release: ReleaseMetadata | null;
  // Three float32 positions per stage-1 code and then per stage-2 code, from
  // createPositionTexture, for the cloud the points come from and the cloud they go to
  startPositionTexture: Texture | null;
  endPositionTexture: Texture | null;
  // The cloud's centre in cloud units. A switch moves between the map and one cloud, so
  // one centre serves both position textures.
  centre: [number, number, number];
  // Whether the points start and end in a cloud (true) or on the map (false)
  startCloud: boolean;
  endCloud: boolean;
  // How far the points have moved from their start to their end place (0 to 1)
  settle: number;
  // Strength of the burst and of the swirls (0 to 1), and the distance in scene metres
  // that a strength of 1 moves a point
  burst: number;
  swirl: number;
  scatterSize: number;
  // Seconds since the switch began, which move the swirls, and four random numbers (0 to
  // 1) and a direction that make each switch's swirls and burst its own
  time: number;
  seed: [number, number, number, number];
  swipe: [number, number, number];
  // How much of the cloud's brightness and saturation the points' colours take (0 on the
  // map, 1 in the cloud)
  colorMix: number;
  // One 16-bit score level per stage-1 and per stage-2 code, from createScoreTexture, for
  // the latest search and for the search before it
  stage1ScoreTexture: Texture | null;
  stage2ScoreTexture: Texture | null;
  previousStage1ScoreTexture: Texture | null;
  previousStage2ScoreTexture: Texture | null;
  // Similarity at or above which a point is highlighted (infinity highlights nothing), for
  // both searches, whether each has scored the codes, and how far the latest highlight
  // has faded in (0 to 1)
  threshold: number;
  previousThreshold: number;
  searched: boolean;
  previousSearched: boolean;
  fade: number;
  // The point clicked in the cloud, or -1 for none
  selectedPoint: number;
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
  centre: Vec4;
  seed: Vec4;
  swipe: Vec4;
  threshold: number;
  previousThreshold: number;
  fade: number;
  settle: number;
  burst: number;
  swirl: number;
  scatterSize: number;
  time: number;
  colorMix: number;
  halfWidth: number;
  pixelSize: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  stage1Count: number;
  searched: number;
  previousSearched: number;
  startCloud: number;
  endCloud: number;
  selectedPoint: number;
};
type CloudBindings = {
  cloud_startPositions: Texture;
  cloud_endPositions: Texture;
  cloud_stage1Scores: Texture;
  cloud_stage2Scores: Texture;
  cloud_previousStage1Scores: Texture;
  cloud_previousStage2Scores: Texture;
};

// GPU code (GLSL) shared by the whole vertex shader. The order of the values in the
// uniform block must match uniformTypes below.
const vs = /* glsl */ `\
layout(std140) uniform cloudUniforms {
  vec4 accentColor;
  vec4 centre;
  vec4 seed;
  vec4 swipe;
  float threshold;
  float previousThreshold;
  float fade;
  float settle;
  float burst;
  float swirl;
  float scatterSize;
  float time;
  float colorMix;
  float halfWidth;
  float pixelSize;
  float stage1ScoreBound;
  float stage2ScoreBound;
  int stage1Count;
  int searched;
  int previousSearched;
  int startCloud;
  int endCloud;
  int selectedPoint;
} cloud;

uniform sampler2D cloud_startPositions;
uniform sampler2D cloud_endPositions;
uniform highp usampler2D cloud_stage1Scores;
uniform highp usampler2D cloud_stage2Scores;
uniform highp usampler2D cloud_previousStage1Scores;
uniform highp usampler2D cloud_previousStage2Scores;

// Per-point values in addition to the layer's position and colour
in vec2 instanceCodes;
in float instanceInverseLengths;
in vec3 instanceStackOffsets;
in float instanceSelected;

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

// The point's place in a cloud in scene metres. Add the positions of the point's stage-1
// code and stage-2 code (the stage-2 codes follow the stage-1 codes in the texture),
// multiply by the point's inverse length, and move the cloud's centre to the origin. Then
// add the point's offset within its code pair.
vec3 cloud_place(sampler2D positions) {
  int stage1Code = int(instanceCodes.x);
  int stage2Code = int(instanceCodes.y);
  vec3 codeSum = texelFetch(positions, cloud_texel(stage1Code), 0).xyz
    + texelFetch(positions, cloud_texel(cloud.stage1Count + stage2Code), 0).xyz;
  return (
    instanceInverseLengths * codeSum - cloud.centre.xyz + instanceStackOffsets
  ) * cloud.halfWidth;
}

// A random number from 0 to 1 for each point and salt (an integer hash of the point's
// number), the same in every frame
float cloud_random(uint salt) {
  uint x = uint(gl_InstanceID) * 4u + salt;
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return float(x & 0xffffffu) / 16777215.0;
}

// The point's similarity to one search's query. Add its two scores and multiply by its
// inverse length.
float cloud_similarity(highp usampler2D stage1Scores, highp usampler2D stage2Scores) {
  return (
    cloud_score(stage1Scores, int(instanceCodes.x), cloud.stage1ScoreBound)
    + cloud_score(stage2Scores, int(instanceCodes.y), cloud.stage2ScoreBound)
  ) * instanceInverseLengths;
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
      // Move the point from its start to its end place, each its pixel on the map (its
      // position, which deck.gl hands on as the world position) or its place in a cloud
      vec3 startPlace = cloud.startCloud == 1 ? cloud_place(cloud_startPositions) : geometry.worldPosition;
      vec3 endPlace = cloud.endCloud == 1 ? cloud_place(cloud_endPositions) : geometry.worldPosition;
      vec3 placed = mix(startPlace, endPlace, cloud.settle);
      // Burst each point away along its own random direction, leaning towards this
      // switch's swipe, by a random share of the burst
      vec3 random = vec3(cloud_random(0u), cloud_random(1u), cloud_random(2u)) * 2.0 - 1.0;
      vec3 burstDirection = normalize(random + cloud.swipe.xyz);
      // Drift in swirls, a smooth flow through space that moves with time. Points close
      // together drift alike, like smoke, and the random phases make each switch differ.
      vec3 flow = placed / cloud.scatterSize * 0.4;
      vec3 swirlDirection = vec3(
        sin(flow.y * 1.3 + flow.z * 0.4 + cloud.time * 1.1 + cloud.seed.x * 6.2832 + random.x),
        sin(flow.z * 1.7 + flow.x * 0.6 + cloud.time * 0.9 + cloud.seed.y * 6.2832 + random.y),
        sin(flow.x * 1.1 + flow.y * 0.5 + cloud.time * 1.3 + cloud.seed.z * 6.2832 + random.z)
      );
      placed += (
        burstDirection * cloud.burst * (0.35 + 0.65 * cloud_random(3u))
        + swirlDirection * cloud.swirl
      ) * cloud.scatterSize;
      vec4 centre = project_position_to_clipspace(placed, vec3(0.0), vec3(0.0));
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
    // The selection and the highlight over the point's true colour, as on the map
    "vs:DECKGL_FILTER_COLOR": /* glsl */ `
      // Lift the brightness (the brightest channel) onto CLOUD_MIN_BRIGHTNESS to 1, so dark
      // points stand out from the background. The value is written with decimals, since
      // GLSL doesn't add an integer to a float.
      float minBrightness = ${CLOUD_MIN_BRIGHTNESS.toFixed(3)};
      float brightness = max(max(color.r, color.g), color.b);
      float liftedBrightness = minBrightness + (1.0 - minBrightness) * brightness;
      // Multiply all channels by the same factor, which keeps the colour's hue and
      // saturation (a black point becomes grey at the lowest brightness)
      vec3 cloudColor = brightness > 0.0
        ? color.rgb * (liftedBrightness / brightness)
        : vec3(minBrightness);
      // Move the colour away from its grey of the same brightness by CLOUD_SATURATION
      float luminance = dot(cloudColor, vec3(0.2126, 0.7152, 0.0722));
      cloudColor = clamp(mix(vec3(luminance), cloudColor, ${CLOUD_SATURATION.toFixed(3)}), 0.0, 1.0);
      // On the map the points keep the imagery's colour, in the cloud they take the
      // adjusted one
      color.rgb = mix(color.rgb, cloudColor, cloud.colorMix);
      if (gl_InstanceID == cloud.selectedPoint || instanceSelected > 0.5) {
        color.rgb = cloud.accentColor.rgb;
      } else {
        // Tint a highlighted point with the accent, so it keeps a trace of its true
        // colour, and fade from the previous search's tint to the latest one's
        vec3 tinted = mix(color.rgb, cloud.accentColor.rgb, ${CLOUD_HIGHLIGHT_MIX.toFixed(3)});
        bool highlighted = cloud.searched == 1
          && cloud_similarity(cloud_stage1Scores, cloud_stage2Scores) >= cloud.threshold;
        bool previousHighlighted = cloud.previousSearched == 1 && cloud.fade < 1.0
          && cloud_similarity(cloud_previousStage1Scores, cloud_previousStage2Scores) >= cloud.previousThreshold;
        color.rgb = mix(
          previousHighlighted ? tinted : color.rgb,
          highlighted ? tinted : color.rgb,
          cloud.fade
        );
      }
    `,
  },
  uniformTypes: {
    accentColor: "vec4<f32>",
    centre: "vec4<f32>",
    seed: "vec4<f32>",
    swipe: "vec4<f32>",
    threshold: "f32",
    previousThreshold: "f32",
    fade: "f32",
    settle: "f32",
    burst: "f32",
    swirl: "f32",
    scatterSize: "f32",
    time: "f32",
    colorMix: "f32",
    halfWidth: "f32",
    pixelSize: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    stage1Count: "i32",
    searched: "i32",
    previousSearched: "i32",
    startCloud: "i32",
    endCloud: "i32",
    selectedPoint: "i32",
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

/** Moves the points of a PointCloudLayer between the map and the cloud by their codes, and colours them by the latest search. */
export class CloudExtension extends LayerExtension {
  static extensionName = "CloudExtension";
  static defaultProps = {
    release: null,
    startPositionTexture: null,
    endPositionTexture: null,
    centre: [0, 0, 0],
    startCloud: false,
    endCloud: true,
    settle: 1,
    burst: 0,
    swirl: 0,
    scatterSize: 1,
    time: 0,
    seed: [0, 0, 0, 0],
    swipe: [0, 0, 1],
    colorMix: 1,
    stage1ScoreTexture: null,
    stage2ScoreTexture: null,
    previousStage1ScoreTexture: null,
    previousStage2ScoreTexture: null,
    threshold: Number.POSITIVE_INFINITY,
    previousThreshold: Number.POSITIVE_INFINITY,
    searched: false,
    previousSearched: false,
    fade: 1,
    selectedPoint: -1,
    accentColor: [255, 255, 255],
    halfWidth: 1,
    pixelSize: 1,
  };

  /** Add the cloud module to the layer's shaders. */
  getShaders() {
    return { modules: [cloudModule] };
  }

  /** Add the codes, the inverse length, the offset and the selection of each point as attributes. */
  initializeState(this: Layer<CloudExtensionProps>) {
    // With binary data, deck.gl takes them from data.attributes.getCodes,
    // getInverseLength, getStackOffset and getSelected without a JavaScript call per point
    this.getAttributeManager()?.addInstanced({
      instanceCodes: { size: 2, accessor: "getCodes" },
      instanceInverseLengths: { size: 1, accessor: "getInverseLength" },
      instanceStackOffsets: { size: 3, accessor: "getStackOffset" },
      instanceSelected: { size: 1, accessor: "getSelected" },
    });
  }

  /** Hand the textures and values to the GPU before each draw. */
  draw(this: Layer<CloudExtensionProps>) {
    const props = this.props;
    const {
      release,
      startPositionTexture,
      endPositionTexture,
      stage1ScoreTexture,
      stage2ScoreTexture,
    } = props;
    // A missing position texture is never read, since its place is the map, but its
    // slot still needs a texture
    const anyPositions = startPositionTexture ?? endPositionTexture;
    if (
      !release ||
      !anyPositions ||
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
        cloud_startPositions: startPositionTexture ?? anyPositions,
        cloud_endPositions: endPositionTexture ?? anyPositions,
        cloud_stage1Scores: stage1ScoreTexture,
        cloud_stage2Scores: stage2ScoreTexture,
        // Without a previous search the latest scores fill its slots
        cloud_previousStage1Scores:
          props.previousStage1ScoreTexture ?? stage1ScoreTexture,
        cloud_previousStage2Scores:
          props.previousStage2ScoreTexture ?? stage2ScoreTexture,
        threshold: props.threshold,
        previousThreshold: props.previousThreshold,
        fade: props.fade,
        settle: props.settle,
        burst: props.burst,
        swirl: props.swirl,
        scatterSize: props.scatterSize,
        time: props.time,
        seed: props.seed,
        swipe: [...props.swipe, 0],
        colorMix: props.colorMix,
        halfWidth: props.halfWidth,
        pixelSize: props.pixelSize,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        stage1Count: release.stage1_codes,
        searched: props.searched ? 1 : 0,
        previousSearched: props.previousSearched ? 1 : 0,
        startCloud: props.startCloud ? 1 : 0,
        endCloud: props.endCloud ? 1 : 0,
        selectedPoint: props.selectedPoint,
        accentColor: toVec4(props.accentColor),
        centre: [...props.centre, 0],
      },
    });
  }
}

/** Return a point's place in the cloud in scene metres, the same sum as on the GPU. */
export function getCloudPlace(
  positions: Float32Array,
  stage1Count: number,
  codes: [number, number],
  inverseLength: number,
  centre: [number, number, number],
  stackOffset: [number, number, number],
  halfWidth: number,
): [number, number, number] {
  const [stage1Code, stage2Code] = codes;
  return [0, 1, 2].map(
    (axis) =>
      (inverseLength *
        (positions[3 * stage1Code + axis] +
          positions[3 * (stage1Count + stage2Code) + axis]) -
        centre[axis] +
        stackOffset[axis]) *
      halfWidth,
  ) as [number, number, number];
}

/** Put each code's three float32 positions into a texture that the GPU looks up by code, the stage-1 codes first. */
export function createPositionTexture(
  device: Device,
  positions: Float32Array,
): Texture {
  // Four floats (x, y, z and an unused fourth) per code in rows of CODE_TEXTURE_WIDTH
  // codes, as many rows as needed
  const codeCount = positions.length / 3;
  const height = Math.ceil(codeCount / CODE_TEXTURE_WIDTH);
  const data = new Float32Array(CODE_TEXTURE_WIDTH * height * 4);
  for (let code = 0; code < codeCount; code++) {
    data.set(positions.subarray(3 * code, 3 * code + 3), 4 * code);
  }
  // No mipmaps and no filtering, so each texel stays one code
  const texture = device.createTexture({
    format: "rgba32float",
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

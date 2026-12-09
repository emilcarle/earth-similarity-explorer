import type { Layer } from "@deck.gl/core";
import { LayerExtension } from "@deck.gl/core";
import { PointCloudLayer } from "@deck.gl/layers";
import type { Device, Texture } from "@luma.gl/core";
import { Geometry, Model } from "@luma.gl/engine";
import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseMetadata } from "../../data/release";
import {
  CLOUD_HALO_PX,
  CLOUD_MIN_BRIGHTNESS,
  CLOUD_MIN_POINT_PX,
  CLOUD_SATURATION,
  CODE_TEXTURE_WIDTH,
  SCORE_LEVEL_MAX,
} from "../../settings";
import {
  CLOUD_HALO_OPACITY,
  CLOUD_SELECTED_MIX,
  SELECTED_COLOR,
} from "../../theme/colors";
import { type OverlayUniforms, overlayModule } from "../shaders/overlay";

// This extension adds GPU code to a SquarePointCloudLayer of the pixels in view. It
// places each point between a start and an end place, each either its pixel on the map or
// its place in the cloud. That place is the point's inverse length times the sum of its
// stage-1 and its stage-2 code's cloud position, minus the cloud's centre, plus the
// point's offset within the pixels of its code pair. On the way the points burst apart
// and drift in swirls. Each point is drawn as a square of its pixel's ground size and
// coloured by the overlay like the map. In halo mode the layer draws a soft glow around
// each selected point instead, under the points.

/** The extra props a layer with this extension takes. */
export type CloudExtensionProps = {
  // The release the points belong to, for its number of stage-1 codes and score bounds
  release: ReleaseMetadata | null;
  // Three float32 positions per stage-1 code and then per stage-2 code, from
  // createPositionTexture, for the cloud the points come from and the cloud they go to
  startPositionTexture: Texture | null;
  endPositionTexture: Texture | null;
  // The centre of the cloud the points come from and of the cloud they go to, in cloud
  // units
  startCentre: [number, number, number];
  endCentre: [number, number, number];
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
  // map, 1 in the cloud), and how grey the overlay shows them (0 to 1)
  colorMix: number;
  grey: number;
  // The scores of every code, from createScoreTexture, for the latest search and for the
  // search before it
  scoreTexture: Texture | null;
  previousScoreTexture: Texture | null;
  // Similarity at or above which a point is lit, for both searches, whether each has
  // scored the codes, and how far the latest highlight has faded in (0 to 1)
  threshold: number;
  previousThreshold: number;
  searched: boolean;
  previousSearched: boolean;
  fade: number;
  // Whether the layer draws the halos of the selected points instead of the points
  halo: boolean;
  // Scene metres that a cloud position of 1 stands for
  halfWidth: number;
  // Side of a point's square in scene metres, its pixel's width on the map
  pixelSize: number;
  // The overlay module's values, the same as the map's
  overlayProps: OverlayUniforms | null;
};

type Vec4 = [number, number, number, number];
// Values the GPU code reads. Uniforms are single values, bindings are textures.
type CloudUniforms = {
  startCentre: Vec4;
  endCentre: Vec4;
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
  grey: number;
  halfWidth: number;
  pixelSize: number;
  stage1ScoreBound: number;
  stage2ScoreBound: number;
  stage1Count: number;
  stage2Bits: number;
  searched: number;
  previousSearched: number;
  startCloud: number;
  endCloud: number;
  halo: number;
};
type CloudBindings = {
  cloud_startPositions: Texture;
  cloud_endPositions: Texture;
  cloud_scores: Texture;
  cloud_previousScores: Texture;
};

// The uniform block, which both the vertex and the fragment shader read. The order of the
// values must match uniformTypes below, and each is highp, so both shaders read the block
// alike.
const uniformBlock = /* glsl */ `\
layout(std140) uniform cloudUniforms {
  highp vec4 startCentre;
  highp vec4 endCentre;
  highp vec4 seed;
  highp vec4 swipe;
  highp float threshold;
  highp float previousThreshold;
  highp float fade;
  highp float settle;
  highp float burst;
  highp float swirl;
  highp float scatterSize;
  highp float time;
  highp float colorMix;
  highp float grey;
  highp float halfWidth;
  highp float pixelSize;
  highp float stage1ScoreBound;
  highp float stage2ScoreBound;
  highp int stage1Count;
  highp int stage2Bits;
  highp int searched;
  highp int previousSearched;
  highp int startCloud;
  highp int endCloud;
  highp int halo;
} cloud;
`;

// GPU code (GLSL) shared by the whole vertex shader
const vs = /* glsl */ `\
${uniformBlock}
uniform sampler2D cloud_startPositions;
uniform sampler2D cloud_endPositions;
uniform highp usampler2D cloud_scores;
uniform highp usampler2D cloud_previousScores;

// Per-point values in addition to the layer's position and colour
in vec2 instanceCodes;
in float instanceInverseLengths;
in vec3 instanceStackOffsets;
in float instanceSelected;
in vec2 instanceClasses;

// The texel of the code with this index, which sits at column index % width and row
// index / width
ivec2 cloud_texel(int index) {
  return ivec2(index % ${CODE_TEXTURE_WIDTH}, index / ${CODE_TEXTURE_WIDTH});
}

// The score of the code at an index of the score texture, its level (0 to
// SCORE_LEVEL_MAX) decoded onto minus to plus the stage's score bound
float cloud_score(highp usampler2D scores, int index, float bound) {
  uint level = texelFetch(scores, cloud_texel(index), 0).r;
  return float(level) / ${SCORE_LEVEL_MAX}.0 * 2.0 * bound - bound;
}

// The point's place in a cloud in scene metres. Add the positions of the point's stage-1
// code and stage-2 code (the stage-2 codes follow the stage-1 codes in the texture),
// multiply by the point's inverse length, and move the cloud's centre to the origin. Then
// add the point's offset within its code pair.
vec3 cloud_place(sampler2D positions, vec3 centre) {
  int stage1Code = int(instanceCodes.x);
  int stage2Code = int(instanceCodes.y);
  vec3 codeSum = texelFetch(positions, cloud_texel(stage1Code), 0).xyz
    + texelFetch(positions, cloud_texel(cloud.stage1Count + stage2Code), 0).xyz;
  return (instanceInverseLengths * codeSum - centre + instanceStackOffsets) * cloud.halfWidth;
}

// A random number from 0 to 1 for each point and salt (an integer hash of the point's
// number), the same in every frame
float cloud_random(uint salt) {
  return float(overlay_hash(uint(gl_InstanceID) * 4u + salt) & 0xffffffu) / 16777215.0;
}

// The point's similarity to one search's query. Add its two scores (the stage-2 codes
// follow the stage-1 codes in the texture) and multiply by its inverse length.
float cloud_similarity(highp usampler2D scores) {
  return (
    cloud_score(scores, int(instanceCodes.x), cloud.stage1ScoreBound)
    + cloud_score(scores, cloud.stage1Count + int(instanceCodes.y), cloud.stage2ScoreBound)
  ) * instanceInverseLengths;
}
`;

// GPU code (GLSL) shared by the whole fragment shader
const fs = uniformBlock;

const cloudModule = {
  name: "cloud",
  vs,
  fs,
  dependencies: [overlayModule],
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
      vec3 startPlace = cloud.startCloud == 1 ? cloud_place(cloud_startPositions, cloud.startCentre.xyz) : geometry.worldPosition;
      vec3 endPlace = cloud.endCloud == 1 ? cloud_place(cloud_endPositions, cloud.endCentre.xyz) : geometry.worldPosition;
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
      // A halo reaches CLOUD_HALO_PX beyond the square, and only selected points have one
      if (cloud.halo == 1) {
        sidePixels += ${(2 * CLOUD_HALO_PX).toFixed(1)};
        if (instanceSelected < 0.5) {
          centre = vec4(2.0, 2.0, 2.0, 1.0);
        }
      }
      // Move this corner from the centre by half the side (geometry.uv is ±1 at the
      // corners). Multiplied by w / focalDistance, the GPU's division by the depth w leaves
      // exactly sidePixels on screen for every point, near or far.
      position = centre;
      position.xy += project_pixel_size_to_clipspace(geometry.uv * sidePixels / 2.0)
        * centre.w / project.focalDistance;
    `,
    // A square needs no round cut-out, which the layer's fragment shader makes where this
    // value lies beyond 1 from the centre. A halo is round.
    "vs:#main-end": /* glsl */ `
      if (cloud.halo == 0) {
        unitPosition = vec2(0.0);
      }
    `,
    // The overlay's colours over the point's true colour, as on the map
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
      // adjusted one, both greyed as the overlay shows the imagery
      vec3 base = overlay_grey(mix(color.rgb, cloudColor, cloud.colorMix), cloud.grey);
      // Paint the overlay and its highlight, crossfading from the previous search to the
      // latest, and from the previous overlay to the current one
      int packedId = (int(instanceCodes.x) << cloud.stage2Bits) | int(instanceCodes.y);
      // The attribute reads the place of the class's colour plus 1 and its probability,
      // both as 0 to 1
      float classColor = instanceClasses.x * 255.0;
      float probability = instanceClasses.y;
      bool searched = cloud.searched == 1;
      float similarity = searched ? cloud_similarity(cloud_scores) : -1e9;
      bool lit = searched && similarity >= cloud.threshold;
      vec4 painted = overlay_layer(overlay.overlay, lit, similarity, searched, packedId, classColor, probability);
      if (cloud.fade < 1.0 && cloud.previousSearched == 1) {
        float previousSimilarity = cloud_similarity(cloud_previousScores);
        painted = overlay_mix(
          overlay_layer(overlay.overlay, previousSimilarity >= cloud.previousThreshold, previousSimilarity, true, packedId, classColor, probability),
          painted,
          cloud.fade
        );
      }
      if (overlay.overlayFade < 1.0) {
        painted = overlay_mix(
          overlay_layer(overlay.previousOverlay, lit, similarity, searched, packedId, classColor, probability),
          painted,
          overlay.overlayFade
        );
      }
      color.rgb = overlay_over(painted, vec4(base, 1.0)).rgb;
      // Selected points take on the selection's colour, and their halo is all of it
      if (instanceSelected > 0.5) {
        color.rgb = mix(color.rgb, ${`vec3(${SELECTED_COLOR.map((channel) => (channel / 255).toFixed(4)).join(", ")})`}, cloud.halo == 1 ? 1.0 : ${CLOUD_SELECTED_MIX.toFixed(3)});
      }
    `,
    // A halo fades from its centre to its rim
    "fs:DECKGL_FILTER_COLOR": /* glsl */ `
      if (cloud.halo == 1) {
        float rim = 1.0 - length(geometry.uv);
        color.a *= ${CLOUD_HALO_OPACITY.toFixed(3)} * rim * rim;
      }
    `,
  },
  uniformTypes: {
    startCentre: "vec4<f32>",
    endCentre: "vec4<f32>",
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
    grey: "f32",
    halfWidth: "f32",
    pixelSize: "f32",
    stage1ScoreBound: "f32",
    stage2ScoreBound: "f32",
    stage1Count: "i32",
    stage2Bits: "i32",
    searched: "i32",
    previousSearched: "i32",
    startCloud: "i32",
    endCloud: "i32",
    halo: "i32",
  },
  getUniforms: (props?: Partial<CloudUniforms & CloudBindings>) => props ?? {},
} as const satisfies ShaderModule<
  CloudUniforms & CloudBindings,
  CloudUniforms,
  CloudBindings
>;

/** Moves the points of a PointCloudLayer between the map and the cloud by their codes, and colours them by the overlay and the latest search. */
export class CloudExtension extends LayerExtension {
  static extensionName = "CloudExtension";
  static defaultProps = {
    release: null,
    startPositionTexture: null,
    endPositionTexture: null,
    startCentre: [0, 0, 0],
    endCentre: [0, 0, 0],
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
    grey: 0,
    scoreTexture: null,
    previousScoreTexture: null,
    threshold: Number.POSITIVE_INFINITY,
    previousThreshold: Number.POSITIVE_INFINITY,
    searched: false,
    previousSearched: false,
    fade: 1,
    halo: false,
    halfWidth: 1,
    pixelSize: 1,
    overlayProps: null,
  };

  /** Add the cloud module, and the overlay module it uses, to the layer's shaders. */
  getShaders() {
    return { modules: [overlayModule, cloudModule] };
  }

  /** Add the codes, the inverse length, the offset, the selection and the most probable class of each point as attributes. */
  initializeState(this: Layer<CloudExtensionProps>) {
    // With binary data, deck.gl takes them from data.attributes.getCodes,
    // getInverseLength, getStackOffset, getSelected and getClasses without a JavaScript
    // call per point
    this.getAttributeManager()?.addInstanced({
      instanceCodes: { size: 2, accessor: "getCodes" },
      instanceInverseLengths: { size: 1, accessor: "getInverseLength" },
      instanceStackOffsets: { size: 3, accessor: "getStackOffset" },
      instanceSelected: { size: 1, accessor: "getSelected" },
      instanceClasses: {
        size: 2,
        type: "unorm8",
        accessor: "getClasses",
      },
    });
  }

  /** Hand the textures and values to the GPU before each draw. */
  draw(this: Layer<CloudExtensionProps>) {
    const props = this.props;
    const {
      release,
      startPositionTexture,
      endPositionTexture,
      scoreTexture,
      overlayProps,
    } = props;
    // A missing position texture is never read, since its place is the map, but its
    // slot still needs a texture
    const anyPositions = startPositionTexture ?? endPositionTexture;
    if (!release || !anyPositions || !scoreTexture || !overlayProps) {
      return;
    }
    this.setShaderModuleProps({
      // The points keep their true colour. deck.gl lights a point cloud with default lights
      // whose highlight moves with the camera, also with the layer's material set to false
      // (which keeps the material's defaults), while an unlit material skips the lighting.
      gouraudMaterial: { unlit: true },
      overlay: overlayProps,
      cloud: {
        cloud_startPositions: startPositionTexture ?? anyPositions,
        cloud_endPositions: endPositionTexture ?? anyPositions,
        cloud_scores: scoreTexture,
        // Without a previous search the latest scores fill its slot
        cloud_previousScores: props.previousScoreTexture ?? scoreTexture,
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
        grey: props.grey,
        halfWidth: props.halfWidth,
        pixelSize: props.pixelSize,
        stage1ScoreBound: release.stage1_score_bound,
        stage2ScoreBound: release.stage2_score_bound,
        stage1Count: release.stage1_codes,
        stage2Bits: release.stage2_bits,
        searched: props.searched ? 1 : 0,
        previousSearched: props.previousSearched ? 1 : 0,
        startCloud: props.startCloud ? 1 : 0,
        endCloud: props.endCloud ? 1 : 0,
        halo: props.halo ? 1 : 0,
        startCentre: [...props.startCentre, 0],
        endCentre: [...props.endCentre, 0],
      },
    });
  }
}

/** Return a point's place in a cloud in scene metres, the same sum as on the GPU. */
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

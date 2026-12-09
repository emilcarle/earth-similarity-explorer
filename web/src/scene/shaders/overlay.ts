import type { ShaderModule } from "@luma.gl/shadertools";
import type { ReleaseLabels } from "../../data/release";
import { OVERLAYS, type Overlay } from "../../settings";
import {
  ASSOCIATION_RAMP,
  CLASS_PALETTE,
  CODE_CHROMA,
  CODE_LIGHTNESS,
  GREY_IMAGERY_BRIGHTNESS,
  HIGHLIGHT_OPACITY,
  OVERLAY_ACCENTS,
  OVERLAY_OPACITY,
  type Rgb,
  SIMILARITY_RAMP,
} from "../../theme/colors";

// One shader module that colours a pixel by the overlay, shared by the code tiles of the
// map (in their fragment shader) and the points of the cloud (in their vertex shader), so
// the same pixel takes the same colour in both views. An overlay paints its colour over
// the imagery, which every overlay but True Colour shows in grey. Highlighted pixels
// take the overlay's accent on top.

/** Return the number the shaders give an overlay, its place in OVERLAYS. */
export function getOverlayNumber(overlay: Overlay): number {
  return OVERLAYS.indexOf(overlay);
}

/** Return how grey an overlay shows the imagery, 0 for its true colours and 1 for grey. */
export function getOverlayGrey(overlay: Overlay): number {
  return overlay === "trueColour" ? 0 : 1;
}

/** Return a 32-bit integer hash of an integer, the same as overlay_hash on the GPU. */
export function hashInteger(value: number): number {
  let x = value >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** Return the OKLCH colour (lightness 0 to 1, chroma, hue in degrees) of a code pair, as the Codes overlay draws it. */
export function getCodeColor(packedId: number): [number, number, number] {
  // The hash's low 16 bits set the hue, the next 8 the lightness and the top 8 the chroma
  const hash = hashInteger(packedId);
  return [
    CODE_LIGHTNESS[0] +
      (((hash >>> 16) & 255) / 255) * (CODE_LIGHTNESS[1] - CODE_LIGHTNESS[0]),
    CODE_CHROMA[0] + ((hash >>> 24) / 255) * (CODE_CHROMA[1] - CODE_CHROMA[0]),
    ((hash & 0xffff) / 65535) * 360,
  ];
}

/** Return the place in CLASS_PALETTE of each class's colour by its ID, its order within its label set. */
export function getClassColorIndexes(labels: ReleaseLabels): number[] {
  const orders = new Map<string, number>();
  return labels.classes.map((labelClass) => {
    const order = orders.get(labelClass.label_set) ?? 0;
    orders.set(labelClass.label_set, order + 1);
    return order % CLASS_PALETTE.length;
  });
}

/** Return the colour of each class of a release by its ID. */
export function getClassColors(labels: ReleaseLabels): Rgb[] {
  return getClassColorIndexes(labels).map((index) => CLASS_PALETTE[index]);
}

/** Write a list of colours as a GLSL array of vec3 from 0 to 1. */
function toGlslColors(colors: Rgb[]): string {
  return `vec3[${colors.length}](${colors
    .map(
      (color) =>
        `vec3(${color.map((channel) => (channel / 255).toFixed(4)).join(", ")})`,
    )
    .join(", ")})`;
}

/** Write a number as a GLSL float. */
function toGlslFloat(value: number): string {
  return value.toFixed(5);
}

// GPU code (GLSL), the same for the vertex and the fragment shader. The order of the values
// in the uniform block must match uniformTypes below, and each is highp, so both shaders
// read the block alike.
const source = /* glsl */ `\
layout(std140) uniform overlayUniforms {
  // The overlay, the one before it and how far the switch between them has gone (0 to 1)
  highp int overlay;
  highp int previousOverlay;
  highp float overlayFade;
  // The area's lowest and highest similarity to the latest search, which span the
  // Similarity overlay's ramp
  highp float similarityLow;
  highp float similarityHigh;
  // Whether the pixels' most probable classes are known
  highp int classesKnown;
} overlay;

// The overlays in the order of OVERLAYS
const int overlay_TRUE_COLOUR = 0;
const int overlay_SELECTION = 1;
const int overlay_SIMILARITY = 2;
const int overlay_CODES = 3;
const int overlay_CLASSES = 4;
const int overlay_ASSOCIATION = 5;

// Each overlay's accent and the opacity of its highlight
const vec3 overlay_accents[6] = ${toGlslColors(OVERLAYS.map((name) => OVERLAY_ACCENTS[name]))};
const float overlay_highlightOpacities[6] = float[6](${OVERLAYS.map((name) => toGlslFloat(HIGHLIGHT_OPACITY[name])).join(", ")});

// The colours the classes take by their order within their label set
const vec3 overlay_palette[${CLASS_PALETTE.length}] = ${toGlslColors(CLASS_PALETTE)};

// A colour on a ramp of evenly spaced stops at t from 0 to 1
vec3 overlay_similarityRamp(float t) {
  const vec3 stops[${SIMILARITY_RAMP.length}] = ${toGlslColors(SIMILARITY_RAMP)};
  float scaled = clamp(t, 0.0, 1.0) * float(${SIMILARITY_RAMP.length - 1});
  int below = min(int(floor(scaled)), ${SIMILARITY_RAMP.length - 2});
  return mix(stops[below], stops[below + 1], scaled - float(below));
}

vec3 overlay_associationRamp(float t) {
  const vec3 stops[${ASSOCIATION_RAMP.length}] = ${toGlslColors(ASSOCIATION_RAMP)};
  float scaled = clamp(t, 0.0, 1.0) * float(${ASSOCIATION_RAMP.length - 1});
  int below = min(int(floor(scaled)), ${ASSOCIATION_RAMP.length - 2});
  return mix(stops[below], stops[below + 1], scaled - float(below));
}

// A 32-bit integer hash, the same as hashInteger in overlay.ts
uint overlay_hash(uint x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}

// An OKLCH colour (hue in radians) in sRGB from 0 to 1, by way of OKLab and linear sRGB
vec3 overlay_oklch(float lightness, float chroma, float hue) {
  float a = chroma * cos(hue);
  float b = chroma * sin(hue);
  float l = lightness + 0.3963377774 * a + 0.2158037573 * b;
  float m = lightness - 0.1055613458 * a - 0.0638541728 * b;
  float s = lightness - 0.0894841775 * a - 1.2914855480 * b;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  vec3 linear = clamp(vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), 0.0, 1.0);
  // Linear light to the sRGB curve
  return mix(1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055, 12.92 * linear, step(linear, vec3(0.0031308)));
}

// The colour of a code pair, as getCodeColor in overlay.ts gives it
vec3 overlay_codeColor(int packedId) {
  uint hash = overlay_hash(uint(packedId));
  float lightness = mix(${toGlslFloat(CODE_LIGHTNESS[0])}, ${toGlslFloat(CODE_LIGHTNESS[1])}, float((hash >> 16) & 255u) / 255.0);
  float chroma = mix(${toGlslFloat(CODE_CHROMA[0])}, ${toGlslFloat(CODE_CHROMA[1])}, float(hash >> 24) / 255.0);
  float hue = float(hash & 65535u) / 65535.0 * 6.2831853;
  return overlay_oklch(lightness, chroma, hue);
}

// The colour (straight alpha) that an overlay paints over a pixel's imagery. The pixel's
// class colour is the place in the palette of its most probable class's colour plus 1 (0
// for no class), with that class's probability.
vec4 overlay_paint(int which, float similarity, bool searched, int packedId, float classColor, float probability) {
  if (which == overlay_SIMILARITY && searched) {
    float t = (similarity - overlay.similarityLow) / max(overlay.similarityHigh - overlay.similarityLow, 1e-9);
    return vec4(overlay_similarityRamp(t), ${toGlslFloat(OVERLAY_OPACITY)});
  }
  if (which == overlay_CODES) {
    return vec4(overlay_codeColor(packedId), ${toGlslFloat(OVERLAY_OPACITY)});
  }
  if (which == overlay_CLASSES && overlay.classesKnown == 1 && classColor > 0.5) {
    return vec4(overlay_palette[int(classColor + 0.5) - 1], ${toGlslFloat(OVERLAY_OPACITY)});
  }
  if (which == overlay_ASSOCIATION && overlay.classesKnown == 1 && classColor > 0.5) {
    return vec4(overlay_associationRamp(probability), ${toGlslFloat(OVERLAY_OPACITY)});
  }
  return vec4(0.0);
}

// The highlight of an overlay, its accent with the overlay's highlight opacity
vec4 overlay_highlight(int which) {
  return vec4(overlay_accents[which], overlay_highlightOpacities[which]);
}

// A colour drawn over another, both with straight (not premultiplied) alpha
vec4 overlay_over(vec4 top, vec4 bottom) {
  float alpha = top.a + bottom.a * (1.0 - top.a);
  vec3 rgb = top.rgb * top.a + bottom.rgb * bottom.a * (1.0 - top.a);
  return alpha > 0.0 ? vec4(rgb / alpha, alpha) : vec4(0.0);
}

// Two colours with straight (not premultiplied) alpha mixed by t, like a crossfade
vec4 overlay_mix(vec4 a, vec4 b, float t) {
  vec4 mixed = mix(vec4(a.rgb * a.a, a.a), vec4(b.rgb * b.a, b.a), t);
  return mixed.a > 0.0 ? vec4(mixed.rgb / mixed.a, mixed.a) : vec4(0.0);
}

// What an overlay paints over a pixel, with its highlight on top where it is lit
vec4 overlay_layer(int which, bool lit, float similarity, bool searched, int packedId, float classColor, float probability) {
  vec4 painted = overlay_paint(which, similarity, searched, packedId, classColor, probability);
  return lit ? overlay_over(overlay_highlight(which), painted) : painted;
}

// The imagery's colour as an overlay shows it, from its true colours (grey 0) to grey and
// darkened (grey 1). The map's imagery layers take out the colour and darken by the same
// rule (BitmapLayer's desaturate and tint).
vec3 overlay_grey(vec3 color, float grey) {
  float luminance = (color.r + color.g + color.b) / 3.0;
  return mix(color, vec3(luminance), grey) * mix(1.0, ${toGlslFloat(GREY_IMAGERY_BRIGHTNESS)}, grey);
}
`;

/** Values the overlay module reads. */
export type OverlayUniforms = {
  overlay: number;
  previousOverlay: number;
  overlayFade: number;
  similarityLow: number;
  similarityHigh: number;
  classesKnown: number;
};

export const overlayModule = {
  name: "overlay",
  vs: source,
  fs: source,
  uniformTypes: {
    overlay: "i32",
    previousOverlay: "i32",
    overlayFade: "f32",
    similarityLow: "f32",
    similarityHigh: "f32",
    classesKnown: "i32",
  },
  getUniforms: (props?: Partial<OverlayUniforms>) => props ?? {},
} as const satisfies ShaderModule<OverlayUniforms, OverlayUniforms>;

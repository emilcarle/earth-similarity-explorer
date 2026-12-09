// Every colour of the page in one place. The shaders read them from here, and the page's
// CSS reads them as custom properties that writeCssColors sets at start-up, so a colour
// changed here changes everywhere.
import type { Overlay } from "../settings";

/** A colour as red, green and blue from 0 to 255. */
export type Rgb = [number, number, number];

/** Return a colour written as #rrggbb as red, green and blue from 0 to 255. */
function hex(color: string): Rgb {
  const value = Number.parseInt(color.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** Return a colour as CSS, with an opacity from 0 to 1. */
export function toCss([red, green, blue]: Rgb, opacity = 1): string {
  return `rgb(${red} ${green} ${blue} / ${opacity})`;
}

// PAGE
// The dark space the area floats in, which also covers the imagery outside the area
export const BACKGROUND_COLOR = hex("#05070a");
// Text, and text of lesser weight
export const TEXT_COLOR = hex("#e9edf0");
// Panels are translucent and blur what lies behind them
export const PANEL_FILL = toCss(hex("#090c11"), 0.62);
export const PANEL_LINE = toCss(hex("#ffffff"), 0.12);

// OVERLAYS
// Each overlay's accent colour, which the highlight of similar pixels, the slider and the
// pressed buttons take on
export const OVERLAY_ACCENTS: Record<Overlay, Rgb> = {
  trueColour: hex("#ff5cd6"),
  selection: hex("#ffd60a"),
  similarity: hex("#3da5ff"),
  codes: hex("#2dd4bf"),
  classes: hex("#a78bfa"),
  association: hex("#a3e635"),
};
// Opacity (0 to 1) of the accent over a highlighted pixel in each overlay. Over colours
// of their own the highlight needs more opacity to stand out.
export const HIGHLIGHT_OPACITY: Record<Overlay, number> = {
  trueColour: 0.6,
  selection: 0.75,
  similarity: 0.85,
  codes: 0.8,
  classes: 0.8,
  association: 0.8,
};
// Every overlay but True Colour shows the imagery without colour and darkened by this
// factor (0 to 1), so the overlay's colours stand out
export const GREY_IMAGERY_BRIGHTNESS = 0.55;
// Opacity (0 to 1) of an overlay's own colours over the grey imagery
export const OVERLAY_OPACITY = 0.92;
// The Similarity overlay colours each pixel by its similarity, from the area's least
// similar pixel (first colour) to its most similar (last colour). The colours are stops of
// the magma colour map, evenly spaced.
export const SIMILARITY_RAMP: Rgb[] = [
  hex("#000004"),
  hex("#3b0f70"),
  hex("#8c2981"),
  hex("#de4968"),
  hex("#fe9f6d"),
  hex("#fcfdbf"),
];
// The Association overlay colours each pixel by the probability of its most probable
// active class, from 0 (first colour) to 1 (last colour), on the cividis colour map
export const ASSOCIATION_RAMP: Rgb[] = [
  hex("#00224e"),
  hex("#35456c"),
  hex("#666970"),
  hex("#948e77"),
  hex("#c8b866"),
  hex("#fee838"),
];
// The Classes overlay colours each pixel by its most probable active class. Classes take
// these colours by their order within their label set, starting over after the last.
export const CLASS_PALETTE: Rgb[] = [
  hex("#4e79a7"),
  hex("#f28e2b"),
  hex("#e15759"),
  hex("#76b7b2"),
  hex("#59a14f"),
  hex("#edc948"),
  hex("#ff9da7"),
  hex("#9c755f"),
  hex("#bab0ac"),
  hex("#a0cbe8"),
  hex("#8cd17d"),
  hex("#d4a6c8"),
];
// The Codes overlay gives each code pair a muted colour of its own, hashed from its packed
// ID. Its lightness and chroma (OKLCH) lie within these ranges and its hue anywhere.
export const CODE_LIGHTNESS: [number, number] = [0.55, 0.75];
export const CODE_CHROMA: [number, number] = [0.08, 0.14];

// SELECTION AND HOVER
// Selected pixels show in this colour with this opacity (0 to 1), whatever the overlay
export const SELECTED_COLOR = hex("#ffffff");
export const SELECTED_OPACITY = 0.45;
// A glow in the same colour reaches this many screen pixels around the selected pixels on
// the map, with this opacity (0 to 1) right next to them
export const SELECTED_GLOW_PX = 6;
export const SELECTED_GLOW_OPACITY = 0.55;
// In the cloud a selected point takes on this much of the selection's colour (0 to 1),
// and its halo has this opacity at its centre
export const CLOUD_SELECTED_MIX = 0.55;
export const CLOUD_HALO_OPACITY = 0.5;
// The drawn polygons and the polygon whose vertices are being placed
export const POLYGON_LINE_COLOR = hex("#ffffff");
export const POLYGON_LINE_WIDTH_PX = 1.5;
// The pixel under the pointer lights in white with this opacity (0 to 1), and the point
// under the pointer in the cloud gets a ring of this radius in screen pixels
export const HOVER_OPACITY = 0.22;
export const HOVER_RING_PX = 7;

// CLOUD
// Colour of the cloud's points whose imagery tile couldn't be loaded
export const NO_IMAGERY_COLOR = hex("#3e444a");
// Colour of the cloud's axes and of their labels and ticks
export const CLOUD_AXIS_COLOR = hex("#78828c");
export const CLOUD_AXIS_LABEL_COLOR = hex("#d2d7dc");
// Opacity (0 to 255) of the fill of the plane at the slider's threshold, and of its
// outline. The plane takes the overlay's accent colour.
export const CLOUD_PLANE_FILL_ALPHA = 36;
export const CLOUD_PLANE_LINE_ALPHA = 190;
// Class labels in the cloud, their text, their box and the box of a hovered label
export const CLOUD_LABEL_TEXT_COLOR = hex("#f2f4f6");
export const CLOUD_LABEL_FILL: [...Rgb, number] = [9, 12, 17, 200];
export const CLOUD_LABEL_HOVER_FILL: [...Rgb, number] = [40, 30, 70, 230];
// Lines from a hovered class label to its points, at the highest probability
export const CLOUD_LINE_COLOR = hex("#ffffff");
export const CLOUD_LINE_MAX_OPACITY = 0.5;
export const CLOUD_LINE_MAX_WIDTH_PX = 1.4;

/** Write the page's colours into CSS custom properties, which the CSS files read. */
export function writeCssColors(root: HTMLElement): void {
  const properties: Record<string, string> = {
    "--background": toCss(BACKGROUND_COLOR),
    "--text": toCss(TEXT_COLOR),
    "--text-muted": toCss(TEXT_COLOR, 0.72),
    "--text-faint": toCss(TEXT_COLOR, 0.5),
    "--panel-fill": PANEL_FILL,
    "--panel-line": PANEL_LINE,
    "--selected": toCss(SELECTED_COLOR),
    "--similarity-ramp": `linear-gradient(90deg, ${SIMILARITY_RAMP.map((stop) => toCss(stop)).join(", ")})`,
    "--association-ramp": `linear-gradient(90deg, ${ASSOCIATION_RAMP.map((stop) => toCss(stop)).join(", ")})`,
  };
  // One accent per overlay, which the overlay's toggle and the legend use
  for (const [overlay, accent] of Object.entries(OVERLAY_ACCENTS)) {
    properties[`--accent-${overlay}`] = toCss(accent);
  }
  for (const [name, value] of Object.entries(properties)) {
    root.style.setProperty(name, value);
  }
}

/** Set the page's accent to an overlay's colour, which the CSS fades to. */
export function writeCssAccent(root: HTMLElement, overlay: Overlay): void {
  root.style.setProperty("--accent", toCss(OVERLAY_ACCENTS[overlay]));
}

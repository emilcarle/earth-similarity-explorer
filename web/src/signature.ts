import type { ReleaseMetadata } from "./release";
import { formatAlpha } from "./text";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Draw a signature as a line through its 64 values, the first value on the left.
 *
 * The values are scaled so the largest reaches the top or the bottom edge, and a faint
 * line marks zero. Without a signature, the line lies flat on zero.
 */
export function drawSignature(
  values: number[] | null,
  width: number,
  height: number,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "signature-line");
  svg.setAttribute("aria-hidden", "true");
  const middle = height / 2;
  // Keep half a stroke free at the top and the bottom
  const reach = middle - 1.5;
  const zero = document.createElementNS(SVG_NS, "path");
  zero.setAttribute("class", "signature-zero");
  zero.setAttribute("d", `M0 ${middle}H${width}`);
  const line = document.createElementNS(SVG_NS, "path");
  line.setAttribute(
    "class",
    values ? "signature-path" : "signature-path empty",
  );
  const largest = values ? Math.max(...values.map(Math.abs)) : 0;
  const points = (values ?? new Array(64).fill(0)).map((value, i, all) => {
    const x = (i / (all.length - 1)) * width;
    const y = largest > 0 ? middle - (value / largest) * reach : middle;
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  line.setAttribute("d", `M${points.join("L")}`);
  svg.append(zero, line);
  return svg;
}

/** Return where an alpha lies between the class alpha (0) and the ground alpha (1). */
export function getAlphaShare(
  alpha: number,
  metadata: ReleaseMetadata,
): number {
  const low = Math.log(metadata.class_signature_alpha);
  const high = Math.log(metadata.ground_signature_alpha);
  return Math.min(Math.max((Math.log(alpha) - low) / (high - low), 0), 1);
}

/**
 * Build a small scale from the class alpha to the ground alpha, with a marker at an
 * alpha and its value.
 */
export function buildAlphaScale(
  alpha: number | null,
  metadata: ReleaseMetadata,
  ends: [string, string],
): HTMLElement {
  const scale = document.createElement("div");
  scale.className = "alpha-scale mono";
  const track = document.createElement("span");
  track.className = "alpha-track";
  const marker = document.createElement("span");
  marker.className = "alpha-marker";
  marker.hidden = alpha === null;
  marker.style.setProperty(
    "--share",
    String(alpha === null ? 0 : getAlphaShare(alpha, metadata)),
  );
  track.append(marker);
  const [low, high] = ends.map((text) => {
    const end = document.createElement("span");
    end.textContent = text;
    return end;
  });
  const value = document.createElement("span");
  value.className = "alpha-value";
  value.textContent = alpha === null ? "" : formatAlpha(alpha);
  scale.append(low, track, high, value);
  return scale;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Write an SVG path that runs smoothly through points, as a Catmull-Rom spline.
 *
 * Each stretch between two points is a cubic Bézier curve whose handles follow the
 * direction from the point before to the point after, so the line has no corners.
 */
export function writeSmoothPath(points: [number, number][]): string {
  const at = (i: number) => points[Math.min(Math.max(i, 0), points.length - 1)];
  const format = ([x, y]: [number, number]) =>
    `${x.toFixed(1)} ${y.toFixed(1)}`;
  const segments = points.slice(1).map((end, i) => {
    const [before, start, after] = [at(i - 1), at(i), at(i + 2)];
    // Each handle reaches a sixth of the way along its neighbours' direction
    const first: [number, number] = [
      start[0] + (end[0] - before[0]) / 6,
      start[1] + (end[1] - before[1]) / 6,
    ];
    const second: [number, number] = [
      end[0] - (after[0] - start[0]) / 6,
      end[1] - (after[1] - start[1]) / 6,
    ];
    return `C${format(first)} ${format(second)} ${format(end)}`;
  });
  return `M${format(points[0])}${segments.join("")}`;
}

/**
 * Draw a signature as a smooth line through its 64 values, the first value on the left.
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
  // Keep a little room at the top and the bottom, where the curve may overshoot
  const reach = middle - 2.5;
  const zero = document.createElementNS(SVG_NS, "path");
  zero.setAttribute("class", "signature-zero");
  zero.setAttribute("d", `M0 ${middle}H${width}`);
  const line = document.createElementNS(SVG_NS, "path");
  line.setAttribute(
    "class",
    values ? "signature-path" : "signature-path empty",
  );
  const largest = values ? Math.max(...values.map(Math.abs)) : 0;
  const points = (values ?? new Array(64).fill(0)).map(
    (value, i, all): [number, number] => [
      (i / (all.length - 1)) * width,
      largest > 0 ? middle - (value / largest) * reach : middle,
    ],
  );
  line.setAttribute("d", writeSmoothPath(points));
  svg.append(zero, line);
  return svg;
}

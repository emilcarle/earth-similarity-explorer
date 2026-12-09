// Timing and easing of the page's animations, in the scene and in the panels

/** Return the page's clock, seconds since the page loaded. */
export function clock(): number {
  return performance.now() / 1000;
}

/** Return t (0 to 1) eased in and out, slow at both ends (cubic). */
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

/** Return t clamped to 0 to 1. */
export function clamp01(t: number): number {
  return Math.min(Math.max(t, 0), 1);
}

/** Return 0 below edge0, 1 above edge1 and a smooth step between them. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Return how far a fade that started at a time has gone (0 to 1, eased). */
export function getFade(start: number, duration: number, now: number): number {
  return easeInOut(clamp01((now - start) / duration));
}

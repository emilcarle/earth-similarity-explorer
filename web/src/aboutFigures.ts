import { toCssColor } from "./feedback";
import { ASSOCIATION_RAMP, CLASS_COLORS, type Rgb } from "./settings";

// A sketched map of land cover, one letter per pixel, read by the feature figures
const LAND_MAP = [
  "aaabbccaa",
  "aaabbccaa",
  "ccbbwwccc",
  "bbbwwcaac",
  "aaccccaab",
  "aaccbbbbb",
];
// The same map with each pixel's strongest signature, by its colour slot
const SIGNATURE_MAP = [
  "000112200",
  "000112200",
  "2211ww222",
  "111ww2002",
  "002222001",
  "002211111",
];

// BUILDING BLOCKS

/** Give the fill of a colour slot of the map's signatures. */
function paint(slot: number): string {
  return `fill="${toCssColor(CLASS_COLORS[slot])}"`;
}

/** Mix the colours of a ramp at a position from 0 (first colour) to 1 (last colour). */
function mixRamp(ramp: Rgb[], position: number): string {
  const scaled = position * (ramp.length - 1);
  const index = Math.min(Math.floor(scaled), ramp.length - 2);
  const share = scaled - index;
  const [first, second] = [ramp[index], ramp[index + 1]];
  return toCssColor(
    first.map((channel, i) =>
      Math.round(channel + (second[i] - channel) * share),
    ) as Rgb,
  );
}

/**
 * Draw a map of square pixels, one string per row and one letter per pixel.
 *
 * The attributes of each pixel come from its letter and its place in the map.
 */
function drawPixels(
  rows: string[],
  attributes: (letter: string, column: number, row: number) => string,
  [x, y, size, gap]: number[] = [1, 11, 18, 2],
): string {
  return rows
    .flatMap((letters, row) =>
      [...letters].map(
        (letter, column) =>
          `<rect x="${x + column * (size + gap)}" y="${y + row * (size + gap)}" width="${size}" height="${size}" rx="${size / 9}" ${attributes(letter, column, row)}/>`,
      ),
    )
    .join("");
}

/** Give a land letter of the sketched map its class, faded or not. */
function paintLand(letter: string, faded = false): string {
  return `class="land-${letter}${faded ? " fig-faded" : ""}"`;
}

/** Give a signature letter of the sketched map its colour, with water left faded. */
function paintSignature(letter: string): string {
  return letter === "w" ? paintLand(letter, true) : paint(Number(letter));
}

/**
 * Scatter points around a centre on a sunflower spiral, so they look random but stay even.
 *
 * Args are the centre, the cluster's radius across and up, and the number of points.
 */
function scatterPoints(
  [x, y]: number[],
  [across, up]: number[],
  count: number,
): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const radius = Math.sqrt((i + 0.5) / count);
    const angle = i * 2.39996;
    return [
      x + across * radius * Math.cos(angle),
      y + up * radius * Math.sin(angle),
    ];
  });
}

/** Draw points as small circles with the same attributes. */
function drawPoints(
  points: [number, number][],
  attributes: string,
  radius = 2.6,
): string {
  return points
    .map(
      ([x, y]) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius}" ${attributes}/>`,
    )
    .join("");
}

/** Wrap figure markup in an SVG of the given size. */
function wrapFigure(
  width: number,
  height: number,
  label: string,
  markup: string,
): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="about-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">${markup}</svg>`;
}

// THE ATLAS AGAINST LAND-COVER PRODUCTS

/** Draw a land-cover product's fixed classes beside the atlas's signatures and their probabilities. */
export function drawComparison(): string {
  const productMap = [
    "00011222",
    "00011222",
    "22110222",
    "11112200",
    "00222200",
  ];
  // The probability of one signature, high in two patches and falling off around them
  const probabilities = productMap.map((letters, row) =>
    [...letters].map((_, column) =>
      Math.max(
        Math.exp(-((column - 1) ** 2 + (row - 0.5) ** 2) / 5),
        Math.exp(-((column - 6.5) ** 2 + (row - 3.5) ** 2) / 3),
      ),
    ),
  );
  const threshold = 0.45;
  const signatures = [
    ["LBM-DE", 0, 0],
    ["Crop types", 1, 1.3],
    ["Your own", 2, 2.6],
  ] as const;
  const signatureRows = signatures
    .map(
      ([name, slot, phase], i) =>
        `<circle cx="226" cy="${30 + i * 30}" r="3.5" ${paint(slot)}/><text class="fig-tiny" x="234" y="${33 + i * 30}">${name}</text><g data-signature="296 ${20 + i * 30} 70 20 ${phase}" data-color="${toCssColor(CLASS_COLORS[slot])}"></g>`,
    )
    .join("");
  return wrapFigure(
    600,
    132,
    "A land-cover product gives each pixel one fixed class, the atlas a probability for every signature",
    `<text class="fig-mono" x="0" y="8">Land-cover product</text>
    ${drawPixels(productMap, (letter) => paint(Number(letter)), [0, 18, 16, 2])}
    <text class="fig-small" x="0" y="126">One class per pixel, fixed where it is</text>
    <path class="fig-line" d="M194 16V118"/>
    <text class="fig-mono fig-accent-text" x="220" y="8">Signature Atlas</text>
    ${signatureRows}
    <text class="fig-small" x="220" y="126">What each class is, from any source</text>
    <path class="fig-line" d="M374 62H394" marker-end="url(#comparison-arrow)"/>
    <defs><marker id="comparison-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path class="fig-text-fill" d="M0 0L10 5L0 10z"/></marker></defs>
    ${drawPixels(
      productMap,
      (_, column, row) =>
        `${paint(0)} opacity="${(probabilities[row][column] >= threshold ? 1 : 0.12 + 0.6 * probabilities[row][column]).toFixed(2)}"`,
      [404, 18, 16, 2],
    )}
    <path class="fig-line" d="M566 18V106"/>
    <path class="fig-accent-line" d="M566 52V106"/>
    <circle class="fig-point-strong" cx="566" cy="52" r="5"/>
    <text class="fig-small" x="404" y="126">A probability for every pixel, the boundary yours</text>`,
  );
}

// FEATURES

/** Draw a selection of a polygon and a pixel on the sketched map. */
function drawSelect(): string {
  return `${drawPixels(LAND_MAP, (letter) => paintLand(letter))}
    <path class="fig-accent-line" d="M-2 8h64v44H-2z"/>
    <rect class="fig-accent-line" x="138" y="68" width="24" height="24" rx="3"/>`;
}

/** Draw a signature over its 64 dimensions. */
function drawDerive(): string {
  return `<g data-signature="4 12 172 98 0"></g>
    <text class="fig-mono" x="90" y="134" text-anchor="middle">64 dimensions</text>`;
}

/** Draw how many pixels reach each similarity, with the threshold near the top. */
function drawScore(): string {
  const heights = [10, 22, 16, 6, 4, 8, 18, 34, 52, 70, 58, 30];
  const bars = heights
    .map(
      (height, i) =>
        `<rect class="${i < 3 ? "fig-accent" : "fig-point"}" x="${1 + i * 15}" y="${116 - height}" width="13" height="${height}" rx="2"/>`,
    )
    .join("");
  return `${bars}<path class="fig-line" d="M0 116h180"/>
    <path class="fig-accent-line fig-dashed" d="M46 18v98"/>
    <text class="fig-small fig-accent-text" x="50" y="24">threshold</text>
    <text class="fig-mono" x="0" y="132">100 %</text>
    <text class="fig-mono" x="180" y="132" text-anchor="end">0 %</text>`;
}

/** Draw the pixels above the threshold lit on the sketched map. */
function drawHighlight(): string {
  return drawPixels(LAND_MAP, (letter) =>
    letter === "a" ? `class="fig-lit"` : paintLand(letter, true),
  );
}

/** Draw a pixel, a polygon and a signature joining into one signature. */
function drawBlend(): string {
  return `<g transform="translate(0 -14)">
    <rect class="fig-accent" x="14" y="34" width="16" height="16" rx="2"/>
    <path class="fig-accent-line" d="M10 78l12-8 14 6-4 18-18 2z"/>
    <rect class="fig-box fig-box-accent" x="6" y="116" width="36" height="18" rx="9"/>
    <path class="fig-accent-line" d="M11 125q4-6 8 0t8 0t8 0"/>
    <path class="fig-line" d="M34 42Q62 42 76 82M40 84H76M44 125Q62 125 76 86M80 84h8"/>
    <g data-signature="92 54 84 60 0"></g></g>`;
}

/** Draw each pixel in the colour of its strongest signature. */
function drawCompose(): string {
  return drawPixels(SIGNATURE_MAP, paintSignature);
}

/** Draw each pixel's probability for its strongest signature, low where signatures meet. */
function drawAssociation(): string {
  const at = (column: number, row: number) => SIGNATURE_MAP[row]?.[column];
  return `${drawPixels(SIGNATURE_MAP, (letter, column, row) => {
    if (letter === "w") {
      return paintLand(letter, true);
    }
    // The share of a pixel's neighbours that have its signature stands in for its probability
    const neighbours = [-1, 0, 1].flatMap((down) =>
      [-1, 0, 1].map((right) => at(column + right, row + down)),
    );
    const known = neighbours.filter((neighbour) => neighbour !== undefined);
    const alike = known.filter((neighbour) => neighbour === letter).length - 1;
    return `fill="${mixRamp(ASSOCIATION_RAMP, alike / (known.length - 1))}"`;
  })}`;
}

/** Draw a pixel's likeliest signatures in a card beside it. */
function drawInspect(): string {
  const signatures = [
    ["Arable land", 0, 60.8],
    ["Grassland", 2, 34.2],
    ["Maize", 1, 15.2],
  ] as const;
  const rows = signatures
    .map(
      ([name, slot, length], i) =>
        `<circle cx="82" cy="${54 + i * 28}" r="3.5" ${paint(slot)}/><text class="fig-tiny" x="90" y="${57 + i * 28}">${name}</text><rect x="90" y="${62 + i * 28}" width="${length}" height="3" rx="1.5" ${paint(slot)}/>`,
    )
    .join("");
  return `<g transform="translate(0 -13)">
    ${drawPixels(LAND_MAP, (letter) => paintLand(letter, true), [1, 24, 18, 2])}
    <rect class="fig-accent-line" x="38" y="41" width="24" height="24" rx="3"/>
    <path class="fig-line" d="M62 53H72"/>
    <rect class="fig-card" x="72" y="34" width="104" height="96" rx="4"/>${rows}</g>`;
}

/** Draw two signatures' best thresholds on the slider, each with its F1. */
function drawAssess(): string {
  const marks = [
    ["Arable land", 0, 44, "0.90"],
    ["Maize", 1, 132, "0.84"],
  ] as const;
  const cards = marks
    .map(
      ([name, slot, x, f1]) =>
        `<rect class="fig-card" x="${x - 38}" y="40" width="76" height="34" rx="4"/><text class="fig-tiny" x="${x}" y="54" text-anchor="middle">${name}</text><text class="fig-mono fig-accent-text" x="${x}" y="68" text-anchor="middle">F1 ${f1}</text><path class="fig-line" d="M${x} 74V114"/><circle cx="${x}" cy="120" r="3.5" ${paint(slot)}/>`,
    )
    .join("");
  return `<g transform="translate(0 -14)">
    <path class="fig-line" d="M10 120H170"/><path class="fig-accent-line" d="M10 120H96"/>
    <circle class="fig-point-strong" cx="96" cy="120" r="6"/>${cards}
    <text class="fig-mono" x="10" y="140">100 %</text>
    <text class="fig-mono" x="170" y="140" text-anchor="end">0 %</text></g>`;
}

/** Draw a transition from forest to grassland and the threshold that cuts it. */
function drawDelimit(): string {
  const strip = ["abcdefghi", "abcdefghi", "abcdefghi"];
  // Each row runs a little ahead or behind, so the transition is not a straight line
  const leads = [0, 0.6, -0.4];
  const pixels = drawPixels(
    strip,
    (_, column, row) =>
      `fill="${mixRamp(
        [
          [38, 72, 44],
          [92, 122, 66],
          [170, 184, 104],
        ],
        Math.min(Math.max((column + leads[row]) / 8, 0), 1),
      )}"`,
    [1, 6, 18, 2],
  );
  // Similarity along the transition falls from the forest to the grassland
  const curve = Array.from({ length: 31 }, (_, i) => {
    const x = i * 6;
    return `${i === 0 ? "M" : "L"}${x} ${(88 + 30 / (1 + Math.exp(-(x - 92) / 14))).toFixed(1)}`;
  }).join("");
  return `${pixels}
    <path class="fig-accent-line" d="M91 3V25H111V45H91V67"/>
    <text class="fig-mono" x="0" y="80">forest</text>
    <text class="fig-mono" x="180" y="80" text-anchor="end">grassland</text>
    <path class="fig-strong-line" d="${curve}"/>
    <path class="fig-accent-line fig-dashed" d="M0 103H180"/>
    <path class="fig-line" d="M92 103V70"/>
    <circle class="fig-point-strong" cx="92" cy="103" r="4"/>
    <text class="fig-small fig-accent-text" x="180" y="130" text-anchor="end">threshold</text>
    <text class="fig-mono" x="0" y="130">similarity</text>`;
}

/** Draw pixels in three dimensions with the most similar ones lit. */
function drawExplore(): string {
  const lit = [
    [38.6, 74],
    [51.4, 57.5],
    [60.8, 71],
    [56.9, 66.4],
    [67.4, 81],
  ] as [number, number][];
  const rest = [
    [86.4, 91],
    [101.4, 69],
    [94.4, 102],
    [109.4, 76.5],
    [113.4, 99.5],
    [114.1, 90.5],
    [124.7, 72.5],
    [136.4, 88.5],
    [134.9, 85],
    [146.6, 94],
    [142.9, 96],
    [156.8, 78.5],
    [108.2, 75],
    [89.4, 96.5],
    [153.6, 63],
  ] as [number, number][];
  return `<g transform="translate(0 -14)">
    <path class="fig-line" d="M24 120H176M24 120V36M24 120l22 -18"/>
    <path class="fig-accent-line fig-dashed" d="M58 128V46l22 -18v82z"/>
    ${drawPoints(lit, `class="fig-accent"`, 3)}${drawPoints(rest, `class="fig-point"`, 3)}
    <text class="fig-mono" x="176" y="140" text-anchor="end">similarity</text></g>`;
}

/** Draw the pixels in three dimensions in the colours of their signatures, which overlap. */
function drawRelationships(): string {
  const clusters = [
    [0, [72, 72], [26, 22]],
    [2, [112, 88], [24, 16]],
    [1, [140, 58], [18, 16]],
  ] as const;
  const points = clusters
    .map(([slot, centre, radii]) =>
      drawPoints(scatterPoints([...centre], [...radii], 18), paint(slot)),
    )
    .join("");
  const outlines = clusters
    .map(
      ([slot, [x, y], [across, up]]) =>
        `<ellipse cx="${x}" cy="${y}" rx="${across + 6}" ry="${up + 6}" fill="none" stroke="${toCssColor(CLASS_COLORS[slot])}" stroke-opacity="0.45" stroke-dasharray="3 3"/>`,
    )
    .join("");
  return `<g transform="translate(0 -14)">
    <path class="fig-line" d="M24 120H176M24 120V36M24 120l22 -18"/>${outlines}${points}</g>`;
}

/** Draw the twelve features, each a figure and a name of two words. */
export function drawFeatures(names: readonly string[]): string {
  const figures = [
    drawSelect,
    drawDerive,
    drawScore,
    drawHighlight,
    drawBlend,
    drawCompose,
    drawAssociation,
    drawInspect,
    drawAssess,
    drawDelimit,
    drawExplore,
    drawRelationships,
  ];
  return figures
    .map(
      (draw, i) =>
        `<figure class="about-figure about-feature">${wrapFigure(180, 140, names[i], draw())}<figcaption>${names[i]}</figcaption></figure>`,
    )
    .join("");
}

// RESIDUAL VECTOR QUANTIZATION

/** Draw the two k-means stages, how a pixel is approximated and how its codes are stored. */
export function drawQuantization(): string {
  // Stage 1 groups the pixels into clusters, each with its mean
  const means = [
    [30, 48],
    [78, 36],
    [128, 52],
    [52, 92],
    [108, 94],
  ];
  const stage1 = means
    .map(
      ([x, y], slot) =>
        `${drawPoints(scatterPoints([x, y], [17, 13], 11), paint(slot + 2), 2.4)}<circle class="fig-mean" cx="${x}" cy="${y}" r="4"/>`,
    )
    .join("");
  // Stage 2 groups what is left of every pixel, around zero, into offsets
  const offsets = [
    [-20, -14],
    [18, -16],
    [-16, 18],
    [20, 15],
  ];
  const stage2 = offsets
    .map(
      ([x, y], slot) =>
        `${drawPoints(scatterPoints([290 + x, 70 + y], [12, 10], 9), paint(slot + 7), 2.4)}<circle class="fig-mean" cx="${290 + x}" cy="${70 + y}" r="4"/>`,
    )
    .join("");
  // The bytes of one pixel of a code tile
  const bytes = [
    ["R", `class="fig-box fig-box-strong"`],
    ["G", `class="fig-box fig-box-strong"`],
    ["B", `class="fig-box" style="stroke: ${toCssColor(CLASS_COLORS[7])}"`],
    ["A", `class="fig-box"`],
  ]
    .map(
      ([name, attributes], i) =>
        `<rect ${attributes} x="${568 + i * 38}" y="24" width="36" height="30" rx="3"/><text class="fig-mono" x="${586 + i * 38}" y="43" text-anchor="middle">${name}</text>`,
    )
    .join("");
  return wrapFigure(
    720,
    134,
    "Two k-means stages approximate each pixel by a mean and an offset, stored as two codes in one PNG pixel",
    `<defs><marker id="quantization-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path class="fig-text-fill" d="M0 0L10 5L0 10z"/></marker></defs>
    <text class="fig-mono" x="80" y="8" text-anchor="middle">Stage 1 · K₁ 65,535</text>
    ${stage1}
    <text class="fig-small" x="80" y="130" text-anchor="middle">k-means on the pixels</text>
    <path class="fig-line" d="M168 70H206" marker-end="url(#quantization-arrow)"/>
    <text class="fig-small" x="187" y="62" text-anchor="middle">− mean</text>
    <text class="fig-mono" x="290" y="8" text-anchor="middle">Stage 2 · K₂ 256</text>
    <path class="fig-line" d="M250 70H330M290 30V110"/>
    ${stage2}
    <text class="fig-small" x="290" y="130" text-anchor="middle">k-means on the residuals</text>
    <path class="fig-line" d="M346 70H384" marker-end="url(#quantization-arrow)"/>
    <text class="fig-mono" x="460" y="8" text-anchor="middle">One pixel</text>
    <path class="fig-line" d="M400 112H520M400 112V24"/>
    <path class="fig-strong-line" d="M400 112L470 60" marker-end="url(#quantization-arrow)"/>
    <path stroke="${toCssColor(CLASS_COLORS[7])}" stroke-width="1.8" d="M472 58L500 36" marker-end="url(#quantization-arrow)"/>
    <circle class="fig-point-strong" cx="504" cy="33" r="3.5"/>
    <text class="fig-small" x="440" y="100">mean</text>
    <text class="fig-small" x="490" y="62">+ offset</text>
    <text class="fig-small" x="460" y="130" text-anchor="middle">pixel ≈ mean + offset</text>
    <path class="fig-line" d="M528 70H562" marker-end="url(#quantization-arrow)"/>
    <text class="fig-mono" x="643" y="8" text-anchor="middle">One PNG pixel</text>
    ${bytes}
    <path class="fig-line" d="M569 62v4h72v-4M645 62v4h34v-4M683 62v4h34v-4"/>
    <text class="fig-small" x="605" y="80" text-anchor="middle">mean</text>
    <text class="fig-small" x="605" y="94" text-anchor="middle">16 bits</text>
    <text class="fig-small" x="662" y="80" text-anchor="middle">offset</text>
    <text class="fig-small" x="662" y="94" text-anchor="middle">8 bits</text>
    <text class="fig-small" x="700" y="80" text-anchor="middle">length</text>
    <text class="fig-small" x="700" y="94" text-anchor="middle">8 bits</text>
    <text class="fig-small" x="643" y="130" text-anchor="middle">4 bytes instead of 64</text>`,
  );
}

// SIGNATURES AND EVALUATION

/** Draw a class's pixels on a map turning into the class's signature. */
export function drawClassSignature(): string {
  const map = ["aabb00", "ab000c", "bb00cc", "cbbccc"];
  return wrapFigure(
    220,
    84,
    "A class's mapped pixels become its signature",
    `<defs><marker id="signature-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path class="fig-text-fill" d="M0 0L10 5L0 10z"/></marker></defs>
    ${drawPixels(map, (letter) => (letter === "0" ? paint(0) : paintLand(letter, true)), [0, 4, 12, 2])}
    <path class="fig-line" d="M90 32H112" marker-end="url(#signature-arrow)"/>
    <g data-signature="120 6 100 52 0.7" data-color="${toCssColor(CLASS_COLORS[0])}"></g>
    <text class="fig-formula" x="0" y="80">w = (S + αI)⁻¹ (μ_class − μ_area)</text>`,
  );
}

/** Draw held-out pixels ranked by similarity and the F1 at every threshold, best one marked. */
export function drawBestF1(): string {
  // Pixels from most to least similar, 1 where the class map has the class
  const inClass = [1, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0];
  const positives = inClass.filter(Boolean).length;
  const step = 11;
  // F1 of the pixels down to each threshold, against the class map
  const f1s = inClass.map((_, i) => {
    const found = inClass.slice(0, i + 1).filter(Boolean).length;
    return (2 * found) / (i + 1 + positives);
  });
  const best = f1s.indexOf(Math.max(...f1s));
  const toY = (f1: number) => 58 - f1 * 50;
  const curve = f1s
    .map(
      (f1, i) => `${i === 0 ? "M" : "L"}${6 + i * step} ${toY(f1).toFixed(1)}`,
    )
    .join("");
  const pixels = inClass
    .map(
      (positive, i) =>
        `<circle cx="${6 + i * step}" cy="68" r="3.5" ${positive ? paint(0) : `class="fig-point"`}/>`,
    )
    .join("");
  return wrapFigure(
    220,
    84,
    "The F1 at each threshold along the ranked pixels, highest at the best threshold",
    `<path class="fig-line" d="M0 58H220"/>
    <path class="fig-strong-line" d="${curve}"/>
    <path class="fig-accent-line fig-dashed" d="M${6 + best * step} ${toY(f1s[best])}V74"/>
    <circle class="fig-point-strong" cx="${6 + best * step}" cy="${toY(f1s[best])}" r="3.5"/>
    <text class="fig-mono fig-accent-text" x="${12 + best * step}" y="${toY(f1s[best]) - 2}">best F1 ${f1s[best].toFixed(2)}</text>
    ${pixels}
    <text class="fig-small" x="0" y="84">most similar</text>
    <text class="fig-small" x="220" y="84" text-anchor="end">least</text>`,
  );
}

/** Draw the median best F1 of each source dataset, raw search beside codebook search. */
export function drawCodebookF1(
  rows: readonly (readonly [string, readonly number[]])[],
  series: readonly string[],
  maxF1: number,
  ticks: number[],
): string {
  // Plot area in the chart's own units
  const [left, right, top, base] = [24, 220, 10, 64];
  const toY = (f1: number) => base - (f1 / maxF1) * (base - top);
  const groupWidth = (right - left) / rows.length;
  const [barWidth, barGap] = [22, 3];
  const fills = [`class="fig-point"`, paint(2)];
  // Recessive grid lines with their F1 on the left
  const grid = ticks
    .map(
      (f1) =>
        `<path class="chart-grid" d="M${left} ${toY(f1)}H${right}"/><text class="chart-axis" x="${left - 5}" y="${toY(f1) + 3}" text-anchor="end">${f1.toFixed(1)}</text>`,
    )
    .join("");
  // One group of bars per source dataset, centred in its share of the width
  const groups = rows
    .map(([dataset, medians], groupIndex) => {
      const groupLeft =
        left +
        groupIndex * groupWidth +
        (groupWidth - medians.length * (barWidth + barGap) + barGap) / 2;
      const bars = medians
        .map((f1, seriesIndex) => {
          const x = groupLeft + seriesIndex * (barWidth + barGap);
          const y = toY(f1);
          return `<g><title>${dataset}, ${series[seriesIndex]}: ${f1.toFixed(3)}</title><path ${fills[seriesIndex]} d="M${x} ${base}V${y + 2}Q${x} ${y} ${x + 2} ${y}H${x + barWidth - 2}Q${x + barWidth} ${y} ${x + barWidth} ${y + 2}V${base}Z"/><text class="chart-value" x="${x + barWidth / 2}" y="${y - 3}" text-anchor="middle">${f1.toFixed(2)}</text></g>`;
        })
        .join("");
      return `${bars}<text class="chart-label" x="${left + (groupIndex + 0.5) * groupWidth}" y="${base + 13}" text-anchor="middle">${dataset}</text>`;
    })
    .join("");
  const legend = series
    .map(
      (name, i) =>
        `<rect x="${left + i * 84}" y="${base + 20}" width="8" height="8" rx="2" ${fills[i]}/><text class="fig-small" x="${left + 12 + i * 84}" y="${base + 27}">${name}</text>`,
    )
    .join("");
  return wrapFigure(
    220,
    94,
    "Median best F1 of raw and codebook search per source dataset",
    `${grid}<path class="chart-baseline" d="M${left} ${base}H${right}"/>${groups}${legend}`,
  );
}

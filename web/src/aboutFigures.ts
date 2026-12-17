import { toCssColor } from "./feedback";
import { CLASS_COLORS, type Rgb } from "./settings";
import { ABOUT } from "./text";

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
  "221111222",
  "111122002",
  "002222001",
  "002211111",
];
// Greens of a transition from forest to grassland
const FOREST_TO_GRASSLAND: Rgb[] = [
  [38, 72, 44],
  [92, 122, 66],
  [170, 184, 104],
];

// BUILDING BLOCKS

/** Give the fill of a colour slot of the example signatures. */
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

/** Draw an arrowhead that lines of a figure can end in, by its id. */
function drawArrowhead(id: string, className = "fig-text-fill"): string {
  return `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path class="${className}" d="M0 0L10 5L0 10z"/></marker>`;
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

/** List colour swatches with the names of what they stand for. */
function drawSwatches(fills: string[], names: readonly string[]): string {
  return names
    .map(
      (name, i) =>
        `<li class="about-legend-item"><i class="about-swatch" style="background: ${fills[i]}"></i>${name}</li>`,
    )
    .join("");
}

// THE ATLAS AGAINST LAND-COVER PRODUCTS

// The sketched land of the comparison, one letter per pixel
const COMPARISON_MAP = [
  "aaabbccaab",
  "aaabbccaab",
  "ccbbwwccca",
  "bbbwwcaaca",
  "aaccccaabb",
];

/** Draw arable land as the polygons a land-cover product mapped it in. */
export function drawWhereItIs(): string {
  // Two patches of arable land are mapped, the others were missed
  const polygons = [
    [0, 0, 3, 2],
    [0, 4, 2, 1],
  ]
    .map(
      ([column, row, columns, rows]) =>
        `<rect class="fig-polygon" x="${column * 16 - 2}" y="${row * 16 - 2}" width="${columns * 16 + 2}" height="${rows * 16 + 2}" rx="3" style="stroke: ${toCssColor(CLASS_COLORS[0])}; fill: ${toCssColor(CLASS_COLORS[0])}"/>`,
    )
    .join("");
  return wrapFigure(
    158,
    78,
    ABOUT.whyCaptions[0],
    `${drawPixels(COMPARISON_MAP, (letter) => paintLand(letter), [0, 0, 14, 2])}${polygons}`,
  );
}

/** Draw arable land's signature lighting up every pixel by its similarity. */
export function drawWhatCharacterizesIt(): string {
  // Similarity of each land to arable land's signature
  const similarities: Record<string, number> = { a: 1, c: 0.35, b: 0.12, w: 0 };
  return wrapFigure(
    280,
    78,
    ABOUT.whyCaptions[1],
    `<defs>${drawArrowhead("comparison-arrow")}</defs>
    <g data-signature="0 14 92 50 0" data-color="${toCssColor(CLASS_COLORS[0])}"></g>
    <path class="fig-line" d="M98 39H114" marker-end="url(#comparison-arrow)"/>
    ${drawPixels(COMPARISON_MAP, (letter) => paintLand(letter, true), [122, 0, 14, 2])}
    ${drawPixels(COMPARISON_MAP, (letter) => `${paint(0)} opacity="${similarities[letter]}"`, [122, 0, 14, 2])}`,
  );
}

// HOW A SEARCH WORKS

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

// FEATURES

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
  return drawPixels(SIGNATURE_MAP, (letter) => paint(Number(letter)));
}

/** Draw each pixel's probability for its strongest signature, low where signatures meet. */
function drawAssociation(): string {
  const at = (column: number, row: number) => SIGNATURE_MAP[row]?.[column];
  return drawPixels(SIGNATURE_MAP, (letter, column, row) => {
    // The share of a pixel's neighbours that have its signature stands in for its probability
    const neighbours = [-1, 0, 1].flatMap((down) =>
      [-1, 0, 1].map((right) => at(column + right, row + down)),
    );
    const known = neighbours.filter((neighbour) => neighbour !== undefined);
    const alike = known.filter((neighbour) => neighbour === letter).length - 1;
    const probability = alike / (known.length - 1);
    return `class="fig-accent" opacity="${(0.15 + 0.85 * probability).toFixed(2)}"`;
  });
}

/** Draw a pixel's likeliest signatures in a card beside it. */
function drawInspect(): string {
  // The signatures in order of probability, by colour slot, with the length of their bar
  const signatures = [
    [0, 60.8],
    [2, 34.2],
    [1, 15.2],
  ];
  const rows = signatures
    .map(
      ([slot, length], i) =>
        `<circle cx="82" cy="${54 + i * 28}" r="3.5" ${paint(slot)}/><text class="fig-tiny" x="90" y="${57 + i * 28}">${ABOUT.exampleSignatures[slot]}</text><rect x="90" y="${62 + i * 28}" width="${length}" height="3" rx="1.5" ${paint(slot)}/>`,
    )
    .join("");
  return `<g transform="translate(0 -13)">
    ${drawPixels(LAND_MAP, (letter) => paintLand(letter, true), [1, 24, 18, 2])}
    <rect class="fig-accent-line" x="38" y="41" width="24" height="24" rx="3"/>
    <path class="fig-line" d="M62 53H72"/>
    <rect class="fig-card" x="72" y="34" width="104" height="96" rx="4"/>${rows}</g>`;
}

/** Draw two signatures' best thresholds on the slider, each with its F1. */
function drawQuality(): string {
  const marks = [
    [0, 44, "0.90"],
    [1, 132, "0.84"],
  ] as const;
  const cards = marks
    .map(
      ([slot, x, f1]) =>
        `<rect class="fig-card" x="${x - 38}" y="40" width="76" height="34" rx="4"/><text class="fig-tiny" x="${x}" y="54" text-anchor="middle">${ABOUT.exampleSignatures[slot]}</text><text class="fig-mono fig-accent-text" x="${x}" y="68" text-anchor="middle">F1 ${f1}</text><path class="fig-line" d="M${x} 74V114"/><circle cx="${x}" cy="120" r="3.5" ${paint(slot)}/>`,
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
      `fill="${mixRamp(FOREST_TO_GRASSLAND, Math.min(Math.max((column + leads[row]) / 8, 0), 1))}"`,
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
function drawFollow(): string {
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

/** Explain the colours of the three signatures, for the features that colour by them. */
function drawSignatureLegend(text: string): string {
  const fills = [0, 1, 2].map((slot) => toCssColor(CLASS_COLORS[slot]));
  return `<p>${text}</p><ul>${drawSwatches(fills, ABOUT.exampleSignatures)}</ul>`;
}

/** Explain the brightness of the association, from a low to a high probability. */
function drawAssociationLegend(): string {
  const [low, high] = ABOUT.legends.associationEnds;
  return `<p>${ABOUT.legends.association}</p><div class="about-ramp"><span>${low}</span><i></i><span>${high}</span></div>`;
}

/** Wrap a feature's figure with its name, a number for a search step, and a legend. */
function buildFeature(
  name: string,
  figure: string,
  number = "",
  legend = "",
): string {
  const numbered = number
    ? `<span class="about-feature-number mono">${number}</span>`
    : "";
  // A feature with a legend shows it when hovered or focused
  const attributes = legend ? ` tabindex="0" data-legend` : "";
  const legendBox = legend
    ? `<div class="about-legend" role="tooltip">${legend}</div>`
    : "";
  return `<figure class="about-figure about-feature"${attributes}>${wrapFigure(180, 140, name, figure)}<figcaption>${numbered}${name}</figcaption>${legendBox}</figure>`;
}

/** Draw the four steps of a search, numbered in their order. */
export function drawSearchSteps(): string {
  const figures = [drawSelect, drawDerive, drawScore, drawHighlight];
  return figures
    .map((draw, i) =>
      buildFeature(
        ABOUT.searchSteps[i],
        draw(),
        String(i + 1).padStart(2, "0"),
      ),
    )
    .join("");
}

/** Draw the eight features beyond a search, three of them with a legend of their colours. */
export function drawFeatures(): string {
  const [blend, compose, association, inspect, quality, delimit, follow, see] =
    ABOUT.features;
  return [
    buildFeature(blend, drawBlend()),
    buildFeature(
      compose,
      drawCompose(),
      "",
      drawSignatureLegend(ABOUT.legends.compose),
    ),
    buildFeature(association, drawAssociation(), "", drawAssociationLegend()),
    buildFeature(inspect, drawInspect()),
    buildFeature(quality, drawQuality()),
    buildFeature(delimit, drawDelimit()),
    buildFeature(follow, drawFollow()),
    buildFeature(
      see,
      drawRelationships(),
      "",
      drawSignatureLegend(ABOUT.legends.relationships),
    ),
  ].join("");
}

// RESIDUAL VECTOR QUANTIZATION

/** Draw the two k-means stages step by step, then how a pixel is rebuilt and stored. */
export function drawQuantization(): string {
  // What is left of each pixel after its mean is subtracted lies in four groups around
  // zero, and each residual belongs to a pixel of one of the three stage-1 clusters
  const offsets = [
    [-16, -11],
    [15, -12],
    [-14, 12],
    [16, 11],
  ];
  const residuals = offsets.flatMap(([x, y], group) =>
    scatterPoints([x, y], [6, 5], 7).map(
      ([dx, dy], i): [number, number, number] => [dx, dy, (i + group) % 3],
    ),
  );
  // Step 1 groups the pixels into clusters around their means
  const means = [
    [28, 42],
    [102, 36],
    [66, 82],
  ];
  const pixels = residuals
    .map(
      ([dx, dy, cluster]) =>
        `<circle cx="${(means[cluster][0] + dx).toFixed(1)}" cy="${(means[cluster][1] + dy).toFixed(1)}" r="2.4" ${paint(cluster)}/>`,
    )
    .join("");
  const meanDots = means
    .map(([x, y]) => `<circle class="fig-mean" cx="${x}" cy="${y}" r="3.5"/>`)
    .join("");
  // Step 2 moves every pixel by its mean, so all clusters pile up around zero
  const centred = residuals
    .map(
      ([dx, dy, cluster]) =>
        `<circle cx="${(212 + dx).toFixed(1)}" cy="${(58 + dy).toFixed(1)}" r="2.4" ${paint(cluster)}/>`,
    )
    .join("");
  // Step 3 groups the residuals of all clusters into shared offsets
  const grouped = residuals
    .map(
      ([dx, dy]) =>
        `<circle class="fig-point" cx="${(360 + dx).toFixed(1)}" cy="${(58 + dy).toFixed(1)}" r="2.4"/>`,
    )
    .join("");
  const offsetArrows = offsets
    .map(
      ([x, y]) =>
        `<path class="fig-accent-line" d="M360 58L${360 + x * 0.85} ${58 + y * 0.85}" marker-end="url(#quantization-accent)"/>`,
    )
    .join("");
  // Step 5 stores the two codes and the inverse length in the four bytes of a PNG pixel
  const bytes = [
    [["R", "G"], "fig-box-strong", ABOUT.quantizationBytes[0]],
    [["B"], "fig-box-accent", ABOUT.quantizationBytes[1]],
    [["A"], "", ABOUT.quantizationBytes[2]],
  ] as const;
  const storage = bytes
    .map(
      ([names, box], row) =>
        `${names.map((name, i) => `<rect class="fig-box ${box}" x="${592 + i * 18}" y="${24 + row * 24}" width="16" height="16" rx="2"/><text class="fig-byte" x="${600 + i * 18}" y="${35 + row * 24}" text-anchor="middle">${name}</text>`).join("")}<text class="fig-small" x="632" y="${36 + row * 24}">${bytes[row][2]}</text>`,
    )
    .join("");
  const [step1, step2, step3, step4, step5] = ABOUT.quantizationSteps;
  const chevrons = [130, 278, 426, 574]
    .map((x) => `<path class="fig-line" d="M${x} 52l6 6-6 6"/>`)
    .join("");
  return wrapFigure(
    720,
    116,
    ABOUT.quantizationHeading,
    `<defs>${drawArrowhead("quantization-arrow")}${drawArrowhead("quantization-accent", "fig-accent")}</defs>
    <text class="fig-step" x="0" y="9">${step1[0]}</text>
    ${pixels}${meanDots}
    <text class="fig-small" x="0" y="112">${step1[1]}</text>
    <text class="fig-step" x="148" y="9">${step2[0]}</text>
    <path class="fig-line" d="M168 58H256M212 20V96"/>
    ${centred}
    <text class="fig-small" x="148" y="112">${step2[1]}</text>
    <text class="fig-step" x="296" y="9">${step3[0]}</text>
    ${grouped}${offsetArrows}
    <text class="fig-small" x="296" y="112">${step3[1]}</text>
    <text class="fig-step" x="444" y="9">${step4[0]}</text>
    <path class="fig-line" d="M448 96H568M448 96V20"/>
    <path d="M448 96L514 52" stroke="${toCssColor(CLASS_COLORS[0])}" stroke-width="1.8" marker-end="url(#quantization-arrow)"/>
    <path class="fig-accent-line" d="M516 50L534 38" marker-end="url(#quantization-accent)"/>
    <circle class="fig-point-strong" cx="537" cy="36" r="3.5"/>
    <text class="fig-small" x="486" y="86">mean</text>
    <text class="fig-small fig-accent-text" x="528" y="58">offset</text>
    <text class="fig-small" x="444" y="112">${step4[1]}</text>
    <text class="fig-step" x="592" y="9">${step5[0]}</text>
    ${storage}
    <text class="fig-small" x="592" y="112">${step5[1]}</text>
    ${chevrons}`,
  );
}

// SIGNATURES AND EVALUATION

/** Draw a class's pixels on its source map and in embedding space, where they set its signature. */
export function drawClassSignature(): string {
  const map = ["aab00", "ab000", "bb0cc", "cbbcc"];
  // The area's pixels spread wide across and little up, the class's pixels lie apart
  const area = scatterPoints([160, 94], [50, 22], 50);
  const members = scatterPoints([200, 40], [14, 11], 14);
  // The signature leans away from the direction the area spreads most in
  return wrapFigure(
    220,
    150,
    ABOUT.evaluationSteps[0][0],
    `<defs>${drawArrowhead("signature-arrow")}${drawArrowhead("signature-accent", "fig-accent")}</defs>
    ${drawPixels(map, (letter) => (letter === "0" ? paint(0) : paintLand(letter, true)), [0, 60, 14, 2])}
    <text class="fig-small" x="39" y="146" text-anchor="middle">${ABOUT.signatureLabels.map}</text>
    <path class="fig-line" d="M84 91H102" marker-end="url(#signature-arrow)"/>
    ${drawPoints(area, `class="fig-point"`, 2.4)}
    ${drawPoints(members, paint(0), 2.4)}
    <path class="fig-line fig-dashed" d="M160 94L200 40"/>
    <circle class="fig-mean" cx="160" cy="94" r="4"/>
    <circle class="fig-mean" cx="200" cy="40" r="4"/>
    <path class="fig-accent-line" d="M160 94L169 32" marker-end="url(#signature-accent)"/>
    <text class="fig-small fig-accent-text" x="164" y="22" text-anchor="end">${ABOUT.signatureLabels.signature}</text>
    <text class="fig-small" x="160" y="146" text-anchor="middle">${ABOUT.signatureLabels.space}</text>`,
  );
}

/** Draw how many pixels of the class and of the rest reach each similarity, and the F1 at each threshold. */
export function drawBestF1(): string {
  // Pixels of the class and of the rest of the area, from most to least similar
  const inClass = [2, 5, 9, 12, 10, 7, 4, 2, 1, 0, 0, 0, 0, 0];
  const others = [0, 0, 1, 2, 4, 7, 11, 16, 22, 26, 24, 18, 10, 4];
  const total = inClass.reduce((sum, count) => sum + count, 0);
  // F1 of the pixels above each threshold, against the class map
  const f1s = inClass.map((_, i) => {
    const found = inClass.slice(0, i + 1).reduce((sum, count) => sum + count);
    const wrong = others.slice(0, i + 1).reduce((sum, count) => sum + count);
    return (2 * found) / (found + wrong + total);
  });
  const best = f1s.indexOf(Math.max(...f1s));
  const [left, width, base] = [12, 14, 70];
  const bars = inClass
    .map(
      (count, i) =>
        `<rect class="fig-point" x="${left + i * width}" y="${base - others[i] * 2.2}" width="${width - 2}" height="${others[i] * 2.2}" rx="1"/><rect x="${left + i * width + 3}" y="${base - count * 2.2}" width="${width - 8}" height="${count * 2.2}" rx="1" ${paint(0)}/>`,
    )
    .join("");
  const toY = (f1: number) => 130 - f1 * 46;
  const curve = f1s
    .map(
      (f1, i) =>
        `${i === 0 ? "M" : "L"}${left + (i + 1) * width - 1} ${toY(f1).toFixed(1)}`,
    )
    .join("");
  const threshold = left + (best + 1) * width - 1;
  return wrapFigure(
    220,
    150,
    ABOUT.evaluationSteps[1][0],
    `<rect class="fig-retrieved" x="${left}" y="4" width="${threshold - left}" height="${base - 4}"/>
    <text class="fig-small fig-accent-text" x="${left + 2}" y="14">${ABOUT.f1Labels.retrieved}</text>
    ${bars}
    <path class="fig-line" d="M${left} ${base}H208"/>
    <path class="fig-strong-line" d="${curve}"/>
    <path class="fig-accent-line fig-dashed" d="M${threshold} 4V134"/>
    <circle class="fig-point-strong" cx="${threshold}" cy="${toY(f1s[best])}" r="3.5"/>
    <text class="fig-mono fig-accent-text" x="${threshold + 6}" y="${toY(f1s[best]) - 8}">${ABOUT.f1Labels.best} ${f1s[best].toFixed(2)}</text>
    <text class="fig-small" x="0" y="${toY(0.5) + 4}">F1</text>
    <text class="fig-small" x="${left}" y="147">100 %</text>
    <text class="fig-small" x="110" y="147" text-anchor="middle">${ABOUT.f1Labels.legend}</text>
    <text class="fig-small" x="208" y="147" text-anchor="end">0 %</text>`,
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
  const [left, right, top, base] = [24, 220, 14, 112];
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
        `<rect x="${left + i * 84}" y="${base + 22}" width="8" height="8" rx="2" ${fills[i]}/><text class="fig-small" x="${left + 12 + i * 84}" y="${base + 30}">${name}</text>`,
    )
    .join("");
  return wrapFigure(
    220,
    150,
    ABOUT.evaluationSteps[2][0],
    `${grid}<path class="chart-baseline" d="M${left} ${base}H${right}"/>${groups}${legend}`,
  );
}

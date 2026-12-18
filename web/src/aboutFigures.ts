import { toCssColor } from "./feedback";
import {
  ABOUT_ASSOCIATION_COLOR,
  ABOUT_BEST_F1_COLOR,
  ABOUT_QUANTIZATION_COLORS,
  ABOUT_SIGNATURE_COLORS,
  type Rgb,
} from "./settings";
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
// The land's colours of forest and grassland, which a transition runs between
const FOREST_TO_GRASSLAND: Rgb[] = [
  [62, 95, 64],
  [110, 139, 84],
];

// BUILDING BLOCKS

/** Give the colour of an example signature, by its slot. */
function getColor(slot: number): string {
  return toCssColor(ABOUT_SIGNATURE_COLORS[slot]);
}

/** Give the fill of an example signature's colour, by its slot. */
function paint(slot: number): string {
  return `fill="${getColor(slot)}"`;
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

/** Find the point at an angle (degrees, clockwise) and a distance from a centre. */
function getPolarPoint(
  [x, y]: number[],
  angle: number,
  length: number,
): [number, number] {
  const radians = (angle * Math.PI) / 180;
  return [
    Math.round((x + length * Math.cos(radians)) * 10) / 10,
    Math.round((y + length * Math.sin(radians)) * 10) / 10,
  ];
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
function drawArrowhead(
  id: string,
  attributes = `class="fig-text-fill"`,
): string {
  return `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path ${attributes} d="M0 0L10 5L0 10z"/></marker>`;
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

// The sketched land of the comparison, with arable land (a), grassland (c) and forest (b)
const COMPARISON_MAP = [
  "aaabbccaabbc",
  "aaabbccaabcc",
  "ccbbbbcccaac",
  "bbbbccaacaab",
  "aaccccaabbbb",
  "aaccbbccaacc",
];

/** Draw a land-cover product, one fixed class per pixel under the legend of its classes. */
export function drawWhereItIs(): string {
  const fills = [paint(0), `class="land-c"`, `class="land-b"`];
  const legend = ABOUT.productClasses
    .map(
      (name, i) =>
        `<rect x="${[0, 70, 136][i]}" y="5" width="10" height="10" rx="2" ${fills[i]}/><text class="fig-tiny" x="${[0, 70, 136][i] + 14}" y="14">${name}</text>`,
    )
    .join("");
  return wrapFigure(
    190,
    122,
    ABOUT.whyCaptions[0],
    `${legend}${drawPixels(COMPARISON_MAP, (letter) => fills["acb".indexOf(letter)], [0, 28, 14, 2])}`,
  );
}

/** Draw arable land's signature lighting up every pixel by its similarity. */
export function drawWhatCharacterizesIt(): string {
  // Similarity of each land to arable land's signature
  const similarities: Record<string, number> = { a: 1, c: 0.3, b: 0.08 };
  return wrapFigure(
    190,
    122,
    ABOUT.whyCaptions[1],
    `<g data-signature="0 0 190 20 0" data-color="${getColor(0)}"></g>
    ${drawPixels(COMPARISON_MAP, (letter) => paintLand(letter, true), [0, 28, 14, 2])}
    ${drawPixels(COMPARISON_MAP, (letter) => `${paint(0)} opacity="${similarities[letter]}"`, [0, 28, 14, 2])}`,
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

/** Draw a card that floats over a figure's map, like the app's tooltip. */
function drawCard(rows: string): string {
  return `<rect class="fig-card" x="72" y="21" width="104" height="96" rx="4"/>${rows}`;
}

/** Draw each pixel in the colour of its strongest signature, with the signatures' names. */
function drawCompose(): string {
  const names = ABOUT.exampleSignatures
    .map(
      (name, slot) =>
        `<rect x="82" y="${36 + slot * 28}" width="9" height="9" rx="2" ${paint(slot)}/><text class="fig-tiny" x="98" y="${44 + slot * 28}">${name}</text>`,
    )
    .join("");
  return `${drawPixels(SIGNATURE_MAP, (letter) => paint(Number(letter)))}${drawCard(names)}`;
}

/** Draw each pixel's probability for its strongest signature, with one pixel's in a card. */
function drawAssociation(): string {
  const at = (column: number, row: number) => SIGNATURE_MAP[row]?.[column];
  // The share of a pixel's neighbours that have its signature stands in for its probability
  const getProbability = (column: number, row: number) => {
    const neighbours = [-1, 0, 1].flatMap((down) =>
      [-1, 0, 1].map((right) => at(column + right, row + down)),
    );
    const known = neighbours.filter((neighbour) => neighbour !== undefined);
    const alike = known.filter((neighbour) => neighbour === at(column, row));
    return (alike.length - 1) / (known.length - 1);
  };
  const color = toCssColor(ABOUT_ASSOCIATION_COLOR);
  const pixels = drawPixels(
    SIGNATURE_MAP,
    (_, column, row) =>
      `fill="${color}" opacity="${(0.12 + 0.88 * getProbability(column, row)).toFixed(2)}"`,
  );
  // The inspected pixel lies where three signatures meet
  const [column, row] = [2, 1];
  const probability = getProbability(column, row);
  const [low, high] = ABOUT.associationCard;
  const slot = Number(at(column, row));
  return `<defs><linearGradient id="association-ramp"><stop offset="0" stop-color="${color}" stop-opacity="0.12"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>
    ${pixels}
    <rect class="fig-accent-line" x="${column * 20 - 2}" y="${row * 20 + 8}" width="24" height="24" rx="3"/>
    <path class="fig-line" d="M${column * 20 + 22} ${row * 20 + 20}H72"/>
    ${drawCard(`<circle cx="84" cy="38" r="3.5" ${paint(slot)}/><text class="fig-tiny" x="92" y="41">${ABOUT.exampleSignatures[slot]}</text>
    <text class="fig-value" x="82" y="68">${Math.round(probability * 100)} %</text>
    <rect x="82" y="76" width="84" height="6" rx="2" fill="url(#association-ramp)"/>
    <path class="fig-strong-line" d="M${82 + probability * 84} 72V86"/>
    <text class="fig-small" x="82" y="102">${low}</text>
    <text class="fig-small" x="166" y="102" text-anchor="end">${high}</text>`)}`;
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

/** Draw the pixels in three dimensions in the colours of their signatures, each cloud labelled. */
function drawRelationships(): string {
  // Each signature's cloud of pixels and the place of its label
  const clusters = [
    [0, [72, 72], [26, 22], [40, 40]],
    [2, [112, 88], [24, 16], [138, 110]],
    [1, [140, 58], [18, 16], [124, 32]],
  ] as const;
  const clouds = clusters
    .map(
      ([slot, centre, radii, [x, y]]) =>
        `${drawPoints(scatterPoints([...centre], [...radii], 18), paint(slot))}<circle cx="${x}" cy="${y - 3.5}" r="3" ${paint(slot)}/><text class="fig-tiny" x="${x + 6}" y="${y}">${ABOUT.exampleSignatures[slot]}</text>`,
    )
    .join("");
  return `<g transform="translate(0 -14)">
    <path class="fig-line" d="M24 120H176M24 120V36M24 120l22 -18"/>${clouds}</g>`;
}

/** Wrap a feature's figure with its name, and a number for a step of the search. */
function buildFeature(name: string, figure: string, number = ""): string {
  const numbered = number
    ? `<span class="about-feature-number mono">${number}</span>`
    : "";
  return `<figure class="about-figure about-feature">${wrapFigure(180, 140, name, figure)}<figcaption>${numbered}${name}</figcaption></figure>`;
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

/** Draw the eight features beyond a search. */
export function drawFeatures(): string {
  const figures = [
    drawBlend,
    drawCompose,
    drawAssociation,
    drawInspect,
    drawQuality,
    drawDelimit,
    drawFollow,
    drawRelationships,
  ];
  return figures
    .map((draw, i) => buildFeature(ABOUT.features[i], draw()))
    .join("");
}

// ALPHAEARTH EMBEDDINGS

/** Draw a pixel of the sketched map and the 64 values of its embedding in a row. */
export function drawEmbedding(): string {
  const labels = ABOUT.embeddingsLabels;
  const [cellWidth, vectorLeft] = [7.2, 162];
  const vectorRight = vectorLeft + 64 * cellWidth;
  // Each dimension's value from −1 to 1 sets how bright its cell is
  const cells = Array.from({ length: 64 }, (_, dimension) => {
    const value =
      0.6 * Math.sin(dimension * 2.7 + 1) + 0.4 * Math.sin(dimension * 0.9);
    return `<rect class="fig-text-fill" x="${(vectorLeft + dimension * cellWidth).toFixed(1)}" y="4" width="${cellWidth - 1}" height="18" rx="1" opacity="${(0.1 + 0.4 * (value + 1)).toFixed(2)}"/>`;
  }).join("");
  return wrapFigure(
    720,
    42,
    ABOUT.embeddingsHeading,
    `<defs>${drawArrowhead("embedding-arrow")}</defs>
    ${drawPixels(
      LAND_MAP.slice(0, 3).map((row) => row.slice(0, 5)),
      (letter) => paintLand(letter),
      [0, 4, 10, 1.5],
    )}
    <rect class="fig-accent-line" x="21" y="13.5" width="14" height="14" rx="2"/>
    <text class="fig-small" x="70" y="25">${labels.pixel}</text>
    <path class="fig-line" d="M134 21H152" marker-end="url(#embedding-arrow)"/>
    ${cells}
    <text class="fig-mono" x="${vectorLeft}" y="38">${labels.first}</text>
    <text class="fig-mono" x="${(vectorLeft + vectorRight) / 2}" y="38" text-anchor="middle">${labels.dimensions}</text>
    <text class="fig-mono" x="${vectorRight}" y="38" text-anchor="end">${labels.last}</text>
    <text class="fig-small" x="${vectorRight + 14}" y="17">${labels.bytes}</text>`,
  );
}

// RESIDUAL VECTOR QUANTIZATION

/** Follow one pixel through both codebooks, then rebuild it and store its two codes. */
export function drawQuantization(): string {
  const labels = ABOUT.quantizationLabels;
  const { mean, offset, leftover, inverseLength } = ABOUT_QUANTIZATION_COLORS;
  const [meanColor, offsetColor, leftoverColor, inverseLengthColor] = [
    mean,
    offset,
    leftover,
    inverseLength,
  ].map(toCssColor);
  const pixelColor = "var(--text-muted)";
  // The four steps are equally wide, with a chevron in the gap after each
  const starts = [0, 186, 372, 558];
  // Step 1 finds the pixel's nearest mean among the stage-1 codebook's means
  const means = [
    [14, 34],
    [52, 28],
    [100, 24],
    [144, 34],
    [18, 70],
    [130, 62],
    [150, 98],
    [110, 100],
  ];
  const [meanX, meanY] = [50, 84];
  const [pixelX, pixelY] = [80, 62];
  const stage1 = `${drawPoints(means as [number, number][], `class="fig-point"`, 3)}
    <path class="fig-line fig-dashed" style="stroke: ${leftoverColor}" d="M${meanX} ${meanY}L${pixelX} ${pixelY}"/>
    <circle cx="${meanX}" cy="${meanY}" r="4" fill="${meanColor}"/>
    <circle cx="${pixelX}" cy="${pixelY}" r="4" fill="${pixelColor}"/>
    <text class="fig-small" style="fill: ${pixelColor}" x="${pixelX + 8}" y="${pixelY - 4}">${labels.pixel}</text>
    <text class="fig-small" style="fill: ${meanColor}" x="${meanX}" y="${meanY + 18}" text-anchor="middle">${labels.mean}</text>`;
  // Step 2 matches the leftover, pixel minus mean, to the nearest offset of the stage-2
  // codebook, which all means share
  const [originX, originY] = [starts[1] + 56, 72];
  const fan = [0, 45, 90, 135, 180, -135, -90]
    .map(
      (angle) =>
        `<path class="fig-line" d="M${originX} ${originY}L${getPolarPoint([originX, originY], angle, 34).join(" ")}" marker-end="url(#quantization-arrow)"/>`,
    )
    .join("");
  const [offsetX, offsetY] = getPolarPoint([originX, originY], -50, 42);
  const [leftoverX, leftoverY] = getPolarPoint([originX, originY], -18, 46);
  const stage2 = `${fan}
    <path class="fig-line" style="stroke: ${offsetColor}; stroke-width: 1.7" d="M${originX} ${originY}L${offsetX} ${offsetY}" marker-end="url(#quantization-offset)"/>
    <path class="fig-line fig-dashed" style="stroke: ${leftoverColor}; stroke-width: 1.7" d="M${originX} ${originY}L${leftoverX} ${leftoverY}"/>
    <circle cx="${leftoverX}" cy="${leftoverY}" r="3" fill="${leftoverColor}"/>
    <text class="fig-small" style="fill: ${offsetColor}" x="${offsetX}" y="${offsetY - 8}" text-anchor="middle">${labels.offset}</text>
    <text class="fig-small" style="fill: ${leftoverColor}" x="${leftoverX + 7}" y="${leftoverY + 4}">${labels.leftover}</text>`;
  // Step 3 adds the offset to the mean's vector. The sum misses length 1, so the inverse
  // length scales it back onto the arc of length 1, close to the pixel.
  const [zeroX, zeroY, unit] = [starts[2] + 14, 112, 70];
  const [meanEndX, meanEndY] = getPolarPoint([zeroX, zeroY], -6, 62);
  const [sumX, sumY] = getPolarPoint([zeroX, zeroY], -50, 104);
  const [offsetEndX, offsetEndY] = getPolarPoint([zeroX, zeroY], -49.4, 99);
  const [scaledX, scaledY] = getPolarPoint([zeroX, zeroY], -50, unit);
  const [arcStartX, arcStartY] = getPolarPoint([zeroX, zeroY], -20, unit);
  const [arcEndX, arcEndY] = getPolarPoint([zeroX, zeroY], -85, unit);
  const rebuild = `<path class="fig-line fig-dashed" d="M${arcStartX} ${arcStartY}A${unit} ${unit} 0 0 0 ${arcEndX} ${arcEndY}"/>
    <text class="fig-small" x="${arcEndX + 4}" y="${arcEndY - 6}">${labels.unit}</text>
    <circle class="fig-point-strong" cx="${zeroX}" cy="${zeroY}" r="2.5"/>
    <text class="fig-small" x="${zeroX - 6}" y="${zeroY + 4}" text-anchor="end">${labels.origin}</text>
    <path class="fig-line" style="stroke: ${meanColor}; stroke-width: 1.7" d="M${zeroX} ${zeroY}L${meanEndX} ${meanEndY}"/>
    <circle cx="${meanEndX}" cy="${meanEndY}" r="4" fill="${meanColor}"/>
    <path class="fig-line" style="stroke: ${offsetColor}; stroke-width: 1.7" d="M${meanEndX} ${meanEndY}L${offsetEndX} ${offsetEndY}" marker-end="url(#quantization-offset)"/>
    <circle cx="${sumX}" cy="${sumY}" r="3" fill="none" stroke="var(--text)"/>
    <path class="fig-line" style="stroke: ${inverseLengthColor}; stroke-width: 1.7" d="M${sumX} ${sumY}L${scaledX} ${scaledY}" marker-end="url(#quantization-inverse)"/>
    <circle cx="${scaledX}" cy="${scaledY}" r="4" fill="${pixelColor}"/>
    <text class="fig-small" style="fill: ${meanColor}" x="${meanEndX + 8}" y="${meanEndY + 4}">${labels.meanAlone}</text>
    <text class="fig-small" style="fill: ${offsetColor}" x="${meanEndX + 6}" y="${meanEndY - 30}">${labels.offsetAlone}</text>
    <text class="fig-small" style="fill: ${inverseLengthColor}" x="${sumX + 8}" y="${sumY + 4}">${labels.rescale}</text>
    <text class="fig-small" style="fill: ${pixelColor}" x="${scaledX - 8}" y="${scaledY + 12}" text-anchor="end">${labels.rebuilt}</text>`;
  // Step 4 stores the two codes and the inverse length in the four bytes of a PNG pixel
  const bytes = [
    [["R", "G"], meanColor],
    [["B"], offsetColor],
    [["A"], inverseLengthColor],
  ] as const;
  const storage = bytes
    .map(
      ([names, color], row) =>
        `${names.map((name, i) => `<rect class="fig-box" style="stroke: ${color}" x="${starts[3] + i * 18}" y="${30 + row * 26}" width="16" height="16" rx="2"/><text class="fig-byte" x="${starts[3] + 8 + i * 18}" y="${41 + row * 26}" text-anchor="middle">${name}</text>`).join("")}<text class="fig-small" style="fill: ${color}" x="${starts[3] + 40}" y="${42 + row * 26}">${ABOUT.quantizationBytes[row]}</text>`,
    )
    .join("");
  // Each step is numbered like the steps of a search
  const steps = ABOUT.quantizationSteps
    .map(
      (title, i) =>
        `<text class="fig-step" x="${starts[i]}" y="10"><tspan class="fig-step-number">${String(i + 1).padStart(2, "0")}</tspan><tspan dx="7">${title}</tspan></text>`,
    )
    .join("");
  const chevrons = starts
    .slice(1)
    .map((start) => `<path class="fig-line" d="M${start - 14} 62l6 6-6 6"/>`)
    .join("");
  return wrapFigure(
    720,
    118,
    ABOUT.quantizationHeading,
    `<defs>${drawArrowhead("quantization-arrow")}${drawArrowhead("quantization-offset", `fill="${offsetColor}"`)}${drawArrowhead("quantization-inverse", `fill="${inverseLengthColor}"`)}</defs>
    ${steps}${stage1}${stage2}${rebuild}${storage}${chevrons}`,
  );
}

// SIGNATURES AND EVALUATION

/** Draw a class's pixels on its source map and in embedding space, where they set its signature. */
export function drawClassSignature(): string {
  const map = ["aab00", "ab000", "bb0cc", "cbbcc"];
  // The area's pixels spread wide across and little up, the class's pixels lie apart
  const area = scatterPoints([160, 62], [50, 18], 50);
  const members = scatterPoints([200, 22], [14, 9], 14);
  // The signature leans away from the direction the area spreads most in
  return wrapFigure(
    220,
    104,
    ABOUT.evaluationSteps[0][0],
    `<defs>${drawArrowhead("signature-arrow")}${drawArrowhead("signature-accent", `class="fig-accent"`)}</defs>
    ${drawPixels(map, (letter) => (letter === "0" ? paint(0) : paintLand(letter, true)), [0, 12, 14, 2])}
    <text class="fig-small" x="39" y="100" text-anchor="middle">${ABOUT.signatureLabels.map}</text>
    <path class="fig-line" d="M84 43H102" marker-end="url(#signature-arrow)"/>
    ${drawPoints(area, `class="fig-point"`, 2.4)}
    ${drawPoints(members, paint(0), 2.4)}
    <path class="fig-line fig-dashed" d="M160 62L200 22"/>
    <circle class="fig-mean" cx="160" cy="62" r="4"/>
    <circle class="fig-mean" cx="200" cy="22" r="4"/>
    <path class="fig-accent-line" d="M160 62L167 14" marker-end="url(#signature-accent)"/>
    <text class="fig-small fig-accent-text" x="162" y="8" text-anchor="end">${ABOUT.signatureLabels.signature}</text>
    <text class="fig-small" x="160" y="100" text-anchor="middle">${ABOUT.signatureLabels.space}</text>`,
  );
}

/** Draw how many pixels of the class and of the rest reach each similarity, and the F1 at each threshold. */
export function drawBestF1(): string {
  // The figure draws the class, the threshold and the best F1 in its own accent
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
  const [left, width, base, scale] = [12, 14, 40, 1.5];
  const bars = inClass
    .map(
      (count, i) =>
        `<rect class="fig-point" x="${left + i * width}" y="${base - others[i] * scale}" width="${width - 2}" height="${others[i] * scale}" rx="1"/><rect x="${left + i * width + 3}" y="${base - count * scale}" width="${width - 8}" height="${count * scale}" rx="1" class="fig-accent"/>`,
    )
    .join("");
  const toY = (f1: number) => 88 - f1 * 38;
  const curve = f1s
    .map(
      (f1, i) =>
        `${i === 0 ? "M" : "L"}${left + (i + 1) * width - 1} ${toY(f1).toFixed(1)}`,
    )
    .join("");
  const threshold = left + (best + 1) * width - 1;
  return wrapFigure(
    220,
    104,
    ABOUT.evaluationSteps[1][0],
    `<g style="--accent: ${toCssColor(ABOUT_BEST_F1_COLOR)}"><rect class="fig-retrieved" x="${left}" y="4" width="${threshold - left}" height="${base - 4}"/>
    <text class="fig-small fig-accent-text" x="${left + 2}" y="14">${ABOUT.f1Labels.retrieved}</text>
    ${bars}
    <path class="fig-line" d="M${left} ${base}H208"/>
    <path class="fig-strong-line" d="${curve}"/>
    <path class="fig-accent-line fig-dashed" d="M${threshold} 4V90"/>
    <circle class="fig-point-strong" cx="${threshold}" cy="${toY(f1s[best])}" r="3.5"/>
    <text class="fig-mono fig-accent-text" x="${threshold + 8}" y="${toY(f1s[best]) - 4}">${ABOUT.f1Labels.best} ${f1s[best].toFixed(2)}</text>
    <text class="fig-small" x="0" y="${toY(0.5) + 4}">F1</text>
    <text class="fig-small" x="${left}" y="102">100 %</text>
    <text class="fig-small" x="110" y="102" text-anchor="middle">${ABOUT.f1Labels.legend}</text>
    <text class="fig-small" x="208" y="102" text-anchor="end">0 %</text></g>`,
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
  const [left, right, top, base] = [24, 220, 12, 68];
  const toY = (f1: number) => base - (f1 / maxF1) * (base - top);
  const groupWidth = (right - left) / rows.length;
  const [barWidth, barGap] = [22, 3];
  const fills = [`class="fig-point"`, paint(1)];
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
    104,
    ABOUT.evaluationSteps[2][0],
    `${grid}<path class="chart-baseline" d="M${left} ${base}H${right}"/>${groups}${legend}`,
  );
}

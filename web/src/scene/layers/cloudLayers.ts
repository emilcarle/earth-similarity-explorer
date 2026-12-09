import type { Layer } from "@deck.gl/core";
import {
  LineLayer,
  PathLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
  TextLayer,
} from "@deck.gl/layers";
import type { CloudPoints } from "../../data/points";
import {
  CLOUD_AXIS_LABEL_SIZE_PX,
  CLOUD_LABEL_CHAR_PX,
  CLOUD_LABEL_LINE_PX,
  CLOUD_LABEL_MERGE_PX,
  CLOUD_LABEL_PADDING_PX,
  CLOUD_LABEL_SIZE_PX,
} from "../../settings";
import {
  CLOUD_AXIS_COLOR,
  CLOUD_AXIS_LABEL_COLOR,
  CLOUD_LABEL_FILL,
  CLOUD_LABEL_HOVER_FILL,
  CLOUD_LABEL_TEXT_COLOR,
  CLOUD_LINE_COLOR,
  CLOUD_LINE_MAX_OPACITY,
  CLOUD_LINE_MAX_WIDTH_PX,
  CLOUD_PLANE_FILL_ALPHA,
  CLOUD_PLANE_LINE_ALPHA,
  HOVER_OPACITY,
  HOVER_RING_PX,
  type Rgb,
} from "../../theme/colors";
import {
  CloudExtension,
  type CloudExtensionProps,
  SquarePointCloudLayer,
} from "./cloud";

// The cloud's layers: the points and the halos of the selected ones, the axes with their
// labels and the similarity's ticks, the plane at the slider's threshold, the class
// labels, the lines from a hovered label to its points, and the ring around the point
// under the pointer.

/** A place in the scene as [x, y, z]. */
export type Place = [number, number, number];

/** The font of the cloud's numbers, and of its class labels. */
const NUMBER_FONT = '"JetBrains Mono", monospace';
const LABEL_FONT = '"Inter Tight", system-ui, sans-serif';

/** The data of a cloud's point layer. It stays the same object while the points keep their attributes, so deck.gl uploads them to the GPU only once. */
export type CloudData = {
  length: number;
  attributes: Record<
    string,
    { value: Float32Array | Uint8Array; size: number }
  >;
};

/** Return a cloud's points, which of them are selected and their most probable classes as binary data for its point layers. */
export function buildCloudData(
  points: CloudPoints,
  selected: Float32Array,
  classes: Uint8Array,
): CloudData {
  // deck.gl reads each attribute from these arrays without a JavaScript call per point
  return {
    length: points.count,
    attributes: {
      getPosition: { value: points.positions, size: 3 },
      getColor: { value: points.colors, size: 4 },
      getCodes: { value: points.codes, size: 2 },
      getInverseLength: { value: points.inverseLengths, size: 1 },
      getStackOffset: { value: points.stackOffsets, size: 3 },
      getSelected: { value: selected, size: 1 },
      getClasses: { value: classes, size: 2 },
    },
  };
}

/** The pixels in view as squares placed and coloured by the cloud extension, or the halos of the selected ones. */
export function cloudPointsLayer(
  data: CloudData,
  props: CloudExtensionProps,
  opacity: number,
  pickable: boolean,
): SquarePointCloudLayer<CloudExtensionProps> {
  return new SquarePointCloudLayer<CloudExtensionProps>({
    id: props.halo ? "cloud-halos" : "cloud",
    data,
    opacity,
    // Clicks and the pointer report which point they are on
    pickable: pickable && !props.halo,
    extensions: [new CloudExtension()],
    ...props,
    // The halos add their light to what lies behind them and hide nothing
    parameters: props.halo
      ? {
          depthWriteEnabled: false,
          blendColorOperation: "add",
          blendColorSrcFactor: "src-alpha",
          blendColorDstFactor: "one",
          blendAlphaOperation: "add",
          blendAlphaSrcFactor: "one",
          blendAlphaDstFactor: "one",
        }
      : {},
  });
}

/** One of the cloud's axes, from its negative to its positive end, with its label. */
type CloudAxis = { from: Place; to: Place; label: string };

/** A tick on the similarity axis, with its label. */
type AxisTick = { place: Place; label: string };

/** The cloud's three axes through its centre from −1 to +1 (halfWidth scene metres), each labelled at its positive end, and ticks along the similarity axis. */
export function cloudAxesLayers(
  halfWidth: number,
  labels: string[],
  ticks: AxisTick[],
  opacity: number,
): Layer[] {
  // The three axes run along x, y and z
  const axes: CloudAxis[] = labels.map((label, i) => {
    const end: Place = [0, 0, 0];
    end[i] = halfWidth;
    return { from: [-end[0], -end[1], -end[2]], to: end, label };
  });
  // A tick is a short line across the axis, a fiftieth of the half-width long
  const tickLength = halfWidth / 50;
  return [
    // The cloud's points in front of an axis hide it, which shows the depth
    new LineLayer<CloudAxis>({
      id: "cloud-axes",
      data: axes,
      opacity,
      getSourcePosition: (axis) => axis.from,
      getTargetPosition: (axis) => axis.to,
      getColor: CLOUD_AXIS_COLOR,
      widthUnits: "pixels",
      getWidth: 1,
    }),
    new LineLayer<AxisTick>({
      id: "cloud-axis-ticks",
      data: ticks,
      opacity,
      getSourcePosition: ({ place }) => [place[0], -tickLength, 0],
      getTargetPosition: ({ place }) => [place[0], tickLength, 0],
      getColor: CLOUD_AXIS_COLOR,
      widthUnits: "pixels",
      getWidth: 1,
    }),
    // The labels stay readable in front of the points, just beyond each positive end
    new TextLayer<CloudAxis>({
      id: "cloud-axis-labels",
      data: axes,
      opacity,
      getPosition: (axis) => axis.to,
      getText: (axis) => axis.label,
      getColor: CLOUD_AXIS_LABEL_COLOR,
      getSize: CLOUD_AXIS_LABEL_SIZE_PX,
      getTextAnchor: "start",
      getAlignmentBaseline: "center",
      getPixelOffset: [6, 0],
      fontFamily: NUMBER_FONT,
      // The font's characters are taken from the labels, which hold a middle dot
      characterSet: "auto",
      parameters: { depthCompare: "always" },
    }),
    new TextLayer<AxisTick>({
      id: "cloud-axis-tick-labels",
      data: ticks,
      opacity: opacity * 0.8,
      getPosition: ({ place }) => place,
      getText: ({ label }) => label,
      getColor: CLOUD_AXIS_LABEL_COLOR,
      getSize: CLOUD_AXIS_LABEL_SIZE_PX - 1,
      getTextAnchor: "middle",
      getAlignmentBaseline: "top",
      getPixelOffset: [0, 8],
      fontFamily: NUMBER_FONT,
      characterSet: "auto",
      parameters: { depthCompare: "always" },
    }),
  ];
}

/** The plane across the similarity axis at the slider's threshold, from −1 to +1 on the other two axes (halfWidth scene metres), in the overlay's accent and labelled with the slider's value. The lit points lie on its positive side. */
export function cloudPlaneLayers(
  x: number,
  halfWidth: number,
  color: Rgb,
  label: string,
  opacity: number,
): Layer[] {
  const corners: Place[] = [
    [x, -halfWidth, -halfWidth],
    [x, halfWidth, -halfWidth],
    [x, halfWidth, halfWidth],
    [x, -halfWidth, halfWidth],
  ];
  // The plane hides nothing behind it, so points on both sides stay visible through it
  const parameters = { depthWriteEnabled: false };
  return [
    new SolidPolygonLayer<Place[]>({
      id: "cloud-plane",
      data: [corners],
      opacity,
      getPolygon: (polygon) => polygon,
      getFillColor: [...color, CLOUD_PLANE_FILL_ALPHA],
      // The plane stands upright, so it is split into triangles in its own plane instead
      // of the map's
      _full3d: true,
      parameters,
    }),
    new PathLayer<Place[]>({
      id: "cloud-plane-outline",
      data: [[...corners, corners[0]]],
      opacity,
      getPath: (path) => path,
      getColor: [...color, CLOUD_PLANE_LINE_ALPHA],
      widthUnits: "pixels",
      getWidth: 1.2,
      parameters,
    }),
    // The value sits where the plane crosses the similarity axis, near the points
    new TextLayer<Place>({
      id: "cloud-plane-label",
      data: [[x, 0, 0]],
      opacity,
      getPosition: (place) => place,
      getText: () => label,
      getColor: color,
      getSize: CLOUD_LABEL_SIZE_PX,
      getTextAnchor: "start",
      getAlignmentBaseline: "bottom",
      getPixelOffset: [6, -8],
      fontFamily: NUMBER_FONT,
      fontWeight: 600,
      background: true,
      getBackgroundColor: CLOUD_LABEL_FILL,
      backgroundPadding: [5, 2],
      backgroundBorderRadius: 3,
      characterSet: "auto",
      parameters: { depthCompare: "always" },
    }),
  ];
}

/** A class label in the cloud, at its place, naming one or more classes whose labels lie close together on the screen. */
export type CloudLabel = { place: Place; text: string; keys: string[] };

/** A class label before merging, with its class's key and name, its place and where that place lies on the screen. */
export type LabelCandidate = {
  key: string;
  name: string;
  place: Place;
  screen: [number, number];
};

/** Return the half-width and half-height of a label's box on the screen from its lines of text, with the gap kept around it. */
function getLabelHalfSize(lines: string[]): [number, number] {
  const [paddingX, paddingY] = CLOUD_LABEL_PADDING_PX;
  return [
    (Math.max(...lines.map((line) => line.length)) * CLOUD_LABEL_CHAR_PX) / 2 +
      paddingX +
      CLOUD_LABEL_MERGE_PX / 2,
    (lines.length * CLOUD_LABEL_LINE_PX) / 2 +
      paddingY +
      CLOUD_LABEL_MERGE_PX / 2,
  ];
}

/** Return the labels of some classes, in their order (the largest share first). A label whose box would overlap the box of a label placed before it joins that label, which then names both classes. */
export function mergeLabels(candidates: LabelCandidate[]): CloudLabel[] {
  const placed: (CloudLabel & { screen: [number, number]; lines: string[] })[] =
    [];
  for (const candidate of candidates) {
    const [halfWidth, halfHeight] = getLabelHalfSize([candidate.name]);
    const near = placed.find((label) => {
      const [labelWidth, labelHeight] = getLabelHalfSize(label.lines);
      return (
        Math.abs(label.screen[0] - candidate.screen[0]) <
          labelWidth + halfWidth &&
        Math.abs(label.screen[1] - candidate.screen[1]) <
          labelHeight + halfHeight
      );
    });
    if (near) {
      near.lines.push(candidate.name);
      near.keys.push(candidate.key);
    } else {
      placed.push({
        place: candidate.place,
        text: "",
        keys: [candidate.key],
        screen: candidate.screen,
        lines: [candidate.name],
      });
    }
  }
  return placed.map(({ place, keys, lines }) => ({
    place,
    keys,
    text: lines.join("\n"),
  }));
}

/** The class labels, floating in front of the points, the hovered one highlighted. */
export function cloudLabelsLayer(
  labels: CloudLabel[],
  hoveredKeys: string[] | null,
  opacity: number,
  pickable: boolean,
): TextLayer<CloudLabel> {
  const isHovered = (label: CloudLabel) =>
    hoveredKeys !== null && label.keys[0] === hoveredKeys[0];
  return new TextLayer<CloudLabel>({
    id: "cloud-labels",
    data: labels,
    opacity,
    pickable,
    getPosition: (label) => label.place,
    getText: (label) => label.text,
    getColor: CLOUD_LABEL_TEXT_COLOR,
    getSize: CLOUD_LABEL_SIZE_PX,
    getTextAnchor: "middle",
    getAlignmentBaseline: "center",
    fontFamily: LABEL_FONT,
    fontWeight: 500,
    lineHeight: 1.25,
    characterSet: "auto",
    background: true,
    getBackgroundColor: (label) =>
      isHovered(label) ? CLOUD_LABEL_HOVER_FILL : CLOUD_LABEL_FILL,
    getBorderColor: [255, 255, 255, 60],
    getBorderWidth: 1,
    backgroundPadding: CLOUD_LABEL_PADDING_PX,
    backgroundBorderRadius: 4,
    updateTriggers: { getBackgroundColor: hoveredKeys?.join() },
    parameters: { depthCompare: "always" },
  });
}

/** A line from a class label to a point of the class, with the class's probability there. */
export type ClassLine = { from: Place; to: Place; probability: number };

/** Lines from a hovered class label to its points, wider and brighter where the class is more probable. */
export function cloudLinesLayer(lines: ClassLine[]): LineLayer<ClassLine> {
  return new LineLayer<ClassLine>({
    id: "cloud-lines",
    data: lines,
    getSourcePosition: (line) => line.from,
    getTargetPosition: (line) => line.to,
    getColor: (line) => [
      ...CLOUD_LINE_COLOR,
      Math.round(255 * CLOUD_LINE_MAX_OPACITY * line.probability),
    ],
    widthUnits: "pixels",
    getWidth: (line) => CLOUD_LINE_MAX_WIDTH_PX * line.probability,
    parameters: { depthWriteEnabled: false },
  });
}

/** A soft white ring around the cloud point under the pointer. */
export function cloudHoverLayer(place: Place): ScatterplotLayer<Place> {
  return new ScatterplotLayer<Place>({
    id: "cloud-hover",
    data: [place],
    getPosition: (point) => point,
    getRadius: HOVER_RING_PX,
    radiusUnits: "pixels",
    filled: true,
    getFillColor: [255, 255, 255, Math.round(255 * HOVER_OPACITY)],
    stroked: true,
    getLineColor: [255, 255, 255, 230],
    lineWidthUnits: "pixels",
    getLineWidth: 1.5,
    parameters: { depthCompare: "always" },
  });
}

import sharedSettings from "../../src/earth_similarity_explorer/shared_settings.json";

export type Rgb = [number, number, number];

export const API_URL = import.meta.env.VITE_API_URL ?? "/api";
export const RELEASE_URL =
  import.meta.env.VITE_RELEASE_URL ?? "/release/{area}";
export const AREA_ID = "upper-bavaria";

export const NO_CODE_ID = 2 ** sharedSettings.CODE_ID_BITS - 1;
export const SCORE_LEVEL_MAX = sharedSettings.SCORE_LEVEL_MAX;
export const SELECTION_MAX_POLYGONS = sharedSettings.SELECTION_MAX_POLYGONS;
export const SELECTION_MAX_VERTICES = sharedSettings.SELECTION_MAX_VERTICES;
export const SELECTION_MAX_CLASSES = sharedSettings.SELECTION_MAX_CLASSES;
export const SLIDER_STEPS = sharedSettings.SLIDER_STEPS;
export const SELECTION_LEVEL_HEADER = sharedSettings.SELECTION_LEVEL_HEADER;
export const SLIDER_MARKS_HEADER = sharedSettings.SLIDER_MARKS_HEADER;
export const QUERY_HEADER = sharedSettings.QUERY_HEADER;
export const CLASS_THRESHOLD_HEADER = sharedSettings.CLASS_THRESHOLD_HEADER;
export const CLASS_SCALE_HEADER = sharedSettings.CLASS_SCALE_HEADER;
export const CLOUD_EXPLAINED_VARIANCE_HEADER =
  sharedSettings.CLOUD_EXPLAINED_VARIANCE_HEADER;
export const CLOUD_CENTRE_HEADER = sharedSettings.CLOUD_CENTRE_HEADER;
export const CLOUD_SIMILARITY_UNIT_HEADER =
  sharedSettings.CLOUD_SIMILARITY_UNIT_HEADER;
export const CLOUD_CLASSES_HEADER = sharedSettings.CLOUD_CLASSES_HEADER;
export const BODY_HASH_HEADER = sharedSettings.BODY_HASH_HEADER;
export const PINNED_RELEASES: Record<string, string> =
  sharedSettings.PINNED_RELEASES;

export const MAX_TILE_PIXEL_WIDTH_PX = 0.5;
export const MAX_TILE_PIXELS_PER_AXIS = 4;
export const MAX_CACHED_TILES = 48;
export const TILE_LOAD_DELAY_MS = 300;
export const TILE_REVEAL_WAIT_MS = 1000;
export const TILE_FADE_S = 0.4;
export const CODE_TEXTURE_WIDTH = 4096;

export const EOX_TILE_URL =
  "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg";
export const EOX_TILE_SIZE_PX = 256;
export const EOX_MAX_ZOOM = 14;
export const MERCATOR_WORLD_WIDTH_M = 2 * Math.PI * 6378137;
export const EOX_MAX_PARALLEL_REQUESTS = 12;
export const EOX_RETRIES = 3;
export const EOX_FIRST_RETRY_DELAY_MS = 300;
export const MAX_CACHED_IMAGERY_TILES = 96;
export const MAX_BACKDROP_TILES = 32;

export const SLIDER_POSITIONS = SLIDER_STEPS + 1;
export const DEFAULT_SLIDER_POSITION = 100;
export const SLIDER_GLIDE_MS = 300;
export const BREAK_FLASH_STAGGER_MS = 90;
export const SLIDER_MARK_MERGE_POSITIONS = 10;
export const SLIDER_TICK_PERCENTS = [100, 80, 60, 40, 20, 0];
export const SLIDER_COARSE_STEP = 10;
export const SLIDER_MAX_SLOWDOWN = 10;
export const SLIDER_SLOWDOWN_DISTANCE_PX = 160;
export const SLIDER_LOUPE_SPAN = 5;
export const SLIDER_LOUPE_WIDTH_PX = 200;

export const CLICK_MAX_MOVE_PX = 5;
export const POLYGON_CLOSE_PX = 12;
export const MAP_LABEL_MAX = 12;
export const MAP_LABEL_WIDTH_PX = 200;
export const MAP_LABEL_HEIGHT_PX = 28;
export const TOOLTIP_CLASS_COUNT = 5;

export const HIGHLIGHT_FADE_S = 0.45;
export const TRANSITION_BURST_PX = 46;
export const TRANSITION_SWIRL_PX = 34;
export const TRANSITION_MIN_FLOAT_S = 0.35;
export const TRANSITION_SETTLE_S = 1.2;
export const MAP_FADE_S = 0.45;
export const TRANSITION_RETURN_S = 1.5;
export const FLIGHT_S = 0.9;
export const FLIGHT_FILL_SHARE = 0.6;
export const SEARCH_HINT_S = 9;
export const HINT_POINTER_INSET_PX = 24;

export const CLOUD_ROTATION_X = 30;
export const CLOUD_HALF_WIDTH_SHARE = 0.8;
export const CLOUD_MIN_POINT_PX = 2;
export const CLOUD_HALO_PX = 7;
export const CLOUD_STACK_SPREAD = 0.002;
export const CLOUD_STACK_SPREAD_MAX = 0.05;
export const CLOUD_STACK_SEED = 0;
export const CLOUD_MIN_BRIGHTNESS = 0.15;
export const CLOUD_SATURATION = 1.2;
export const CLOUD_MAX_POINTS = 500_000;
export const CLOUD_MAX_TILES = 24;
export const MAX_WORKERS = 4;
export const CLOUD_AXIS_COLOR: Rgb = [120, 130, 140];
export const CLOUD_AXIS_LABEL_COLOR: Rgb = [210, 215, 220];
export const CLOUD_AXIS_LABEL_SIZE_PX = 12;
export const CLOUD_TICK_LABEL_SIZE_PX = 10;
export const CLOUD_TICK_PERCENT_STEP = 10;
export const CLOUD_TICK_LENGTH_SHARE = 0.025;
export const CLOUD_LABEL_GAP_PX = 12;
export const CLOUD_LABEL_CHAR_PX = 6.9;
export const CLOUD_LABEL_PADDING_PX = 14;
export const CLOUD_LABEL_HEIGHT_PX = 20;
export const CLOUD_LABEL_MAX_STEPS = 10;
export const CLOUD_CLASS_DOT_PX = 4;
export const CLOUD_CLASS_LINE_ALPHA = 60;
export const CLOUD_AXIS_FONT = '"JetBrains Mono", monospace';
export const CLOUD_PLANE_FILL_ALPHA = 40;
export const CLOUD_PLANE_LINE_ALPHA = 170;

export type Overlay = "trueColour" | "desaturated" | "similarity" | "classes";
export const OVERLAYS: Overlay[] = [
  "trueColour",
  "desaturated",
  "similarity",
  "classes",
];
export const OVERLAY_ACCENTS: Record<Overlay, Rgb> = {
  trueColour: [255, 95, 162],
  desaturated: [255, 194, 74],
  similarity: [70, 217, 255],
  classes: [96, 226, 128],
};
export const CLASS_COLORS: Rgb[] = [
  [255, 99, 71],
  [64, 156, 255],
  [255, 214, 51],
  [204, 102, 255],
  [255, 150, 40],
  [255, 120, 200],
  [150, 210, 255],
  [190, 130, 80],
  [140, 110, 230],
  [255, 170, 150],
];
export const HIGHLIGHT_OPACITY = 0.5;
export const SELECTION_COLOR: Rgb = [255, 255, 255];
export const SELECTED_OPACITY = 0.8;
export const SELECTED_GLOW_PX = 6;
export const SELECTED_GLOW_OPACITY = 0.6;
export const CLOUD_HIGHLIGHT_MIX = 0.7;
export const HEATMAP_RAMP: Rgb[] = [
  [59, 15, 112],
  [140, 41, 129],
  [222, 73, 104],
  [254, 159, 109],
  [252, 253, 191],
];
export const HEATMAP_OPACITY = 0.95;
export const DESATURATED_BRIGHTNESS = 0.55;
export const SELECTOR_COLOR: Rgb = [255, 255, 255];
export const SELECTOR_WIDTH_PX = 1.5;
export const HOVER_OPACITY = 0.22;
export const HOVER_RING_PX = 7;
export const NO_IMAGERY_COLOR: Rgb = [62, 68, 74];
export const BACKGROUND_COLOR: Rgb = [5, 7, 10];

const toCursor = (svg: string, fallback: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, ${fallback}`;
export const INSPECT_CURSOR = toCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="7" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3"/><circle cx="12" cy="12" r="7" fill="#fff" fill-opacity=".12" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="12" r="1.4" fill="#fff"/></svg>',
  "crosshair",
);
export const POLYGON_CURSOR = toCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#000" stroke-opacity=".5" stroke-width="3"/><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#fff" stroke-width="1.5"/><rect x="10.5" y="10.5" width="3" height="3" fill="#fff"/></svg>',
  "crosshair",
);

export const SMALL_SCREEN_WIDTH_PX = 900;
export const TOAST_DURATION_MS = 5000;

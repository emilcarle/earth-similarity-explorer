// Fixed values of the web page, in one place like settings.py in the Python package
import sharedSettings from "../../src/earth_similarity_explorer/shared_settings.json";

// ADDRESSES
// The search API, and the address of an area's release folder with {area} in place of the
// area ID and {release} in place of the pinned release. The dev server forwards /api to the
// local search API and serves the release stage's output of each area at /release/<area>
// (see vite.config.ts), which has no release name yet. A build for the published page
// takes both addresses from .env.production.
export const API_URL = import.meta.env.VITE_API_URL ?? "/api";
export const RELEASE_URL =
  import.meta.env.VITE_RELEASE_URL ?? "/release/{area}";
// The area the page shows
export const AREA_ID = "upper-bavaria";

// VALUES SHARED WITH THE API
// They live in shared_settings.json of the Python package, which settings.py reads too, so
// the page and the API always hold the same values. settings.py explains each of them.
// A code tile packs a pixel's two codes into one ID (R, G, B), and the largest ID marks
// pixels outside the area
export const NO_CODE_ID = 2 ** sharedSettings.CODE_ID_BITS - 1;
// The API sends each score as a level from 0 (minus the stage's score bound) to this value
// (plus the bound)
export const SCORE_LEVEL_MAX = sharedSettings.SCORE_LEVEL_MAX;
// Most polygons and vertices (in all rings) of a selection, which the API checks
export const SELECTION_MAX_POLYGONS = sharedSettings.SELECTION_MAX_POLYGONS;
export const SELECTION_MAX_VERTICES = sharedSettings.SELECTION_MAX_VERTICES;
// Most clicked cells of a selection, which the API checks
export const SELECTION_MAX_CELLS = sharedSettings.SELECTION_MAX_CELLS;
// The slider's log scale, from the whole area down to SLIDER_MIN_SHARE in
// SLIDER_STEPS_PER_DECADE steps per factor of ten, with one threshold per position
export const SLIDER_MIN_SHARE = sharedSettings.SLIDER_MIN_SHARE;
export const SLIDER_STEPS_PER_DECADE = sharedSettings.SLIDER_STEPS_PER_DECADE;
// Response headers that name the pyramid level a selection was read at, the class marks
// of a search, and the explained variance of a cloud's axes
export const SELECTION_LEVEL_HEADER = sharedSettings.SELECTION_LEVEL_HEADER;
export const SLIDER_MARKS_HEADER = sharedSettings.SLIDER_MARKS_HEADER;
export const QUERY_HEADER = sharedSettings.QUERY_HEADER;
export const CLOUD_EXPLAINED_VARIANCE_HEADER =
  sharedSettings.CLOUD_EXPLAINED_VARIANCE_HEADER;
// A request with a body carries the body's SHA-256 in this header, which CloudFront needs
// to sign the request for the API
export const BODY_HASH_HEADER = sharedSettings.BODY_HASH_HEADER;
// Release of each area that the page shows and the API serves, by area ID
export const PINNED_RELEASES: Record<string, string> =
  sharedSettings.PINNED_RELEASES;

// CODE TILES
// The page loads the coarsest pyramid level whose pixels appear at most this many screen
// pixels wide. Finer than the screen, so small features keep a pixel when zoomed out.
export const MAX_TILE_PIXEL_WIDTH_PX = 0.5;
// A screen pixel then covers at most this many tile pixels in each direction (tile pixels
// between a quarter and a half screen pixel wide), and is lit if any of them is
export const MAX_TILE_PIXELS_PER_AXIS = 4;
// Loaded code tiles kept on the GPU (about 1 MB each). The least recently needed go first.
export const MAX_CACHED_TILES = 48;
// The page loads the tiles in view once the camera has rested this long. Loaded coarser
// tiles stand in for the missing ones until then.
export const TILE_LOAD_DELAY_MS = 300;
// The code and imagery tiles of a view wait for each other at most this long, then fade
// in over their stand-ins together within TILE_FADE_S
export const TILE_REVEAL_WAIT_MS = 1000;
export const TILE_FADE_S = 0.4;
// The score and position textures hold one texel per code in rows of this many codes
export const CODE_TEXTURE_WIDTH = 4096;

// IMAGERY
// True-colour imagery from EOX Sentinel-2 cloudless 2024, in Web Mercator tiles of 256 ×
// 256 pixels. Zoom z splits the world into 2^z × 2^z tiles.
export const EOX_TILE_URL =
  "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg";
export const EOX_TILE_SIZE_PX = 256;
// Zoom 14 pixels are about 6.5 m wide in Bavaria, finer than Sentinel-2's 10 m, so
// finer zooms would only show the same pixels larger
export const EOX_MAX_ZOOM = 14;
// Width of the Web Mercator world in metres (the equator's length on a sphere of 6,378,137 m)
export const MERCATOR_WORLD_WIDTH_M = 2 * Math.PI * 6378137;
// EOX answers a burst of about 200 parallel requests with errors but 24 without, so the page
// sends at most this many at a time and retries a failed one a few times, waiting 300 ms,
// then 600 ms, then 1.2 s
export const EOX_MAX_PARALLEL_REQUESTS = 12;
export const EOX_RETRIES = 3;
export const EOX_FIRST_RETRY_DELAY_MS = 300;
// Loaded imagery tiles kept on the GPU (about 0.25 MB each)
export const MAX_CACHED_IMAGERY_TILES = 96;
// Imagery tiles that stay loaded and drawn under all others over the whole area, so a tile
// still loading shows blurred instead of the background (25 tiles of zoom 9 for Upper Bavaria)
export const MAX_BACKDROP_TILES = 32;

// SLIDER
// Positions with a share (401), one per step and the first for the whole area. One more
// position at the right end highlights nothing.
export const SLIDER_SHARE_POSITIONS =
  Math.round(-Math.log10(SLIDER_MIN_SHARE) * SLIDER_STEPS_PER_DECADE) + 1;
// The slider starts at the position for this share of the area, for every search
export const DEFAULT_SLIDER_SHARE = 0.01;
// A click on a natural break glides the slider there in this time
export const SLIDER_GLIDE_MS = 300;
// The marks of a search's natural breaks flash one after the other this far apart
export const BREAK_FLASH_STAGGER_MS = 90;

// TOOLS AND SELECTION
// A press that moves less than this many screen pixels before it ends is a click, and a
// longer one pans the map
export const CLICK_MAX_MOVE_PX = 5;
// A click this close to the first vertex (in screen pixels) closes the polygon
export const POLYGON_CLOSE_PX = 12;
// At most this many selections get a label on the map, the largest ones
export const SELECTION_LABEL_MAX = 12;
// A label is left out when a larger selection's label lies closer than this, its
// leader line and text included
export const MAP_LABEL_WIDTH_PX = 230;
export const MAP_LABEL_HEIGHT_PX = 28;
// The search's categories, shown in the search field until category search exists
export const SEARCH_CATEGORIES = [
  "Water",
  "Forest",
  "Grassland",
  "Cropland",
  "Wetland",
  "Built-up",
  "Solar park",
  "Rock and glacier",
];

// ANIMATION
// A new highlight fades in over the old one within this time
export const HIGHLIGHT_FADE_S = 0.45;
// A switch from the map to a cloud. The pixels burst from where they are by about
// TRANSITION_BURST_PX screen pixels and drift in swirls of about TRANSITION_SWIRL_PX
// while the cloud is on its way, for at least TRANSITION_MIN_FLOAT_S. Then they settle
// at their new places while the camera glides to the cloud, both within
// TRANSITION_SETTLE_S. The map fades within MAP_FADE_S.
export const TRANSITION_BURST_PX = 46;
export const TRANSITION_SWIRL_PX = 34;
export const TRANSITION_MIN_FLOAT_S = 0.35;
export const TRANSITION_SETTLE_S = 1.2;
export const MAP_FADE_S = 0.45;
// A switch from a cloud back to the map, where the camera and the points share one
// motion of this length, so the points land on their pixels as the camera arrives
export const TRANSITION_RETURN_S = 1.5;
// The first-visit hint and the hint after the first search point at their buttons, and
// the hint after the first search stays this long unless its buttons are used first
export const SEARCH_HINT_S = 9;

// CAMERA AND CLOUD
// Camera tilt when the cloud is shown, which looks at it from the side and above (in
// degrees, where 90 looks straight down like the map)
export const CLOUD_ROTATION_X = 30;
// The API scales a cloud so that nearly all its points lie within ±1 on each axis. The
// page draws ±1 as this share of the code raster's half-width, so the cloud is about as
// wide as the map.
export const CLOUD_HALF_WIDTH_SHARE = 0.8;
// Smallest side of a point's square in the cloud in screen pixels. A square is its pixel's
// ground size, which at the first camera is far smaller.
export const CLOUD_MIN_POINT_PX = 2;
// The pixels of one code pair share one place in the cloud, so they are spread by a random
// offset with this standard deviation per square root of their number, in cloud units (a
// cloud position of 1). The patch's area then grows with the pixels like on the map, about
// one point wide per pixel at the first camera, where a cloud unit is ~260 screen pixels.
export const CLOUD_STACK_SPREAD = 0.002;
// Largest standard deviation of the offset, which keeps the largest stacks near their place
export const CLOUD_STACK_SPREAD_MAX = 0.05;
// Seed of the offsets, so the same selection always gives the same cloud
export const CLOUD_STACK_SEED = 0;
// Lowest brightness of a point's true colour in the cloud (0 to 1). A colour's brightest
// channel is lifted from 0 to 1 onto this value to 1 and the others by the same factor,
// so dark water and forest stand out from the background in their own colour while darker
// points stay darker.
export const CLOUD_MIN_BRIGHTNESS = 0.15;
// Saturation of the cloud's true colours, as a multiple of the imagery's
export const CLOUD_SATURATION = 1.2;
// The cloud draws the pixels of the finest pyramid level at which its selection has at
// most CLOUD_MAX_POINTS pixels in at most CLOUD_MAX_TILES code tiles
export const CLOUD_MAX_POINTS = 300_000;
export const CLOUD_MAX_TILES = 24;
// Select similar may lie in every tile of a level, so its cloud may read more tiles, as
// many as cover Upper Bavaria at 40 m (level 2)
export const CLOUD_SIMILAR_MAX_TILES = 66;
// The colours of a cloud's points come from EOX pixels at most a code pixel wide, or for
// Select similar at most this many times as wide, which needs a quarter of the imagery
// tiles for points spread over the whole area
export const CLOUD_SIMILAR_IMAGERY_PIXEL_FACTOR = 2;
// Workers that decode code tiles off the page's main thread, at most one per spare core
export const MAX_WORKERS = 4;
// Colour of the cloud's axes, the colour of their labels, the labels' size in screen
// pixels and their font (the page's font for numbers)
export const CLOUD_AXIS_COLOR: [number, number, number] = [120, 130, 140];
export const CLOUD_AXIS_LABEL_COLOR: [number, number, number] = [210, 215, 220];
export const CLOUD_AXIS_LABEL_SIZE_PX = 12;
export const CLOUD_AXIS_FONT = '"JetBrains Mono", monospace';

// COLOURS (red, green, blue from 0 to 255)
// The page's four views, two of the map and two clouds (of the ground in view and of the
// selection). Each has its own accent colour, which the highlight, the selected pixels,
// the slider and the pressed buttons take on.
export type ViewName = "imagery" | "heatmap" | "viewCloud" | "selectionCloud";
export const VIEW_LABELS: Record<ViewName, string> = {
  imagery: "True Colour Imagery",
  heatmap: "Similarity Heatmap",
  viewCloud: "View Cloud",
  selectionCloud: "Selection Cloud",
};
export const VIEW_ACCENTS: Record<ViewName, [number, number, number]> = {
  imagery: [255, 95, 162],
  heatmap: [70, 217, 255],
  viewCloud: [255, 194, 74],
  selectionCloud: [172, 140, 255],
};
// Opacity (0 to 1) of the accent over the imagery for highlighted pixels and for the
// selected pixels (the clicked code pair or the pixels inside the drawn polygons)
export const HIGHLIGHT_OPACITY = 0.5;
export const SELECTED_OPACITY = 0.8;
// A glow in the accent reaches this many screen pixels around the selected pixels, with
// this opacity (0 to 1) right next to them
export const SELECTED_GLOW_PX = 6;
export const SELECTED_GLOW_OPACITY = 0.6;
// The cloud's highlighted points mix their true colour with this much of the accent (0 to
// 1). The cloud has no imagery under its points, so its highlight is a tint.
export const CLOUD_HIGHLIGHT_MIX = 0.7;
// The heatmap colours the highlighted pixels on this ramp, from the threshold (first
// colour) to the similarity of the most similar SLIDER_MIN_SHARE of the area (last
// colour). The colours are stops of the magma colour map, evenly spaced.
export const HEATMAP_RAMP: [number, number, number][] = [
  [59, 15, 112],
  [140, 41, 129],
  [222, 73, 104],
  [254, 159, 109],
  [252, 253, 191],
];
// Opacity (0 to 1) of the heatmap's colours over the imagery
export const HEATMAP_OPACITY = 0.95;
// The heatmap shows the imagery without colour and darkened by this factor (0 to 1), so
// the ramp's colours stand out
export const HEATMAP_IMAGERY_BRIGHTNESS = 0.55;
// Colour of the drawn polygons and of the polygon while its vertices are placed. The
// polygons only mark what was selected, so they are thin outlines without a fill.
export const SELECTOR_COLOR: [number, number, number] = [255, 255, 255];
export const SELECTOR_WIDTH_PX = 1.5;
// The pixel under the pointer lights in white with this opacity (0 to 1), and the point
// under the pointer in the cloud gets a ring of this radius in screen pixels
export const HOVER_OPACITY = 0.22;
export const HOVER_RING_PX = 7;
// Colour of the cloud's points whose imagery tile couldn't be loaded
export const NO_IMAGERY_COLOR: [number, number, number] = [62, 68, 74];
// Colour of the page around the area (the same as the background in style.css), which
// also covers the imagery outside the area
export const BACKGROUND_COLOR: [number, number, number] = [5, 7, 10];

// CURSORS
// The pointer's look for each tool, small SVGs with their hotspot in the middle: a ring for
// selecting pixels and cross hairs for placing vertices
const toCursor = (svg: string, fallback: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, ${fallback}`;
export const PIXEL_CURSOR = toCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="7" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3"/><circle cx="12" cy="12" r="7" fill="#fff" fill-opacity=".12" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="12" r="1.4" fill="#fff"/></svg>',
  "crosshair",
);
export const POLYGON_CURSOR = toCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#000" stroke-opacity=".5" stroke-width="3"/><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#fff" stroke-width="1.5"/><rect x="10.5" y="10.5" width="3" height="3" fill="#fff"/></svg>',
  "crosshair",
);

// PAGE ELEMENTS
// Screens narrower than this, and screens without a mouse or trackpad, get a note at load
// that the page is made for desktop browsers
export const SMALL_SCREEN_WIDTH_PX = 900;
// An error message stays this long above the dock, then fades
export const TOAST_DURATION_MS = 5000;

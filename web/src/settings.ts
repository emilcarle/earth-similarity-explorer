// Fixed values of the web page, in one place like settings.py in the Python package
import sharedSettings from "../../src/earth_similarity_explorer/shared_settings.json";

// ADDRESSES
// The dev server forwards this path to the search API (see vite.config.ts)
export const API_URL = "/api";
// The dev server serves each area's release folder below this path (see vite.config.ts)
export const RELEASE_URL = "/release";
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
// The slider's log scale, from the whole area down to SLIDER_MIN_SHARE in
// SLIDER_STEPS_PER_DECADE steps per factor of ten, with one threshold per position
export const SLIDER_MIN_SHARE = sharedSettings.SLIDER_MIN_SHARE;
export const SLIDER_STEPS_PER_DECADE = sharedSettings.SLIDER_STEPS_PER_DECADE;
// Response headers that name the pyramid level a selection was read at, the slider
// positions of a search's natural breaks, and the explained variance of a cloud's axes
export const SELECTION_LEVEL_HEADER = sharedSettings.SELECTION_LEVEL_HEADER;
export const SLIDER_BREAKS_HEADER = sharedSettings.SLIDER_BREAKS_HEADER;
export const CLOUD_EXPLAINED_VARIANCE_HEADER =
  sharedSettings.CLOUD_EXPLAINED_VARIANCE_HEADER;

// CODE TILES
// The page loads the coarsest pyramid level whose pixels appear at most this many screen
// pixels wide. Finer than the screen, so small features keep a pixel when zoomed out.
export const MAX_TILE_PIXEL_WIDTH_PX = 0.5;
// A screen pixel then covers at most this many tile pixels in each direction (tile pixels
// between a quarter and a half screen pixel wide), and is lit if any of them is
export const MAX_TILE_PIXELS_PER_AXIS = 4;
// Loaded code tiles kept on the GPU (about 1 MB each). The least recently needed go first.
export const MAX_CACHED_TILES = 48;
// The page loads the tiles in view this long after the camera last moved, so a pan
// doesn't load every tile it passes
export const TILE_LOAD_DELAY_MS = 100;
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

// SLIDER AND DRAWING
// Positions with a share (401), one per step and the first for the whole area. One more
// position at the right end highlights nothing.
export const SLIDER_SHARE_POSITIONS =
  Math.round(-Math.log10(SLIDER_MIN_SHARE) * SLIDER_STEPS_PER_DECADE) + 1;
// The slider starts at the position for this share of the area, for every search
export const DEFAULT_SLIDER_SHARE = 0.01;
// The lasso keeps a pointer position only once it lies this many screen pixels from the
// last one kept, so a drawn polygon has a few hundred vertices
export const LASSO_MIN_STEP_PX = 4;

// CAMERA AND CLOUD
// Camera tilt (rotationX in degrees) on the map, which looks straight down
export const MAP_ROTATION_X = 90;
// Camera tilt when the cloud is shown, which looks at it from the side and above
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
export const CLOUD_SATURATION = 1.3;
// Colour of the cloud's axes, the colour of their labels, the labels' size in screen
// pixels and their font (the page's font for numbers)
export const CLOUD_AXIS_COLOR: [number, number, number] = [120, 130, 140];
export const CLOUD_AXIS_LABEL_COLOR: [number, number, number] = [210, 215, 220];
export const CLOUD_AXIS_LABEL_SIZE_PX = 12;
export const CLOUD_AXIS_FONT = '"JetBrains Mono", monospace';

// COLOURS (red, green, blue from 0 to 255)
// The page's three views. Each has its own accent colour, which the highlight, the
// selected pixels, the slider and the pressed buttons take on.
export type ViewName = "imagery" | "heatmap" | "cloud";
export const VIEW_ACCENTS: Record<ViewName, [number, number, number]> = {
  imagery: [255, 95, 162],
  heatmap: [70, 217, 255],
  cloud: [255, 194, 74],
};
// Opacity (0 to 1) of the accent over the imagery for highlighted pixels and for the
// selected pixels (the clicked code pair or the pixels inside the drawn polygons)
export const HIGHLIGHT_OPACITY = 0.5;
export const SELECTED_OPACITY = 0.8;
// The selected pixels seem to float above the map. A glow in the accent reaches this many
// screen pixels around them, and a shadow this many screen pixels below them.
export const SELECTED_GLOW_PX = 6;
export const SELECTED_SHADOW_PX = 10;
// Strongest opacity (0 to 1) of the glow and of the shadow, right next to the selected
// pixels
export const SELECTED_GLOW_OPACITY = 0.6;
export const SELECTED_SHADOW_OPACITY = 0.7;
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
// Colour of the drawn polygons and of the lasso while it is drawn. The polygons only mark
// what was selected, so they are thin outlines without a fill.
export const SELECTOR_COLOR: [number, number, number] = [255, 255, 255];
export const SELECTOR_WIDTH_PX = 1.5;
// Colour of the cloud's points whose imagery tile couldn't be loaded
export const NO_IMAGERY_COLOR: [number, number, number] = [62, 68, 74];
// Colour of the page around the area (the same as the background in style.css), which
// also covers the imagery outside the area
export const BACKGROUND_COLOR: [number, number, number] = [5, 7, 10];

// PAGE ELEMENTS
// An error message stays this long above the dock, then fades
export const TOAST_DURATION_MS = 5000;

// Fixed values of the web page, in one place like settings.py in the Python package.
// Values the API also uses are repeated from settings.py, and tests/test_shared_settings.py
// checks that both files hold the same ones. Write those as plain numbers or strings, so
// the test can read them.

// The dev server forwards this path to the search API (see vite.config.ts)
export const API_URL = "/api";
// The dev server serves each area's release folder below this path (see vite.config.ts)
export const RELEASE_URL = "/release";
// The area the page shows
export const AREA_ID = "upper-bavaria";
// A code tile packs each pixel's two codes into 24 bits (R, G, B), and the largest value
// (2^24 − 1) marks pixels outside the area
export const NO_CODE_ID = 16_777_215;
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

// True-colour imagery: EOX Sentinel-2 cloudless 2024, in Web Mercator tiles of 256 × 256
// pixels. Zoom z splits the world into 2^z × 2^z tiles.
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

// The API sends each score as a 16-bit level, with minus the stage's score bound as 0 and
// plus the bound as this value
export const SCORE_LEVEL_MAX = 65535;
// The score and position textures hold one texel per code in rows of this many codes
export const CODE_TEXTURE_WIDTH = 4096;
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
// Colour of the cloud's axes, the colour of their labels, the labels' size in screen
// pixels and their font (the page's own)
export const CLOUD_AXIS_COLOR: [number, number, number] = [120, 130, 140];
export const CLOUD_AXIS_LABEL_COLOR: [number, number, number] = [210, 215, 220];
export const CLOUD_AXIS_LABEL_SIZE_PX = 12;
export const CLOUD_AXIS_FONT = "system-ui, sans-serif";
// The slider's positions stand for shares of the area on a log scale, from the whole area
// down to SLIDER_MIN_SHARE in SLIDER_STEPS_PER_DECADE steps per factor of ten (401
// positions). The API sends one threshold per position and the page picks them by
// position, so settings.py holds the same two values. ALWAYS CHANGE BOTH FILES TOGETHER,
// or the slider shows thresholds for the wrong shares.
export const SLIDER_MIN_SHARE = 1e-4;
export const SLIDER_STEPS_PER_DECADE = 100;
// Positions with a share (401), one per step and the first for the whole area. One more
// position at the right end highlights nothing.
export const SLIDER_SHARE_POSITIONS =
  Math.round(-Math.log10(SLIDER_MIN_SHARE) * SLIDER_STEPS_PER_DECADE) + 1;
// The slider starts at the position for this share of the area, for every search
export const DEFAULT_SLIDER_SHARE = 0.01;

// A selection holds at most this many polygons and vertices in all its rings, the caps
// the API checks
export const MAX_SELECTION_POLYGONS = 50;
export const MAX_SELECTION_VERTICES = 10_000;
// The lasso keeps a pointer position only once it lies this many screen pixels from the
// last one kept, so a drawn polygon has a few hundred vertices
export const LASSO_MIN_STEP_PX = 4;
// The API names the pyramid level it read a selection at in this response header
export const SELECTION_LEVEL_HEADER = "X-Selection-Level";
// The API names the slider positions of a search's natural breaks in this response header,
// separated by commas and empty when the search has none
export const SLIDER_BREAKS_HEADER = "Slider-Breaks";
// The API names the share of a selection's variance along each of its cloud's three axes
// in this response header, separated by commas
export const CLOUD_EXPLAINED_VARIANCE_HEADER = "Explained-Variance";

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

// Colour of the cloud's points whose imagery tile couldn't be loaded (red, green, blue
// from 0 to 255)
export const NO_IMAGERY_COLOR: [number, number, number] = [62, 68, 74];
// Colours of highlighted pixels and of the pixels with the clicked code pair. Other pixels
// of the area show the imagery.
export const HIGHLIGHT_COLOR: [number, number, number] = [224, 103, 157];
export const QUERY_COLOR: [number, number, number] = [255, 255, 255];
// Colour of the drawn polygons and of the lasso while it is drawn, and the opacity of the
// polygons' fill (0 to 255)
export const LASSO_COLOR: [number, number, number] = [255, 196, 64];
export const LASSO_FILL_OPACITY = 40;
// Colour of the page around the area (the same as the background in style.css), which
// also covers the imagery outside the area
export const BACKGROUND_COLOR: [number, number, number] = [5, 7, 10];

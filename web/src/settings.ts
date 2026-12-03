// Fixed values of the web page, in one place like settings.py in the Python package

// The dev server forwards this path to the search API (see vite.config.ts)
export const API_URL = "/api";
// The dev server serves each area's release folder below this path (see vite.config.ts)
export const RELEASE_URL = "/release";
// The area the page shows
export const AREA_ID = "upper-bavaria";
// A code tile packs each pixel's two codes into 24 bits (R, G, B), and the largest value
// marks pixels outside the area
export const NO_CODE_ID = 2 ** 24 - 1;
// The page loads the coarsest pyramid level whose pixels appear at most this many screen
// pixels wide. Finer than the screen, so small features keep a pixel when zoomed out.
export const MAX_TILE_PIXEL_WIDTH_PX = 0.5;
// A screen pixel then covers at most this many tile pixels in each direction (tile pixels
// between a quarter and a half screen pixel wide), and is lit if any of them is
export const MAX_TILE_PIXELS_PER_AXIS = 4;
// Loaded code tiles kept on the GPU (about 1 MB each). The least recently needed go first.
export const MAX_CACHED_TILES = 48;
// The page looks for the tiles in view this long after the camera last moved, so a pan
// doesn't load every tile it passes
export const TILE_UPDATE_DELAY_MS = 100;

// The API sends each score as a 16-bit level, with minus the stage's score bound as 0 and
// plus the bound as this value
export const SCORE_LEVEL_MAX = 65535;
// The cloud still colours by one score byte per segment, with −1 as 0 and 1 as this value
export const SCORE_BYTE_MAX = 255;
// The score and position textures hold one texel per code in rows of this many codes
export const CODE_TEXTURE_WIDTH = 4096;
// The API sends each cloud position as one byte per axis, with the centre of the cloud
// at 128 and the edge of its range at 128 ± 127
export const POSITION_BYTE_CENTRE = 128;
export const POSITION_BYTE_HALF_RANGE = 127;
// Spread (standard deviation) of each point's random offset in the cloud, as a share of
// the cloud's half-width, so a segment shows as a little cloud of its pixels
export const CLOUD_JITTER = 0.02;
// Camera tilt (rotationX in degrees) on the map, which looks straight down
export const MAP_ROTATION_X = 90;
// The slider moves the similarity threshold in steps of this size from −1 to one step
// above 1, which highlights nothing. It starts at the default.
export const THRESHOLD_STEP = 0.001;
export const DEFAULT_THRESHOLD = 0.8;

// Colours (red, green, blue from 0 to 255) of pixels that are not highlighted,
// highlighted pixels and the pixels with the clicked code pair
export const AREA_COLOR: [number, number, number] = [62, 68, 74];
export const HIGHLIGHT_COLOR: [number, number, number] = [224, 103, 157];
export const QUERY_COLOR: [number, number, number] = [255, 255, 255];

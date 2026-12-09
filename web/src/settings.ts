// Fixed values of the web page, in one place like settings.py in the Python package.
// Colours live in theme/colors.ts and visible text in theme/text.ts.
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
// Most polygons, vertices (in all rings), clicked cells and classes of a selection, which
// the API checks. A selection holds one similar part, the API's cap, since a new one
// replaces the old.
export const SELECTION_MAX_POLYGONS = sharedSettings.SELECTION_MAX_POLYGONS;
export const SELECTION_MAX_VERTICES = sharedSettings.SELECTION_MAX_VERTICES;
export const SELECTION_MAX_CELLS = sharedSettings.SELECTION_MAX_CELLS;
export const SELECTION_MAX_CLASSES = sharedSettings.SELECTION_MAX_CLASSES;
// The slider splits the area's range of similarity into this many equal steps, so it has
// one more position than steps
export const SLIDER_STEPS = sharedSettings.SLIDER_STEPS;
// Response headers that name the pyramid level a selection was read at, the class marks
// and the query of a search, a cloud's explained variance, centre, similarity unit and
// classes, and a class's threshold
export const SELECTION_LEVEL_HEADER = sharedSettings.SELECTION_LEVEL_HEADER;
export const SLIDER_MARKS_HEADER = sharedSettings.SLIDER_MARKS_HEADER;
export const QUERY_HEADER = sharedSettings.QUERY_HEADER;
export const CLOUD_EXPLAINED_VARIANCE_HEADER =
  sharedSettings.CLOUD_EXPLAINED_VARIANCE_HEADER;
export const CLOUD_CENTRE_HEADER = sharedSettings.CLOUD_CENTRE_HEADER;
export const CLOUD_SIMILARITY_UNIT_HEADER =
  sharedSettings.CLOUD_SIMILARITY_UNIT_HEADER;
export const CLOUD_CLASSES_HEADER = sharedSettings.CLOUD_CLASSES_HEADER;
export const CLASS_THRESHOLD_HEADER = sharedSettings.CLASS_THRESHOLD_HEADER;
// A request with a body carries the body's SHA-256 in this header, which CloudFront needs
// to sign the request for the API
export const BODY_HASH_HEADER = sharedSettings.BODY_HASH_HEADER;
// Release of each area that the page shows and the API serves, by area ID
export const PINNED_RELEASES: Record<string, string> =
  sharedSettings.PINNED_RELEASES;

// VIEWS AND OVERLAYS
// The map and the point cloud of the pixels in view
export const VIEWS = ["map", "cloud"] as const;
export type View = (typeof VIEWS)[number];
// What colours the pixels in both views and what their tooltips show, in the order of
// the overlay toggle. The shaders number them in this order.
export const OVERLAYS = [
  "trueColour",
  "selection",
  "similarity",
  "codes",
  "classes",
  "association",
] as const;
export type Overlay = (typeof OVERLAYS)[number];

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
// The map fades into the background towards the area's edge. The coarsest level's area
// mask is blurred by this many of its pixels into the texture that sets the fade.
export const EDGE_BLUR_PX = 1.5;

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
// A new search starts the slider at the position that lights the share of the area nearest
// to this one
export const DEFAULT_LIT_SHARE = 0.01;
// A click on a class mark or on a tooltip glides the slider there in this time
export const SLIDER_GLIDE_MS = 300;
// Class marks this many positions apart or closer share one mark, which sits at the
// position of the class with the best F1
export const SLIDER_MARK_MERGE_POSITIONS = 15;
// A drag within SLIDER_SCRUB_TRACK_PX above or below the track moves the thumb with the
// pointer. Further away it slows down, to SLIDER_SCRUB_MIN_SPEED of the pointer's speed
// at SLIDER_SCRUB_RANGE_PX beyond that band.
export const SLIDER_SCRUB_TRACK_PX = 16;
export const SLIDER_SCRUB_RANGE_PX = 120;
export const SLIDER_SCRUB_MIN_SPEED = 0.1;
// The loupe above the thumb shows this many positions on either side of it (±5 points)
export const SLIDER_LOUPE_POSITIONS = 50;
// Arrow keys move the slider by one position (0.1 points), and with Shift by this many
export const SLIDER_SHIFT_POSITIONS = 10;
// Labels under the track every this many points
export const SLIDER_TICK_POINTS = 25;

// TOOLS AND SELECTION
// A press that moves less than this many screen pixels before it ends is a click, and a
// longer one pans the map
export const CLICK_MAX_MOVE_PX = 5;
// A click this close to the first vertex (in screen pixels) closes the polygon
export const POLYGON_CLOSE_PX = 12;
// A zoom to a selection item fits it into this share of the window
export const ZOOM_FIT_SHARE = 0.5;
// The zoom to a selection item takes this long
export const ZOOM_GLIDE_S = 0.9;
// The class search lists at most this many matches
export const CLASS_SEARCH_MAX_RESULTS = 8;
// The page asks the API for at most this many class scores at once, since the API runs
// at most five copies of itself
export const CLASS_SCORE_MAX_PARALLEL_REQUESTS = 3;
// The probability of each class is read from a table of this many evenly spaced scores
// per class, so a pixel needs no search along the class's curve
export const CLASS_CURVE_TABLE_SIZE = 1024;

// TOOLTIPS
// A pixel's tooltip appears once the pointer has rested on it this long
export const TOOLTIP_DELAY_MS = 500;
// Tooltips answered by the API, kept so a pixel visited again shows its tooltip at once
export const MAX_CACHED_PIXEL_INFOS = 500;
// The class list of the True Colour tooltip shows about this many classes before it
// scrolls
export const TOOLTIP_VISIBLE_CLASSES = 5;

// ANIMATION
// A new highlight fades in over the old one within this time, and so does a new overlay
export const HIGHLIGHT_FADE_S = 0.45;
export const OVERLAY_FADE_S = 0.35;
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
// A new search in the cloud moves the points to their new places within this time
export const CLOUD_REFRESH_S = 0.9;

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
// A selected point's halo reaches this many screen pixels beyond its square
export const CLOUD_HALO_PX = 7;
// The pixels of one code pair share one place in the cloud, so they are spread by a random
// offset with this standard deviation per square root of their number, in cloud units (a
// cloud position of 1). The patch's area then grows with the pixels like on the map, about
// one point wide per pixel at the first camera, where a cloud unit is ~260 screen pixels.
export const CLOUD_STACK_SPREAD = 0.002;
// Largest standard deviation of the offset, which keeps the largest stacks near their place
export const CLOUD_STACK_SPREAD_MAX = 0.05;
// Seed of the offsets, so the same view always gives the same cloud
export const CLOUD_STACK_SEED = 0;
// Lowest brightness of a point's true colour in the cloud (0 to 1). A colour's brightest
// channel is lifted from 0 to 1 onto this value to 1 and the others by the same factor,
// so dark water and forest stand out from the background in their own colour while darker
// points stay darker.
export const CLOUD_MIN_BRIGHTNESS = 0.15;
// Saturation of the cloud's true colours, as a multiple of the imagery's
export const CLOUD_SATURATION = 1.2;
// The cloud draws the pixels of the finest pyramid level at which its view has at most
// CLOUD_MAX_POINTS pixels in at most CLOUD_MAX_TILES code tiles
export const CLOUD_MAX_POINTS = 500_000;
export const CLOUD_MAX_TILES = 24;
// Workers that decode code tiles off the page's main thread, at most one per spare core
export const MAX_WORKERS = 4;
// Size of the cloud's labels in screen pixels, and of its axis labels
export const CLOUD_LABEL_SIZE_PX = 12;
export const CLOUD_AXIS_LABEL_SIZE_PX = 11;
// A class label joins another when their boxes on the screen would come closer than
// CLOUD_LABEL_MERGE_PX. A box is about CLOUD_LABEL_CHAR_PX wide per character of its
// longest line and CLOUD_LABEL_LINE_PX high per line.
export const CLOUD_LABEL_MERGE_PX = 4;
export const CLOUD_LABEL_CHAR_PX = 6.6;
export const CLOUD_LABEL_LINE_PX = 15;
// Space between a class label's text and the edge of its box, across and down
export const CLOUD_LABEL_PADDING_PX: [number, number] = [7, 4];
// Hovering a class label draws lines to the points that belong to the class with at least
// this probability, to at most CLOUD_LINE_MAX_POINTS of them
export const CLOUD_LINE_MIN_PROBABILITY = 0.5;
export const CLOUD_LINE_MAX_POINTS = 2000;
// The ticks on the similarity axis lie this many slider points apart
export const CLOUD_AXIS_TICK_POINTS = 10;

// PAGE ELEMENTS
// Screens narrower than this, and screens without a mouse or trackpad, get a note at load
// that the page is made for desktop browsers
export const SMALL_SCREEN_WIDTH_PX = 900;
// An error message stays this long above the dock, then fades
export const TOAST_DURATION_MS = 5000;

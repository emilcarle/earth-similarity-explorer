"""Project settings with fixed values and values read from the environment or .env."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# FIXED VALUES are identical on every machine and change only by a code change.
# As plain constants instead of Settings fields they are readable without .env
# (e.g. in CI) and no environment variable can override them.
# Values the web page also uses are repeated in web/src/settings.ts, and
# tests/test_shared_settings.py checks that both files hold the same ones.

# Project files and folders, relative to the project root, where DVC runs every stage
PARAMS_PATH: Path = Path("params.yaml")
AREAS_DIR: Path = Path("inputs/areas")
DATA_DIR: Path = Path("data")
EMBEDDINGS_DIR: Path = DATA_DIR / "embeddings"
# The sampling stage writes one folder per area with its samples, the
# evaluation pixels and one sample pool per alpha, e.g.
# data/samples/schlehdorf/alpha_0.5.parquet
SAMPLES_DIR: Path = DATA_DIR / "samples"
EVALUATION_PIXELS_FILE: str = "evaluation.parquet"
POOL_FILE_PREFIX: str = "alpha_"
# The benchmark stage writes one folder per area, with the class queries and their raw
# search answers, and the class labels of the evaluation pixels
BENCHMARK_DIR: Path = DATA_DIR / "benchmark"
CLASS_QUERIES_FILE: str = "class_queries.parquet"
CLASS_LABELS_FILE: str = "class_labels.parquet"
# The training stage writes one folder per area, with the table of all runs (a DVC plots
# file), every run's codebook in a subfolder, named after the run, and every run's
# answer to every class query
TRAINING_DIR: Path = DATA_DIR / "training"
RUNS_FILE: str = "runs.csv"
# Every run's k-means error at every iteration of both stages, to see where the training
# stopped
KMEANS_ERRORS_FILE: str = "kmeans_errors.csv"
RUN_CODEBOOKS_DIR: str = "codebooks"
CLASS_SCORES_FILE: str = "class_scores.parquet"
# The assignment stage writes one folder per area, with the winning codebook's settings
# and scores (a DVC metrics file)
CODEBOOK_DIR: Path = DATA_DIR / "codebook"
METRICS_FILE: str = "metrics.json"
# Per class query, both searches' best-F1 thresholds and the overlap of their retrieved pixels
QUERY_OVERLAPS_FILE: str = "query_overlaps.parquet"
# The assignment stage also writes every pixel's two codes as one raster per area, a band of
# stage-1 IDs and a band of stage-2 IDs (uint16). Pixels outside the area hold the no-data
# value, the largest uint16, which is also the stage-1 ID kept free at 16 bits
CODES_FILE: str = "codes.tif"
# (2^16 - 1, written as a number because DVC reads only plain values as parameters)
CODES_NODATA: int = 65535
CODES_BANDS: tuple[str, str] = ("stage1_id", "stage2_id")
CODES_GEOTIFF_OPTIONS: dict[str, str | int | bool] = {
    "compress": "zstd",
    "zstd_level": 9,
    "tiled": True,
    "blockxsize": 512,
    "blockysize": 512,
}
# The assignment stage writes the winning codebook as two tables with one row per code,
# whose row number is the code's ID
STAGE1_CODES_FILE: str = "stage1_codes.parquet"
STAGE2_CODES_FILE: str = "stage2_codes.parquet"
# The release stage writes one folder per area with the files that the API and the web
# page serve, in the layout a published release keeps
RELEASE_DIR: Path = DATA_DIR / "release"
RELEASE_METADATA_FILE: str = "metadata.json"
# The codebook as one binary file, the stage-1 means and then the stage-2 codes, each code
# 64 float32 values in little-endian byte order (the order a browser's Float32Array reads)
CODEBOOK_BIN_FILE: str = "codebook.bin"
CODEBOOK_DTYPE: str = "<f4"
# The code tiles are square RGBA PNGs of this many pixels (5 km at 10 m) in a subfolder of
# the release, named <col>_<row>.png after their place in the code raster
CODE_TILE_SIZE_PX: int = 500
CODE_TILES_DIR: str = "codes"
# A code tile stores the inverse length of each pixel's approximation as one byte, from 0
# for the release's smallest inverse length to this value for its largest
INVERSE_LENGTH_BYTE_MAX: int = 255

# The AlphaEarth annual embeddings in Earth Engine, and the years they cover.
# Raise LAST_EMBEDDING_YEAR by hand when Google publishes a new year on this page
# https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_SATELLITE_EMBEDDING_V1_ANNUAL
EMBEDDING_COLLECTION_ID: str = "GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL"
FIRST_EMBEDDING_YEAR: int = 2017
LAST_EMBEDDING_YEAR: int = 2024
# Pixel size of the AlphaEarth embeddings in metres
EMBEDDING_PIXEL_SIZE_M: int = 10
# Names of the 64 embedding bands (A00 to A63), which are also the vector columns
# of the tables
EMBEDDING_BANDS: list[str] = [f"A{band:02d}" for band in range(64)]
# The raw export stores AlphaEarth's own integers q without loss. AlphaEarth decodes
# them as sign(q)·(q / 127.5)², with q between −127 and 127.
EXPORT_INT8_SCALE: float = 127.5
# Pixels outside the area get this value in the raw export, since int8 has no NaN
EXPORT_INT8_NODATA: int = -128
# Exported tiles are stored with ZSTD and a horizontal predictor, which keeps every value
# and makes the files about 2.2 times smaller than Earth Engine's LZW at a similar read time
EXPORT_GEOTIFF_OPTIONS: dict[str, str | int | bool] = {
    "compress": "zstd",
    "zstd_level": 9,
    "predictor": 2,
    "tiled": True,
    "blockxsize": 512,
    "blockysize": 512,
}
# Google Drive folder that Earth Engine exports to
DRIVE_EXPORT_FOLDER: str = "earth-similarity-explorer"
# The Drive REST API (v3) lists files at this URL and serves each file at URL/<id>
DRIVE_FILES_URL: str = "https://www.googleapis.com/drive/v3/files"
# The API sends each score as a 16-bit integer in little-endian byte order (the order a
# browser's Uint16Array reads), with minus the stage's score bound as 0 and plus the
# bound as this value
SCORE_DTYPE: str = "<u2"
SCORE_LEVEL_MAX: int = 65535
# The API sends each coordinate of a 3D cloud position as a 16-bit float in little-endian
# byte order (the order a browser's Float16Array reads). Within the cloud's radius it is
# off by at most 0.0005, a third of a screen pixel in a cloud 1,500 pixels wide.
POSITION_DTYPE: str = "<f2"
# The API scales a cloud so that this percentile of the selected pixels' coordinates lies
# within ±1, so a few outliers don't squeeze the rest of the cloud together
CLOUD_RADIUS_PERCENTILE: float = 99.9
# The PCA of a cloud is fitted to at most this many randomly drawn code pairs of the
# selection. The fixed seed draws the same ones for the same selection.
CLOUD_FIT_SAMPLE_SIZE: int = 50_000
CLOUD_FIT_SEED: int = 0
# Below this many code pairs the API refuses to build a cloud. Three axes need at least
# four different vectors, and at 20 pairs only about 1 in 100 drawn fields of 1 to 2 ha
# is refused, against 9 in 10 at 100 pairs.
CLOUD_MIN_PAIRS: int = 20
# The response to a cloud request names the share of the selection's variance along each
# of its three axes in this header, separated by commas
CLOUD_EXPLAINED_VARIANCE_HEADER: str = "Explained-Variance"
# A selection holds at most this many polygons and vertices in all its rings, so a
# request can't make the API mask with huge geometries
SELECTION_MAX_POLYGONS: int = 50
SELECTION_MAX_VERTICES: int = 10_000
# The API refuses a request body above this many bytes before reading it on. A selection at
# both caps with coordinates in full precision is about 0.4 MB of JSON
SELECTION_MAX_BODY_BYTES: int = 1_000_000
# The API reads a selection at the finest pyramid level where it holds at most this many
# pixels and reaches into at most this many tiles, so a large or scattered selection is
# read more coarsely instead of refused
SELECTION_MAX_PIXELS: int = 1_000_000
SELECTION_MAX_TILES: int = 30
# The response to a selection names the pyramid level the API read in this header, so the
# page can load the same tiles for the selection's points
SELECTION_LEVEL_HEADER: str = "X-Selection-Level"
# For the similarity slider the API counts the area's pixels at the finest pyramid level
# whose tiles hold at most this many pixels (inside and outside the area). A fixed count
# keeps the slider equally accurate for areas of every size and bounds the memory each
# area takes (Upper Bavaria is counted at level 2, 66 tiles with 11 million pixels)
SLIDER_MAX_TILE_PIXELS: int = 20_000_000
# The slider's positions stand for shares of the area on a log scale, from the whole area
# down to SLIDER_MIN_SHARE in SLIDER_STEPS_PER_DECADE steps per factor of ten (401
# positions). The API sends one threshold per position and the page picks them by
# position, so web/src/settings.ts holds the same two values. ALWAYS CHANGE BOTH FILES
# TOGETHER, or the slider shows thresholds for the wrong shares.
SLIDER_MIN_SHARE: float = 1e-4
SLIDER_STEPS_PER_DECADE: int = 100
# The API finds each position's threshold in a histogram of the area's similarities with
# this many bins, about 0.00002 wide for a query whose similarities span −0.2 to 1
SLIDER_HISTOGRAM_BINS: int = 65_536
# The slider marks the natural breaks of each search, where the area's pixels counted by
# similarity to the query fall into a valley (between two large groups of land cover)
# or stop falling at a bend (where a small distinct group stands out of the many less
# similar pixels). The API finds both in the histogram's bins merged into this many wider
# bins (it must divide SLIDER_HISTOGRAM_BINS), about 0.005 of similarity wide
SLIDER_BREAK_BINS: int = 256
# The pixels per merged bin are compared in factors of ten. For valleys they are smoothed
# with a Gaussian of this many bins, so a valley lasting one or two bins doesn't count
SLIDER_VALLEY_SMOOTHING_BINS: float = 2.0
# A valley is a break when it lies at least this many factors of ten below the lower of
# the two peaks beside it (its prominence). At 0.15 about half of the random clicks on
# Upper Bavaria showed a valley up to SLIDER_BREAK_MAX_SHARE, at 0.5 only clicks on water
SLIDER_VALLEY_MIN_DEPTH: float = 0.15
# A bend is measured as the curvature of the pixel counts smoothed with a Gaussian of this
# many bins (about 0.02 of similarity), wider than for valleys since the few most similar
# pixels make the counts wobble at the scale of a few bins
SLIDER_BEND_SMOOTHING_BINS: float = 5.0
# A bend is a break when its curvature reaches this many factors of ten per bin squared.
# On Upper Bavaria a selection on solar panels bent by 0.008 at 0.06 % of the area, and
# the strongest bend of 9 in 10 random clicks stayed below 0.002
SLIDER_BEND_MIN_CURVATURE: float = 0.002
# Breaks with more than this share of the area above them are left out, since they only
# separate the pixels least like the query from the rest of the area
SLIDER_BREAK_MAX_SHARE: float = 0.5
# Breaks lie at least this many slider positions apart, so their marks on the slider stay
# apart, and a valley wins over a bend and a deeper or sharper break over a weaker one
SLIDER_BREAK_MIN_GAP: int = 10
# The response to a search names the slider positions of its breaks in this header,
# separated by commas and empty when the search has none
SLIDER_BREAKS_HEADER: str = "Slider-Breaks"
# After the scores the API sends the threshold of every slider position and then the
# share each one highlights, as float32 in little-endian byte order (the order a
# browser's Float32Array reads)
SLIDER_DTYPE: str = "<f4"
# The sampling stage draws the evaluation pixels, the pilot, the scan codes and the
# random numbers of the sample pools with this seed, so a rerun draws the same pixels
SAMPLING_SEED: int = 0
# The rarity of a pixel is at least this value in the sample weight rarity^alpha. A pixel
# identical to its scan code (rarity 0) would otherwise have weight 0 and never be drawn
MIN_RARITY: float = 1e-4
# The benchmark stage draws the queries with this seed, so a rerun draws the same
# benchmark
BENCHMARK_SEED: int = 0
# The training stage trains k-means and draws the bootstrap resamples with this seed, so
# a rerun gives the same codebooks and scores
TRAINING_SEED: int = 0
# The assignment stage finds every pixel's stage-1 code through an HNSW graph over the
# codes, in which each code links to this many similar codes
HNSW_LINKS: int = 32
# Codes the graph keeps as candidates while it is built and while it searches. More
# candidates find the most similar code more often and take longer
HNSW_BUILD_CANDIDATES: int = 40
HNSW_SEARCH_CANDIDATES: int = 64
# A pixel tries this many of its most similar stage-1 codes, each with its best stage-2
# code, and keeps the pair whose approximation is most similar to it
STAGE1_CANDIDATES: int = 8
# Segment IDs are packed into 24 bits (R, G, B), and the largest value marks "no segment".
# A codebook splits these bits between its stage-1 code and its stage-2 code
CODE_ID_BITS: int = 24
NO_SEGMENT_ID: int = 2**CODE_ID_BITS - 1

# FRONTEND
# Longest area name the web page shows
AREA_NAME_MAX_LENGTH: int = 100


# ENVIRONMENT VALUES (secrets and machine-specific values)
class Settings(BaseSettings):
    """The keys listed in .env.example. Field names match them case-insensitively."""

    # Ignoring extra keys during development
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", frozen=True)

    ee_project: str
    # Training runs of the sweep that run side by side, each in its own process (3 suit
    # the MacBook's 16 GB, since a 16 + 8 bit run holds about 1.5 GB)
    training_workers: int = 3

"""Produce the release-ready files of an area for the API and the web page.

The release stage turns the winning codebook and the code raster of the assignment stage
into the files that the search API and the web page serve. It writes the release's
metadata, the codebook and the code tiles.

Run from the project root with uv run python -m earth_similarity_explorer.pipeline.stages.release <area id>
"""

import argparse
import json
from io import BytesIO
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from PIL import Image
from rasterio.windows import Window

from earth_similarity_explorer.pipeline.config import load_area_from_command_line
from earth_similarity_explorer.release_format import ReleaseMetadata
from earth_similarity_explorer.settings import (
    CODE_TILE_SIZE_PX,
    CODE_TILES_DIR,
    CODEBOOK_BIN_FILE,
    CODEBOOK_DIR,
    CODEBOOK_DTYPE,
    CODES_FILE,
    CODES_NODATA,
    EMBEDDING_BANDS,
    INVERSE_LENGTH_BYTE_MAX,
    METRICS_FILE,
    NO_SEGMENT_ID,
    RELEASE_DIR,
    RELEASE_METADATA_FILE,
    STAGE1_CODES_FILE,
    STAGE2_CODES_FILE,
)


# METADATA
def build_metadata(
    codes_path: Path,
    stage1_codes: int,
    stage2_codes: int,
    stage2_bits: int,
    tiles: list[tuple[int, int]],
    inverse_length_min: float,
    inverse_length_max: float,
    stage1_score_bound: float,
    stage2_score_bound: float,
) -> ReleaseMetadata:
    """Return the release's metadata."""
    with rasterio.open(fp=codes_path) as source:
        return ReleaseMetadata(
            epsg=source.crs.to_epsg(),
            west=source.transform.c,
            north=source.transform.f,
            pixel_size_m=source.transform.a,
            width=source.width,
            height=source.height,
            stage1_codes=stage1_codes,
            stage2_codes=stage2_codes,
            stage2_bits=stage2_bits,
            tile_size_px=CODE_TILE_SIZE_PX,
            tiles=tiles,
            inverse_length_min=inverse_length_min,
            inverse_length_max=inverse_length_max,
            stage1_score_bound=stage1_score_bound,
            stage2_score_bound=stage2_score_bound,
        )


# CODEBOOK
def write_codebook(
    stage1_means: np.ndarray, stage2_codes: np.ndarray, path: Path
) -> None:
    """Write a codebook as one binary file, the stage-1 means and then the stage-2 codes, each in ID order."""
    # Stack the stage-2 codes below the stage-1 means ((K1 + K2) × 64) and write their bytes
    codebook: np.ndarray = np.concatenate([stage1_means, stage2_codes])
    path.write_bytes(data=codebook.astype(dtype=CODEBOOK_DTYPE).tobytes())


# SCORES
def get_score_bound(codes: np.ndarray) -> float:
    """Return the largest score that a search can give these codes, either positive or negative."""
    # A query scaled to length 1 scores a code at most the code's own length (when both
    # point the same way), so the longest code bounds every score
    return float(np.linalg.norm(x=codes, axis=1).max())


# CODE TILES
def get_inverse_lengths(
    stage1_means: np.ndarray, stage2_codes: np.ndarray
) -> np.ndarray:
    """Return the inverse length of every code pair's approximation (stage-1 mean plus stage-2 code), one row per stage-1 code."""
    # Calculate the squared length of every pair (K1 × K2) as |m|² + 2 m·o + |o|² in float64,
    # without building the sums of all pairs (K1 × K2 × 64)
    means: np.ndarray = stage1_means.astype(dtype=np.float64)
    offsets: np.ndarray = stage2_codes.astype(dtype=np.float64)
    squared_lengths: np.ndarray = (
        np.sum(a=means**2, axis=1)[:, np.newaxis]
        + 2 * means @ offsets.T
        + np.sum(a=offsets**2, axis=1)[np.newaxis, :]
    )
    return 1 / np.sqrt(squared_lengths)


def pack_code_ids(codes: np.ndarray, stage2_bits: int) -> np.ndarray:
    """Return each pixel's packed ID, its stage-1 code in the upper bits and its stage-2 code in the lowest stage2_bits bits.

    Pixels outside the area get NO_SEGMENT_ID.
    """
    # Shift the stage-1 code above the stage-2 bits and add the stage-2 code
    packed: np.ndarray = (codes[0].astype(dtype=np.uint32) << stage2_bits) + codes[1]
    return np.where(codes[0] == CODES_NODATA, NO_SEGMENT_ID, packed).astype(
        dtype=np.uint32
    )


def get_inverse_length_bytes(
    codes: np.ndarray,
    inverse_lengths: np.ndarray,
    inverse_length_min: float,
    inverse_length_max: float,
) -> np.ndarray:
    """Return the inverse length of each pixel's approximation as one byte on the release's range, 0 for pixels outside the area."""
    inside: np.ndarray = codes[0] != CODES_NODATA
    # Look up the inverse length of each inside pixel's code pair
    pixel_inverse_lengths: np.ndarray = inverse_lengths[
        codes[0][inside], codes[1][inside]
    ]
    # Map the release's range linearly onto the bytes 0 to 255, rounded to the nearest byte
    inverse_length_bytes: np.ndarray = np.zeros(shape=codes.shape[1:], dtype=np.uint8)
    inverse_length_bytes[inside] = np.round(
        (pixel_inverse_lengths - inverse_length_min)
        / (inverse_length_max - inverse_length_min)
        * INVERSE_LENGTH_BYTE_MAX
    )
    return inverse_length_bytes


def encode_code_tile(packed_ids: np.ndarray, inverse_length_bytes: np.ndarray) -> bytes:
    """Encode a code tile as an RGBA PNG, the packed ID in R, G and B (high byte first) and the inverse length byte in A."""
    # Split each packed ID into its high, middle and low byte, and add the inverse length
    # byte as the fourth (height × width × 4)
    rgba: np.ndarray = np.stack(
        arrays=[
            (packed_ids >> 16) & 255,
            (packed_ids >> 8) & 255,
            packed_ids & 255,
            inverse_length_bytes,
        ],
        axis=-1,
    ).astype(dtype=np.uint8)
    # Write the PNG into memory. Pillow adds no colour profile, and optimize finds the
    # smallest lossless compression
    buffer: BytesIO = BytesIO()
    Image.fromarray(obj=rgba).save(fp=buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def write_code_tiles(
    codes_path: Path,
    stage2_bits: int,
    inverse_lengths: np.ndarray,
    inverse_length_min: float,
    inverse_length_max: float,
    out_dir: Path,
) -> list[tuple[int, int]]:
    """Write every code tile that holds pixels of the area as a PNG, and return the column and row of each, row by row."""
    out_dir.mkdir(parents=True, exist_ok=True)
    tiles: list[tuple[int, int]] = []
    with rasterio.open(fp=codes_path) as source:
        # The raster divides into whole code tiles, since params.py allows only export
        # tiles that do
        for row in range(source.height // CODE_TILE_SIZE_PX):
            for col in range(source.width // CODE_TILE_SIZE_PX):
                # Read both code bands of the tile (2 × 500 × 500)
                codes: np.ndarray = source.read(
                    window=Window.from_slices(
                        rows=(row * CODE_TILE_SIZE_PX, (row + 1) * CODE_TILE_SIZE_PX),
                        cols=(col * CODE_TILE_SIZE_PX, (col + 1) * CODE_TILE_SIZE_PX),
                    )
                )
                # Skip tiles without a pixel of the area
                if np.all(codes[0] == CODES_NODATA):
                    continue
                png: bytes = encode_code_tile(
                    packed_ids=pack_code_ids(codes=codes, stage2_bits=stage2_bits),
                    inverse_length_bytes=get_inverse_length_bytes(
                        codes=codes,
                        inverse_lengths=inverse_lengths,
                        inverse_length_min=inverse_length_min,
                        inverse_length_max=inverse_length_max,
                    ),
                )
                (out_dir / f"{col}_{row}.png").write_bytes(data=png)
                tiles.append((col, row))
    return tiles


def main() -> None:
    """Write the release files of the area named on the command line."""
    # Read the area config from the command line
    config, _ = load_area_from_command_line(
        parser=argparse.ArgumentParser(description="Write one area's release files.")
    )
    codebook_dir: Path = CODEBOOK_DIR / config.id
    out_dir: Path = RELEASE_DIR / config.id
    out_dir.mkdir(parents=True, exist_ok=True)

    # Read the winning codebook, the stage-1 means and the stage-2 codes in ID order (K × 64)
    stage1_means: np.ndarray = pd.read_parquet(
        path=codebook_dir / STAGE1_CODES_FILE, columns=EMBEDDING_BANDS
    ).to_numpy()
    stage2_codes: np.ndarray = pd.read_parquet(
        path=codebook_dir / STAGE2_CODES_FILE, columns=EMBEDDING_BANDS
    ).to_numpy()
    # Read the winner's split of the ID bits, which a pixel's packed ID follows
    stage2_bits: int = json.loads(
        s=(codebook_dir / METRICS_FILE).read_text(encoding="utf-8")
    )["stage2_bits"]

    # Write the codebook
    write_codebook(
        stage1_means=stage1_means,
        stage2_codes=stage2_codes,
        path=out_dir / CODEBOOK_BIN_FILE,
    )

    # Calculate the inverse length of every code pair. Its smallest and largest value
    # set the range of the code tiles' alpha byte
    inverse_lengths: np.ndarray = get_inverse_lengths(
        stage1_means=stage1_means, stage2_codes=stage2_codes
    )
    inverse_length_min: float = float(inverse_lengths.min())
    inverse_length_max: float = float(inverse_lengths.max())

    # Write the code tiles
    tiles: list[tuple[int, int]] = write_code_tiles(
        codes_path=codebook_dir / CODES_FILE,
        stage2_bits=stage2_bits,
        inverse_lengths=inverse_lengths,
        inverse_length_min=inverse_length_min,
        inverse_length_max=inverse_length_max,
        out_dir=out_dir / CODE_TILES_DIR,
    )

    # Write the metadata
    metadata: ReleaseMetadata = build_metadata(
        codes_path=codebook_dir / CODES_FILE,
        stage1_codes=len(stage1_means),
        stage2_codes=len(stage2_codes),
        stage2_bits=stage2_bits,
        tiles=tiles,
        inverse_length_min=inverse_length_min,
        inverse_length_max=inverse_length_max,
        stage1_score_bound=get_score_bound(codes=stage1_means),
        stage2_score_bound=get_score_bound(codes=stage2_codes),
    )
    (out_dir / RELEASE_METADATA_FILE).write_text(
        data=metadata.model_dump_json(indent=2), encoding="utf-8"
    )
    print(
        f"Wrote the metadata, a codebook of {metadata.stage1_codes} stage-1 and "
        f"{metadata.stage2_codes} stage-2 codes and {len(tiles)} code tiles to {out_dir}",
        flush=True,
    )


if __name__ == "__main__":
    main()

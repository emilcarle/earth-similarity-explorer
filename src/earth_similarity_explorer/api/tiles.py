"""Functions for reading code tiles, the PNGs that hold each pixel's two codes and its inverse length."""

from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

from earth_similarity_explorer.settings import CODE_TILES_DIR, INVERSE_LENGTH_BYTE_MAX
from earth_similarity_explorer.shared import ReleaseMetadata


def read_code_tile(
    release_dir: Path, level: int, col: int, row: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the packed ID and the inverse length byte of every pixel of one code tile of a release."""
    return decode_code_tile(
        png=(
            release_dir / CODE_TILES_DIR / str(level) / f"{col}_{row}.png"
        ).read_bytes()
    )


def decode_code_tile(png: bytes) -> tuple[np.ndarray, np.ndarray]:
    """Return the packed ID and the inverse length byte of every pixel of a code tile's PNG."""
    # Read the RGBA pixels (height × width × 4). Pillow keeps the alpha byte apart from
    # the colour, so R, G and B come back exactly as written.
    rgba: np.ndarray = np.asarray(a=Image.open(fp=BytesIO(initial_bytes=png)))
    # Join R, G and B (high byte first) to the packed 24-bit ID
    packed_ids: np.ndarray = (
        rgba[..., 0].astype(dtype=np.uint32) << 16
        | rgba[..., 1].astype(dtype=np.uint32) << 8
        | rgba[..., 2]
    )
    return packed_ids, rgba[..., 3]


def decode_inverse_lengths(
    inverse_length_bytes: np.ndarray, metadata: ReleaseMetadata
) -> np.ndarray:
    """Return the inverse length that each pixel's inverse length byte stands for."""
    # Map the bytes 0 to 255 linearly back onto the release's range of inverse lengths
    byte_shares: np.ndarray = inverse_length_bytes / INVERSE_LENGTH_BYTE_MAX
    return metadata.inverse_length_min + byte_shares * (
        metadata.inverse_length_max - metadata.inverse_length_min
    )


def split_code_ids(
    packed_ids: np.ndarray, stage2_bits: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the stage-1 code (the upper bits) and the stage-2 code (the lowest stage2_bits bits) of each packed ID."""
    return packed_ids >> stage2_bits, packed_ids & (2**stage2_bits - 1)

"""Checks that the web page holds the same values as the package wherever both use one."""

import ast
import re
from pathlib import Path
from typing import Any

import pytest

from earth_similarity_explorer import settings

WEB_SETTINGS_PATH: Path = Path(__file__).parents[1] / "web" / "src" / "settings.ts"


# HELPER FUNCTIONS
def read_web_setting(name: str) -> Any:
    """Return the value of a constant in the web page's settings.ts, written there as a plain number or string."""
    # Find the line export const NAME = value; with or without a type after the name
    match: re.Match[str] | None = re.search(
        pattern=rf"^export const {name}(?:: [^=]+)? = (.+);$",
        string=WEB_SETTINGS_PATH.read_text(encoding="utf-8"),
        flags=re.MULTILINE,
    )
    assert match is not None, f"settings.ts has no constant {name}"
    # Read the value as a Python literal, which TypeScript's plain numbers (also with
    # underscores and exponents) and double-quoted strings also are
    return ast.literal_eval(match.group(1))


# TESTS
@pytest.mark.parametrize(
    argnames=("package_name", "web_name"),
    argvalues=[
        # How code tiles mark pixels outside the area
        ("NO_SEGMENT_ID", "NO_CODE_ID"),
        # How the API encodes scores
        ("SCORE_LEVEL_MAX", "SCORE_LEVEL_MAX"),
        # The selection caps the API checks and the page enforces while drawing
        ("SELECTION_MAX_POLYGONS", "MAX_SELECTION_POLYGONS"),
        ("SELECTION_MAX_VERTICES", "MAX_SELECTION_VERTICES"),
        ("SELECTION_LEVEL_HEADER", "SELECTION_LEVEL_HEADER"),
        # The share each slider position stands for
        ("SLIDER_MIN_SHARE", "SLIDER_MIN_SHARE"),
        ("SLIDER_STEPS_PER_DECADE", "SLIDER_STEPS_PER_DECADE"),
        # The header that names a search's natural breaks
        ("SLIDER_BREAKS_HEADER", "SLIDER_BREAKS_HEADER"),
        # The header that names the explained variance of a cloud's axes
        ("CLOUD_EXPLAINED_VARIANCE_HEADER", "CLOUD_EXPLAINED_VARIANCE_HEADER"),
    ],
)
def test_web_page_holds_the_same_values_as_the_package(
    package_name: str, web_name: str
) -> None:
    """Every value that both the API and the web page use is the same in settings.py and in web/src/settings.ts."""
    assert read_web_setting(name=web_name) == getattr(settings, package_name)

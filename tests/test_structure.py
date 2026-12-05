"""Tests of the package's imports and of the code each stage lists in dvc.yaml."""

import ast
import re
from pathlib import Path
from typing import Any

import pytest
import yaml

PACKAGE: str = "earth_similarity_explorer"
SOURCE_DIR: Path = Path("src")
PACKAGE_DIR: Path = SOURCE_DIR / PACKAGE
MODULES: list[str] = sorted(
    ".".join(path.relative_to(SOURCE_DIR).with_suffix(suffix="").parts)
    for path in PACKAGE_DIR.rglob(pattern="*.py")
    if path.name != "__init__.py"
)
STAGES: dict[str, Any] = yaml.safe_load(
    stream=Path("dvc.yaml").read_text(encoding="utf-8")
)["stages"]


# HELPER FUNCTIONS
def get_module_path(module: str) -> Path:
    """Return the source file of a module of the package.

    Args:
        module: Dotted name of the module.

    Returns:
        Path of the module's file from the project root.
    """
    return SOURCE_DIR.joinpath(*module.split(".")).with_suffix(suffix=".py")


def find_direct_imports(module: str) -> set[str]:
    """Return the modules of the package that a module imports itself.

    Args:
        module: Dotted name of the module.

    Returns:
        Dotted names of the imported modules (set of str).
    """
    tree: ast.Module = ast.parse(
        source=get_module_path(module=module).read_text(encoding="utf-8")
    )
    return {
        node.module
        for node in ast.walk(node=tree)
        if isinstance(node, ast.ImportFrom)
        and node.module is not None
        and node.module.startswith(f"{PACKAGE}.")
    }


def find_all_imports(module: str) -> set[str]:
    """Return the modules of the package that a module imports directly or indirectly.

    Args:
        module: Dotted name of the module.

    Returns:
        Dotted names of the imported modules (set of str).
    """
    found: set[str] = set()
    to_visit: list[str] = [module]
    while to_visit:
        for imported in find_direct_imports(module=to_visit.pop()):
            if imported not in found:
                found.add(imported)
                to_visit.append(imported)
    return found


# TESTS
@pytest.mark.parametrize(
    argnames="module",
    argvalues=[m for m in MODULES if not m.startswith(f"{PACKAGE}.pipeline.")],
)
def test_code_outside_the_pipeline_never_imports_it(module: str) -> None:
    """Neither the API nor the shared modules import the pipeline in any way."""
    assert not {
        imported
        for imported in find_all_imports(module=module)
        if imported.startswith(f"{PACKAGE}.pipeline.")
    }


@pytest.mark.parametrize(argnames="module", argvalues=MODULES)
def test_no_module_imports_a_stage(module: str) -> None:
    """No module of the package imports a pipeline stage."""
    assert not {
        imported
        for imported in find_direct_imports(module=module)
        if imported.startswith(f"{PACKAGE}.pipeline.stages.")
    }


@pytest.mark.parametrize(argnames="stage", argvalues=sorted(STAGES))
def test_stage_deps_list_exactly_the_code_it_runs(stage: str) -> None:
    """A stage's deps in dvc.yaml list exactly its module and the modules it imports."""
    definition: dict[str, Any] = STAGES[stage]["do"]
    # The stage's module is the one its command runs with python -m
    module: str = re.findall(pattern=r"-m (\S+)", string=definition["cmd"])[0]
    expected: set[str] = {
        get_module_path(module=imported).as_posix()
        for imported in {module, *find_all_imports(module=module)}
        # DVC tracks the constants of settings.py one by one, as the stage's params
        if imported != f"{PACKAGE}.settings"
    }
    listed: set[str] = {
        dep for dep in definition["deps"] if dep.startswith(f"{SOURCE_DIR}/")
    }
    assert listed == expected

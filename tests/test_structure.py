"""Checks on how the package's modules import each other, and on the code each stage lists in dvc.yaml."""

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
    """Return the file of a module of the package."""
    return SOURCE_DIR.joinpath(*module.split(".")).with_suffix(suffix=".py")


def find_direct_imports(module: str) -> set[str]:
    """Return the modules of the package that a module imports itself."""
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
    """Return the modules of the package that a module imports, itself or through the modules it imports."""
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
    """The API and the shared modules run without the pipeline's code and its dependencies."""
    assert not {
        imported
        for imported in find_all_imports(module=module)
        if imported.startswith(f"{PACKAGE}.pipeline.")
    }


@pytest.mark.parametrize(argnames="module", argvalues=MODULES)
def test_no_module_imports_a_stage(module: str) -> None:
    """Stages pass their results to each other only through files, so no module imports a stage."""
    assert not {
        imported
        for imported in find_direct_imports(module=module)
        if imported.startswith(f"{PACKAGE}.pipeline.stages.")
    }


@pytest.mark.parametrize(argnames="stage", argvalues=sorted(STAGES))
def test_stage_deps_list_exactly_the_code_it_runs(stage: str) -> None:
    """A stage's deps in dvc.yaml list its module and every module it imports, so DVC reruns it when, and only when, its code changes."""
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

# Copyright (c) 2026 wahidyankf
"""Runs the unit behaviour bindings against the wheel built from this checkout, installed into a fresh environment.

The bindings in tests/test_behaviour_*.py import typekit like any other test. Here they run from an environment that
holds only the built wheel and the dev tools, from a directory outside the repository, so a pass proves the shipped
package, not the source tree, satisfies every behaviour.
"""

import os
import subprocess
import sys
import sysconfig
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
UNIT_TESTS = REPO_ROOT / "tests"
TIMEOUT_SECONDS = 600


def _child_environment() -> dict[str, str]:
    """Return the process environment, minus the variables that point a child at this repo's virtual environment."""
    environment = {key: value for key, value in os.environ.items() if key not in {"VIRTUAL_ENV", "PYTHONPATH"}}
    environment["PYTHONDONTWRITEBYTECODE"] = "1"
    return environment


def _run(command: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    """Run one command to completion, failing the test with its output when it does not exit 0."""
    completed = subprocess.run(
        command,
        cwd=cwd,
        env=_child_environment(),
        capture_output=True,
        text=True,
        check=False,
        timeout=TIMEOUT_SECONDS,
    )
    if completed.returncode != 0:
        pytest.fail(f"{' '.join(command[:3])} exited {completed.returncode}:\n{completed.stdout}{completed.stderr}")
    return completed


@pytest.fixture(scope="module")
def installed_python(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Build the wheel offline with the locked uv_build, and install it into a fresh environment with the dev tools."""
    scratch = tmp_path_factory.mktemp("wheel")
    dist = scratch / "dist"
    _run(
        ["uv", "build", "--wheel", "--no-build-isolation", "--offline", "--out-dir", str(dist), str(REPO_ROOT)],
        REPO_ROOT,
    )
    wheels = sorted(dist.glob("*.whl"))
    assert len(wheels) == 1, f"expected one wheel, found {wheels}"

    # A fresh environment holds the dev tools the behaviour bindings import, linked from the synced environment, and the
    # wheel alone. This project is left out, so the only typekit the interpreter can see is the installed wheel.
    venv = scratch / "venv"
    _run(["uv", "venv", "--quiet", "--python", sys.executable, str(venv)], scratch)
    python = venv / "bin" / "python"
    site = venv / "lib" / f"python{sys.version_info.major}.{sys.version_info.minor}" / "site-packages"
    for entry in Path(sysconfig.get_paths()["purelib"]).iterdir():
        if "typekit" not in entry.name and not entry.name.startswith("__editable__"):
            (site / entry.name).symlink_to(entry)
    _run(
        ["uv", "pip", "install", "--quiet", "--offline", "--no-deps", "--python", str(python), str(wheels[0])], scratch
    )

    run_dir = scratch / "run"
    run_dir.mkdir()
    probe = _run([str(python), "-I", "-c", "import typekit; print(typekit.__file__)"], run_dir).stdout.strip()
    assert Path(probe).resolve().is_relative_to(venv.resolve()), f"typekit imported from {probe}, not the wheel"
    return python


def test_the_unit_behaviour_bindings_pass_against_the_installed_wheel(installed_python: Path, tmp_path: Path) -> None:
    """Every unit behaviour binding passes with the installed wheel's interpreter, from outside the repository."""
    _run(
        [
            str(installed_python),
            "-I",
            "-m",
            "pytest",
            "-p",
            "no:cacheprovider",
            "-q",
            *map(str, sorted(UNIT_TESTS.glob("test_behaviour_*.py"))),
        ],
        tmp_path,
    )

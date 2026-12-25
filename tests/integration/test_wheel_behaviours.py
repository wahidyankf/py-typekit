# Copyright (c) 2026 wahidyankf
"""Runs the unit behaviour bindings against the wheel built from this checkout, installed into a fresh environment.

The bindings in tests/test_behaviour_*.py import typekit like any other test. Here they run from an environment that
holds only the built wheel and the dev tools, from a directory outside the repository, so a pass proves the shipped
package, not the source tree, satisfies every behaviour.
"""

import os
import re
import subprocess
import sys
import sysconfig
from collections import Counter
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
UNIT_TESTS = REPO_ROOT / "tests"
FEATURES = REPO_ROOT / "specs" / "behaviours"
TIMEOUT_SECONDS = 600
# pytest-bdd's gherkin terminal reporter prints "Scenario: <name> <STATUS>" for each scenario run.
REPORTED_PASS = re.compile(r"^\s*Scenario: (?P<name>.+) PASSED$", re.MULTILINE)
# The final pytest summary line, such as "===== 12 passed in 0.05s =====", with its counts in one group.
SUMMARY = re.compile(r"^=+ (?P<counts>[^=]+?) in .*=+$", re.MULTILINE)
FEATURE_SCENARIO = re.compile(r"\s*Scenario:\s*(?P<name>\S.*?)\s*")
FEATURE_OUTLINE = re.compile(r"\s*Scenario (?:Outline|Template):.*")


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


def corpus_scenario_names() -> list[str]:
    """List every scenario name in specs/behaviours, once per scenario, and refuse a Scenario Outline loudly."""
    names: list[str] = []
    for feature in sorted(FEATURES.glob("*.feature")):
        for line in feature.read_text(encoding="utf-8").splitlines():
            if FEATURE_OUTLINE.fullmatch(line):
                pytest.fail(
                    f"{feature.name} holds a Scenario Outline, which this check does not count; use plain scenarios"
                )
            scenario = FEATURE_SCENARIO.fullmatch(line)
            if scenario:
                names.append(scenario.group("name"))
    assert names, f"no scenario found under {FEATURES}"
    return names


def test_every_scenario_passes_in_the_installed_wheel_run(installed_python: Path, tmp_path: Path) -> None:
    """Each scenario in specs/behaviours passes once in the installed wheel's run of the unit bindings.

    A scenario that is skipped, xfailed, or deselected, or that is bound only outside tests/test_behaviour_*.py, has no
    passing run here. Then the run's count or its passed names differ from the corpus, and this test fails.
    """
    corpus = corpus_scenario_names()
    completed = _run(
        [
            str(installed_python),
            "-I",
            "-m",
            "pytest",
            "-p",
            "no:cacheprovider",
            "-v",
            "--color=no",
            "--gherkin-terminal-reporter",
            *map(str, sorted(UNIT_TESTS.glob("test_behaviour_*.py"))),
        ],
        tmp_path,
    )
    summaries = SUMMARY.findall(completed.stdout)
    assert summaries, f"pytest printed no summary line:\n{completed.stdout}"
    assert summaries[-1] == f"{len(corpus)} passed", (
        f"expected exactly {len(corpus)} passed and nothing skipped, xfailed, or deselected, got {summaries[-1]!r}"
    )
    passed = [match.group("name") for match in REPORTED_PASS.finditer(completed.stdout)]
    missing = sorted((Counter(corpus) - Counter(passed)).elements())
    extra = sorted((Counter(passed) - Counter(corpus)).elements())
    assert not missing, f"scenarios with no passing run: {missing}"
    assert not extra, f"passing runs with no corpus scenario: {extra}"

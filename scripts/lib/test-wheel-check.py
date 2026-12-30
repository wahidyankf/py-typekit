# Copyright (c) 2026 wahidyankf
"""Tests for the wheel-check logic, run against a fake build, install, and import, never a real uv.

The entry is the one test that runs the real check over this checkout.
"""

from __future__ import annotations

import io
import runpy
import subprocess
import zipfile
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from lib.wheel_check import WheelCheckError, find_wheel, main, run_checks

if TYPE_CHECKING:
    from collections.abc import Sequence

PY_TYPED = "typekit/py.typed"
GOOD_METADATA = "Metadata-Version: 2.4\nName: py-typekit\nVersion: 0.1.0\n"
BAD_METADATA = GOOD_METADATA + "Requires-Dist: requests\n"
WHEEL_NAME = "py_typekit-0.1.0-py3-none-any.whl"
INTERPRETER = "/usr/bin/python3.14"
SUCCESS_TEXT = "lists typekit/py.typed, declares no runtime dependency, and imports from its install"
ENTRY = Path(__file__).resolve().parents[1] / "check-wheel.py"
# The venv path with a suffix: it starts like the venv, but it is a different directory.
SIBLING_PROBE = "SIBLING"
EXIT_FAILURE = 1


def good_members(metadata: str = GOOD_METADATA) -> dict[str, str]:
    """Return the members of a wheel that passes every check."""
    return {PY_TYPED: "", "typekit/__init__.py": "", "py_typekit-0.1.0.dist-info/METADATA": metadata}


def make_wheel(path: Path, members: dict[str, str]) -> None:
    """Write a wheel-shaped zip file holding the given members."""
    with zipfile.ZipFile(path, "w") as archive:
        for name, text in members.items():
            archive.writestr(name, text)


def step_of(argv: Sequence[str]) -> str:
    """Name the step a command belongs to, so a fake can fail exactly that step."""
    if argv[:3] == ["uv", "build", "--wheel"]:
        return "build"
    if argv[:2] == ["uv", "run"]:
        return "interpreter"
    if argv[:2] == ["uv", "venv"]:
        return "venv"
    if argv[:3] == ["uv", "pip", "install"]:
        return "install"
    return "probe"


class FakeRunner:
    """A command runner that answers like uv and the installed interpreter, failing one named step when asked."""

    def __init__(
        self,
        *,
        members: dict[str, str] | None = None,
        wheel_count: int = 1,
        probe_path: str | None = None,
        failing: str | None = None,
        status: int = 1,
    ) -> None:
        """Remember the members, the wheel count, and the step that fails, if any."""
        self.members = good_members() if members is None else members
        self.wheel_count = wheel_count
        self.probe_path = probe_path
        self.failing = failing
        self.status = status
        self.steps: list[str] = []

    def __call__(self, command: Sequence[str], cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
        """Answer one command, returning the configured status for the step that fails."""
        del cwd

        argv = list(command)
        step = step_of(argv)
        self.steps.append(step)
        failed = step == self.failing
        code = self.status if failed else 0
        if step == "build":
            if not failed:
                out_dir = Path(argv[argv.index("--out-dir") + 1])
                for number in range(self.wheel_count):
                    name = WHEEL_NAME if number == 0 else f"py_typekit-0.1.{number}-py3-none-any.whl"
                    make_wheel(out_dir / name, self.members)
            return subprocess.CompletedProcess(argv, code, "", "build failed\n" if failed else "")
        if step == "interpreter":
            return subprocess.CompletedProcess(argv, code, INTERPRETER + "\n", "")
        if step == "probe":
            venv = Path(argv[0]).parents[1]
            default = venv / "lib" / "site-packages" / "typekit" / "__init__.py"
            probe = (
                str(venv) + "-other/typekit/__init__.py"
                if self.probe_path == SIBLING_PROBE
                else self.probe_path or str(default)
            )
            return subprocess.CompletedProcess(argv, code, probe + "\n", "")
        return subprocess.CompletedProcess(argv, code, "", "")


def run(runner: FakeRunner, root: Path) -> tuple[int, str, str]:
    """Run the checks through a fake and return the status with what was written to standard output and error."""
    out, error = io.StringIO(), io.StringIO()
    status = run_checks(root, runner=runner, out=out, error=error)
    return status, out.getvalue(), error.getvalue()


def test_a_wheel_that_meets_every_check_passes(tmp_path: Path) -> None:
    """A typed wheel with no runtime dependency, imported from its own install, passes every step in order."""
    runner = FakeRunner()
    status, out, error = run(runner, tmp_path)
    assert status == 0, error
    assert error == ""
    assert SUCCESS_TEXT in out
    assert runner.steps == ["build", "interpreter", "venv", "install", "probe"]


def test_a_missing_typed_marker_fails_before_any_install(tmp_path: Path) -> None:
    """A wheel that does not list typekit/py.typed fails at once, and the message names the wheel."""
    members = good_members()
    del members[PY_TYPED]
    runner = FakeRunner(members=members)
    status, _, error = run(runner, tmp_path)
    assert status == EXIT_FAILURE
    assert f"check-wheel: {WHEEL_NAME} does not list typekit/py.typed" in error
    assert runner.steps == ["build"]


def test_a_runtime_dependency_fails(tmp_path: Path) -> None:
    """A Requires-Dist line in METADATA fails the zero-dependency check."""
    status, _, error = run(FakeRunner(members=good_members(BAD_METADATA)), tmp_path)
    assert status == EXIT_FAILURE
    assert "declares a runtime dependency (a Requires-Dist line in METADATA)" in error


def test_a_requires_dist_in_any_metadata_member_fails(tmp_path: Path) -> None:
    """Every matching METADATA member is read, so a second dist-info still counts."""
    members = good_members()
    members["other-0.1.0.dist-info/METADATA"] = "Requires-Dist: yaml\n"
    status, _, _ = run(FakeRunner(members=members), tmp_path)
    assert status == EXIT_FAILURE


def test_the_same_words_inside_a_line_are_not_a_dependency(tmp_path: Path) -> None:
    """The check matches a line that begins with Requires-Dist, not the same words inside another line."""
    status, _, _ = run(FakeRunner(members=good_members("Summary: see Requires-Dist: below\n")), tmp_path)
    assert status == 0


def test_a_probe_outside_the_installed_copy_fails(tmp_path: Path) -> None:
    """The typekit import from anywhere but the venv fails, so the checkout cannot pass as the wheel."""
    status, _, error = run(FakeRunner(probe_path="/repo/src/typekit/__init__.py"), tmp_path)
    assert status == EXIT_FAILURE
    assert "typekit imported from /repo/src/typekit/__init__.py, not from the installed wheel" in error


def test_a_probe_path_that_only_shares_a_prefix_with_the_venv_fails(tmp_path: Path) -> None:
    """The venv must be a directory prefix, so a sibling named with the same start does not pass."""
    status, _, _ = run(FakeRunner(probe_path=SIBLING_PROBE), tmp_path)
    assert status == EXIT_FAILURE


@pytest.mark.parametrize(
    ("failing", "status"),
    [("build", 2), ("interpreter", 3), ("venv", 5), ("install", 6), ("probe", 4)],
)
def test_a_failing_step_returns_its_own_status(tmp_path: Path, failing: str, status: int) -> None:
    """A build, interpreter query, venv, install, or import that fails stops the check with that status."""
    result, _, error = run(FakeRunner(failing=failing, status=status), tmp_path)
    assert result == status
    if failing == "build":
        assert "build failed" in error


@pytest.mark.parametrize("count", [0, 2])
def test_a_build_with_other_than_one_wheel_fails(tmp_path: Path, count: int) -> None:
    """The build must produce exactly one wheel."""
    status, _, error = run(FakeRunner(wheel_count=count), tmp_path)
    assert status == EXIT_FAILURE
    assert f"expected exactly one wheel in the build output, found {count}" in error


def test_find_wheel_returns_the_one_wheel_and_refuses_a_directory_named_like_one(tmp_path: Path) -> None:
    """A single wheel file is returned; no wheel, or a directory named as one, is refused."""
    with pytest.raises(WheelCheckError, match="found 0"):
        find_wheel(tmp_path)
    make_wheel(tmp_path / WHEEL_NAME, good_members())
    assert find_wheel(tmp_path) == tmp_path / WHEEL_NAME
    (tmp_path / WHEEL_NAME).unlink()
    (tmp_path / WHEEL_NAME).mkdir()
    with pytest.raises(WheelCheckError, match="found 1"):
        find_wheel(tmp_path)


def test_main_writes_the_pass_line_to_standard_output(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """The entry point runs the checks and reports the pass on standard output."""
    assert main(tmp_path, runner=FakeRunner()) == 0
    assert SUCCESS_TEXT in capsys.readouterr().out


def test_the_entry_runs_the_real_check_over_this_checkout(monkeypatch: pytest.MonkeyPatch) -> None:
    """The gate's own entry, run as a program, passes over this checkout with the real uv build."""
    monkeypatch.setattr("sys.argv", [str(ENTRY)])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(ENTRY), run_name="__main__")
    assert exit_info.value.code == 0

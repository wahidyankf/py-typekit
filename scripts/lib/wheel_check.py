# Copyright (c) 2026 wahidyankf
"""The wheel-check logic: build the wheel, then prove its typed marker, its metadata, and its installed import.

The entry scripts/check-wheel.py runs this module over the checkout it lives in. Every build step writes into one
throwaway directory that is removed on every exit path, so the check leaves no dist/ behind.
"""

from __future__ import annotations

import fnmatch
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import TYPE_CHECKING, Protocol, TextIO

if TYPE_CHECKING:
    from collections.abc import Sequence

PY_TYPED = "typekit/py.typed"
METADATA_PATTERN = "*.dist-info/METADATA"
# A line that begins with Requires-Dist is a runtime dependency. The words inside another line are not one.
REQUIRES_DIST = re.compile(r"^Requires-Dist:", re.MULTILINE)
INTERPRETER_CODE = "import sys; print(sys.executable)"
PROBE_CODE = "import typekit; print(typekit.__file__)"
EXIT_FAILURE = 1


class WheelCheckError(Exception):
    """A build output that does not hold exactly one wheel, with the message the gate prints."""


class StepFailureError(Exception):
    """A step that ends the check: the status it returns and the lines it writes to standard error."""

    def __init__(self, status: int, message: str) -> None:
        """Keep the status and the message that the gate prints."""
        super().__init__(message)
        self.status = status
        self.message = message


class Runner(Protocol):
    """Runs one command in a directory and returns its status and output."""

    def __call__(self, command: Sequence[str], cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
        """Run the command with no shell."""
        ...


def run_command(command: Sequence[str], cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    """Run a program with no shell, capture its output, and leave the status to the caller."""
    return subprocess.run(list(command), cwd=cwd, capture_output=True, text=True, check=False)


def find_wheel(directory: Path) -> Path:
    """Return the one wheel the build wrote, and refuse any other count."""
    wheels = sorted(directory.glob("*.whl"))
    if len(wheels) != 1 or not wheels[0].is_file():
        msg = f"check-wheel: expected exactly one wheel in the build output, found {len(wheels)}"
        raise WheelCheckError(msg)
    return wheels[0]


def metadata_text(archive: zipfile.ZipFile) -> str:
    """Return the text of every METADATA member, as one read of the archive's dist-info metadata."""
    return "".join(
        archive.read(name).decode("utf-8", errors="replace")
        for name in archive.namelist()
        if fnmatch.fnmatchcase(name, METADATA_PATTERN)
    )


def inspect_wheel(wheel: Path) -> str | None:
    """Return the first finding about the wheel's own contents, or None when it has none."""
    with zipfile.ZipFile(wheel) as archive:
        if PY_TYPED not in archive.namelist():
            return f"check-wheel: {wheel.name} does not list typekit/py.typed\n"
        if REQUIRES_DIST.search(metadata_text(archive)):
            return f"check-wheel: {wheel.name} declares a runtime dependency (a Requires-Dist line in METADATA)\n"
    return None


def require(result: subprocess.CompletedProcess[str]) -> subprocess.CompletedProcess[str]:
    """Return a step's result when it succeeded, and end the check with its status and output when it did not."""
    if result.returncode != 0:
        raise StepFailureError(result.returncode, result.stdout + result.stderr)
    return result


def _check(root: Path, scratch: Path, runner: Runner) -> str:
    """Run every step over the checkout and return the name of the wheel that passed."""
    build = runner(
        ["uv", "build", "--wheel", "--no-build-isolation", "--offline", "--out-dir", str(scratch), str(root)], root
    )
    require(build)
    try:
        wheel = find_wheel(scratch)
    except WheelCheckError as failure:
        raise StepFailureError(EXIT_FAILURE, f"{failure}\n") from failure
    finding = inspect_wheel(wheel)
    if finding is not None:
        raise StepFailureError(EXIT_FAILURE, finding)
    # The interpreter is the synced one, so the fresh environment needs no index: the wheel has no dependency to fetch.
    interpreter = require(runner(["uv", "run", "--locked", "--no-sync", "python", "-c", INTERPRETER_CODE], root))
    venv = scratch / "venv"
    python = venv / "bin" / "python"
    require(runner(["uv", "venv", "--quiet", "--python", interpreter.stdout.rstrip("\n"), str(venv)], root))
    require(
        runner(["uv", "pip", "install", "--quiet", "--offline", "--no-deps", "--python", str(python), str(wheel)], root)
    )
    run_dir = scratch / "run"
    run_dir.mkdir()
    probe = require(runner([str(python), "-I", "-c", PROBE_CODE], run_dir))
    probe_path = probe.stdout.rstrip("\n")
    if not probe_path.startswith(f"{venv}{os.sep}"):
        msg = f"check-wheel: typekit imported from {probe_path}, not from the installed wheel\n"
        raise StepFailureError(EXIT_FAILURE, msg)
    return wheel.name


def run_checks(root: Path, *, runner: Runner, out: TextIO, error: TextIO) -> int:
    """Run the wheel check over one checkout, writing findings to error and the pass line to out."""
    with tempfile.TemporaryDirectory(prefix="wheel-check.") as scratch:
        try:
            name = _check(root, Path(scratch), runner)
        except StepFailureError as failure:
            error.write(failure.message)
            return failure.status
    out.write(
        f"check-wheel: {name} lists typekit/py.typed, declares no runtime dependency, and imports from its install\n"
    )
    return 0


def main(root: Path, *, runner: Runner = run_command) -> int:
    """Run the wheel check over a checkout, with its findings on the standard streams."""
    return run_checks(root, runner=runner, out=sys.stdout, error=sys.stderr)

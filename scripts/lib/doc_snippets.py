# Copyright (c) 2026 wahidyankf
"""The doc-snippets logic: every documented Python block is real under strict Pyright.

Each ```python block in README.md and docs/**/*.md is written to its own file in a temporary directory, and all of them
are checked in one strict Pyright run. A block with no `# Pyright error:` comment must have no error. A block with such
comments must fail on exactly the code line above each one, with the rule its comment group ends with, and nowhere else.

The entry scripts/check-doc-snippets.py runs this module over the checkout it lives in.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

if TYPE_CHECKING:
    from collections.abc import Sequence

    from _typeshed import SupportsWrite

BLOCK = re.compile(r"^```python\n(.*?)^```$", re.DOTALL | re.MULTILINE)
MARK = "# Pyright error:"
RULE = re.compile(r"\((report\w+)\)\s*$")


class Runner(Protocol):
    """Runs one command in a directory and returns its status and output."""

    def __call__(self, command: Sequence[str], cwd: Path) -> subprocess.CompletedProcess[str]:
        """Run the command with no shell."""
        ...


def run_pyright(command: Sequence[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    """Run Pyright with its own output captured, and leave the status to the caller."""
    return subprocess.run(list(command), cwd=cwd, capture_output=True, text=True, check=False)


def expected(lines: list[str]) -> set[tuple[int, str]]:
    """Return the (line, rule) pairs that `# Pyright error:` comments promise; each line is the code above."""
    found: set[tuple[int, str]] = set()
    for index, line in enumerate(lines):
        if not line.strip().startswith(MARK):
            continue
        code = index - 1
        while lines[code].strip().startswith("#"):
            code -= 1
        end = index
        while end + 1 < len(lines) and lines[end + 1].strip().startswith("#") and MARK not in lines[end + 1]:
            end += 1
        rule = RULE.search(lines[end])
        found.add((code + 1, rule.group(1) if rule else "no rule named"))
    return found


def sources(root: Path) -> list[Path]:
    """Return the README, then every Markdown file under docs in sorted order."""
    return [root / "README.md", *sorted((root / "docs").rglob("*.md"))]


def main(
    root: Path,
    *,
    run: Runner = run_pyright,
    out: SupportsWrite[str] = sys.stdout,
    err: SupportsWrite[str] = sys.stderr,
) -> int:
    """Check every block and report each one whose Pyright errors differ from its marks."""
    blocks: dict[str, tuple[str, set[tuple[int, str]]]] = {}
    with tempfile.TemporaryDirectory() as tmp:
        for source in sources(root):
            for number, match in enumerate(BLOCK.finditer(source.read_text(encoding="utf-8")), 1):
                name = f"snippet_{len(blocks)}.py"
                (Path(tmp) / name).write_text(match.group(1), encoding="utf-8")
                blocks[name] = (f"{source.relative_to(root)} block {number}", expected(match.group(1).split("\n")))
        if not blocks:
            out.write("doc-snippets: no python blocks\n")
            return 0
        command = [sys.executable, "-m", "pyright", "--outputjson", *(str(Path(tmp) / name) for name in blocks)]
        completed = run(command, root)
    if completed.returncode not in (0, 1):
        msg = f"doc-snippets: pyright exited {completed.returncode}: {completed.stderr.strip()}"
        raise SystemExit(msg)
    actual: dict[str, set[tuple[int, str]]] = {name: set() for name in blocks}
    for diagnostic in json.loads(completed.stdout)["generalDiagnostics"]:
        if diagnostic["severity"] == "error":
            line = diagnostic["range"]["start"]["line"] + 1
            actual[Path(diagnostic["file"]).name].add((line, diagnostic.get("rule", "no rule named")))
    failing = [name for name in blocks if actual[name] != blocks[name][1]]
    for name in failing:
        label, want = blocks[name]
        err.write(f"doc-snippets: {label}: marked {sorted(want)}, Pyright reported {sorted(actual[name])}" + "\n")
    out.write(f"doc-snippets: {len(blocks)} python blocks checked, {len(failing)} failing" + "\n")
    return 1 if failing else 0

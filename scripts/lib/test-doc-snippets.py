# Copyright (c) 2026 wahidyankf
"""Tests for the doc-snippets logic, with a fake Pyright that answers in its JSON form.

Every branch runs in-process, so every case runs against the fake instead of a real Pyright.
"""

from __future__ import annotations

import json
import runpy
import subprocess
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from lib.doc_snippets import expected, main, sources

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

ENTRY = Path(__file__).resolve().parents[1] / "check-doc-snippets.py"
PYTHON_BLOCK = "```python\nx: int = 'a'\n# Pyright error: (reportAssignmentType)\n```\n"


def no_diagnostics(_paths: list[str]) -> list[dict[str, object]]:
    """Report no diagnostics for any file."""
    return []


class FakePyright:
    """Answers one run the way Pyright's JSON output does, with diagnostics chosen from the file paths it is given."""

    def __init__(
        self,
        diagnostics: Callable[[list[str]], list[dict[str, object]]] | None = None,
        *,
        returncode: int = 0,
        stderr: str = "",
    ) -> None:
        """Remember the diagnostics, the exit code, and the stderr that each fake run returns."""
        self.diagnostics = diagnostics or no_diagnostics
        self.returncode = returncode
        self.stderr = stderr
        self.commands: list[list[str]] = []

    def __call__(self, command: Sequence[str], cwd: Path) -> subprocess.CompletedProcess[str]:
        """Return the fake Pyright reply for one command, after checking where it runs."""
        del cwd
        argv = list(command)
        self.commands.append(argv)
        paths = argv[4:]
        payload = {"generalDiagnostics": self.diagnostics(paths)}
        return subprocess.CompletedProcess(argv, self.returncode, json.dumps(payload), self.stderr)


def error_at(line: int, rule: str, severity: str = "error") -> dict[str, object]:
    """Return one diagnostic in the shape Pyright reports, on a zero-based line."""
    return {"file": "", "severity": severity, "range": {"start": {"line": line}}, "rule": rule}


def first_file_error(line: int, rule: str, severity: str = "error") -> Callable[[list[str]], list[dict[str, object]]]:
    """Return a reply that reports one diagnostic in the first file it is given."""

    def reply(paths: list[str]) -> list[dict[str, object]]:
        diagnostic = error_at(line, rule, severity)
        diagnostic["file"] = paths[0]
        return [diagnostic]

    return reply


def write_readme(root: Path, text: str) -> None:
    """Write the README that the check reads, holding the given text."""
    (root / "README.md").write_text(text, encoding="utf-8")


def test_expected_pairs_each_mark_with_the_code_line_above_it() -> None:
    """A mark names the code line above it and the rule in its comment group."""
    lines = ["x: int = 'a'", "# Pyright error: wrong type (reportAssignmentType)"]
    assert expected(lines) == {(1, "reportAssignmentType")}


def test_expected_skips_comment_lines_between_code_and_mark() -> None:
    """Comment lines above a mark are skipped, so the code line is still the one above them."""
    lines = ["y: int = 'b'", "# a note", "# Pyright error: wrong type (reportAssignmentType)"]
    assert expected(lines) == {(1, "reportAssignmentType")}


def test_expected_reads_the_rule_on_a_continuation_line() -> None:
    """A comment group that runs past one line names its rule on the last line of the group."""
    lines = ["call()", "# Pyright error: first part", "# second part (reportCallIssue)"]
    assert expected(lines) == {(1, "reportCallIssue")}


def test_expected_names_a_mark_with_no_rule() -> None:
    """A mark with no rule in its comment group is recorded as naming no rule."""
    lines = ["z()", "# Pyright error: no rule here"]
    assert expected(lines) == {(1, "no rule named")}


def test_sources_lists_the_readme_then_each_doc_in_order(tmp_path: Path) -> None:
    """The README comes first, then every Markdown file under docs in sorted order."""
    (tmp_path / "docs" / "nested").mkdir(parents=True)
    for relative in ("docs/b.md", "docs/a.md", "docs/nested/c.md"):
        (tmp_path / relative).write_text("", encoding="utf-8")
    assert sources(tmp_path) == [
        tmp_path / "README.md",
        tmp_path / "docs" / "a.md",
        tmp_path / "docs" / "b.md",
        tmp_path / "docs" / "nested" / "c.md",
    ]


def test_a_tree_with_no_python_block_passes_without_pyright(tmp_path: Path) -> None:
    """With no python block at all, the check passes and never starts Pyright."""
    write_readme(tmp_path, "# Title\n")
    fake = FakePyright()
    out: list[str] = []
    assert main(tmp_path, run=fake, out=_Collector(out), err=_Collector([])) == 0
    assert out == ["doc-snippets: no python blocks\n"]
    assert fake.commands == []


def test_a_block_whose_marked_error_matches_passes(tmp_path: Path) -> None:
    """A marked block that Pyright reports on exactly the marked line and rule passes."""
    write_readme(tmp_path, PYTHON_BLOCK)
    out: list[str] = []
    err: list[str] = []
    status = main(
        tmp_path,
        run=FakePyright(first_file_error(0, "reportAssignmentType")),
        out=_Collector(out),
        err=_Collector(err),
    )
    assert status == 0
    assert err == []
    assert out == ["doc-snippets: 1 python blocks checked, 0 failing\n"]


def test_a_block_with_a_missing_marked_error_fails_and_names_both_sides(tmp_path: Path) -> None:
    """A marked block that Pyright does not report fails, and the message shows what was marked and reported."""
    write_readme(tmp_path, PYTHON_BLOCK)
    out: list[str] = []
    err: list[str] = []
    status = main(tmp_path, run=FakePyright(), out=_Collector(out), err=_Collector(err))
    assert status == 1
    assert len(err) == 1
    assert "README.md block 1: marked [(1, 'reportAssignmentType')], Pyright reported []" in err[0]
    assert out == ["doc-snippets: 1 python blocks checked, 1 failing\n"]


def test_a_block_with_an_unmarked_error_fails(tmp_path: Path) -> None:
    """A block with no mark must have no error, so an error there fails the check."""
    write_readme(tmp_path, "```python\nx: int = 'a'\n```\n")
    err: list[str] = []
    status = main(
        tmp_path,
        run=FakePyright(first_file_error(0, "reportAssignmentType")),
        out=_Collector([]),
        err=_Collector(err),
    )
    assert status == 1
    assert "marked [], Pyright reported [(1, 'reportAssignmentType')]" in err[0]


def test_a_warning_is_not_an_error_for_the_check(tmp_path: Path) -> None:
    """Only error severity counts, so a warning on the marked line does not satisfy or break a block."""
    write_readme(tmp_path, PYTHON_BLOCK)
    status = main(
        tmp_path,
        run=FakePyright(first_file_error(0, "reportAssignmentType", severity="warning")),
        out=_Collector([]),
        err=_Collector([]),
    )
    assert status == 1


def test_an_error_with_no_rule_is_recorded_as_naming_no_rule(tmp_path: Path) -> None:
    """A Pyright error that carries no rule name is compared as naming no rule."""
    write_readme(tmp_path, "```python\nx: int = 'a'\n```\n")

    def reply(paths: list[str]) -> list[dict[str, object]]:
        diagnostic = error_at(0, "")
        del diagnostic["rule"]
        diagnostic["file"] = paths[0]
        return [diagnostic]

    err: list[str] = []
    assert main(tmp_path, run=FakePyright(reply), out=_Collector([]), err=_Collector(err)) == 1
    assert "Pyright reported [(1, 'no rule named')]" in err[0]


def test_a_pyright_crash_stops_the_check_with_its_message(tmp_path: Path) -> None:
    """A Pyright exit other than 0 or 1 is a crash, reported with its stderr and no verdict."""
    write_readme(tmp_path, PYTHON_BLOCK)
    with pytest.raises(SystemExit, match="doc-snippets: pyright exited 2: boom"):
        main(tmp_path, run=FakePyright(returncode=2, stderr="boom\n"), out=_Collector([]), err=_Collector([]))


def test_the_entry_checks_the_real_snippets_of_this_checkout(monkeypatch: pytest.MonkeyPatch) -> None:
    """The gate's entry, run as a program, passes over this checkout's real documentation with the locked Pyright."""
    monkeypatch.setattr("sys.argv", [str(ENTRY)])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(ENTRY), run_name="__main__")
    assert exit_info.value.code == 0


class _Collector:
    """A text stream that appends each write to a list, one entry per write."""

    def __init__(self, lines: list[str]) -> None:
        self.lines = lines

    def write(self, text: str) -> int:
        """Record the text."""
        self.lines.append(text)
        return len(text)

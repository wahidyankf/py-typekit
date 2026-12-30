# Copyright (c) 2026 wahidyankf
"""Integration check for scripts/format-staged.mjs: the formatters run without a ruff or oxfmt on PATH."""

import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
FORMAT_STAGED = REPO_ROOT / "scripts" / "format-staged.mjs"
FORMAT_STAGED_FILES = [
    Path("scripts") / "format-staged.mjs",
    Path("scripts") / "lib" / "format-staged.mjs",
    Path("scripts") / "lib" / "process.mjs",
]
UNFORMATTED_PYTHON = "x=1\n"
UNFORMATTED_JSON = '{"a":1}\n'


def _copy_format_staged(destination: Path) -> None:
    """Copy the working-tree entry, its module, and the process helper into a checkout, as the gate runs them."""
    for relative in FORMAT_STAGED_FILES:
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(REPO_ROOT / relative, target)


def _real_node_directory() -> str:
    """Return the directory of the node binary this checkout resolves.

    A version manager's shim picks node per project and may have none outside one, so a PATH that leaves the checkout
    names the real binary's directory instead of the shim's.
    """
    completed = subprocess.run(
        ["node", "-p", "process.execPath"], cwd=REPO_ROOT, capture_output=True, text=True, check=True, timeout=600
    )

    return str(Path(completed.stdout.strip()).parent)


def test_format_staged_formats_python_and_json_with_uv_and_locked_oxfmt_on_path(tmp_path: Path) -> None:
    """A job whose PATH holds uv and the locked node_modules/.bin, but no ruff, still formats Python and JSON."""
    uv = shutil.which("uv")
    assert uv is not None, "uv must be installed to run the locked formatters"

    uv_dir = tmp_path / "uv-bin"
    uv_dir.mkdir()
    (uv_dir / "uv").symlink_to(uv)

    python_file = tmp_path / "module.py"
    python_file.write_text(UNFORMATTED_PYTHON, encoding="utf-8")
    json_file = tmp_path / "settings.json"
    json_file.write_text(UNFORMATTED_JSON, encoding="utf-8")

    environment = {key: value for key, value in os.environ.items() if key not in {"VIRTUAL_ENV", "PYTHONPATH"}}
    environment["UV_PYTHON"] = os.path.realpath(sys.executable)
    environment["PATH"] = os.pathsep.join(
        [str(uv_dir), str(REPO_ROOT / "node_modules" / ".bin"), _real_node_directory(), "/usr/bin", "/bin"]
    )

    completed = subprocess.run(
        ["node", str(FORMAT_STAGED), str(python_file), str(json_file)],
        cwd=REPO_ROOT,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )

    assert completed.returncode == 0, (
        f"format-staged exited {completed.returncode}:\n{completed.stdout}{completed.stderr}"
    )
    assert python_file.read_text(encoding="utf-8") == "x = 1\n"
    assert json_file.read_text(encoding="utf-8") != UNFORMATTED_JSON


def test_format_staged_formats_json_with_the_locked_oxfmt_in_a_checkout_without_node_modules(
    tmp_path: Path,
) -> None:
    """A replay checkout has no node_modules, so bare oxfmt must resolve from the launch root's node_modules/.bin.

    RHINO prepends the launch root's node_modules/.bin to PATH for the mutator. A package runner would look in the
    working directory instead, find no node_modules there, or fetch an unlocked version.
    """
    locked_bin = REPO_ROOT / "node_modules" / ".bin"
    assert (locked_bin / "oxfmt").exists(), "run pnpm install so the locked oxfmt is installed"

    json_file = tmp_path / "settings.json"
    json_file.write_text(UNFORMATTED_JSON, encoding="utf-8")

    environment = {key: value for key, value in os.environ.items() if key not in {"VIRTUAL_ENV", "PYTHONPATH"}}
    environment["UV_PYTHON"] = os.path.realpath(sys.executable)
    environment["PATH"] = os.pathsep.join([str(locked_bin), _real_node_directory(), "/usr/bin", "/bin"])

    completed = subprocess.run(
        ["node", str(FORMAT_STAGED), str(json_file)],
        cwd=tmp_path,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )

    assert completed.returncode == 0, (
        f"format-staged exited {completed.returncode}:\n{completed.stdout}{completed.stderr}"
    )
    assert json_file.read_text(encoding="utf-8") != UNFORMATTED_JSON


def _tree_digests(root: Path) -> dict[str, str]:
    """Map every file and symlink under root, by relative POSIX path, to a digest of its contents or target."""
    digests: dict[str, str] = {}
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink():
            digests[relative] = "symlink:" + str(path.readlink())
        elif path.is_file():
            digests[relative] = hashlib.sha256(path.read_bytes()).hexdigest()
    return digests


def test_format_staged_writes_only_the_selected_file_inside_an_index_snapshot(tmp_path: Path) -> None:
    """A formatter run in a clean index snapshot changes only the selected file and creates nothing else.

    RHINO's local apply path formats a full `git checkout-index -a` snapshot and refuses any path the mutator creates
    or changes outside the selected paths, ignored paths included. The snapshot has no .venv or node_modules, so the
    formatter must not leave a project environment or any other artifact inside the tree.
    """
    uv = shutil.which("uv")
    assert uv is not None, "uv must be installed to run the locked formatters"

    uv_dir = tmp_path / "uv-bin"
    uv_dir.mkdir()
    (uv_dir / "uv").symlink_to(uv)

    snapshot = tmp_path / "snapshot"
    subprocess.run(
        ["git", "-C", str(REPO_ROOT), "checkout-index", "-a", f"--prefix={snapshot}{os.sep}"],
        check=True,
        capture_output=True,
        text=True,
        timeout=600,
    )
    # The index copy of the script can lag the working tree until it is staged, so the script under test is the
    # working-tree file, copied over the index copy.
    _copy_format_staged(snapshot)

    selected = "formatted_target.py"
    (snapshot / selected).write_text(UNFORMATTED_PYTHON, encoding="utf-8")
    before = _tree_digests(snapshot)

    environment = {key: value for key, value in os.environ.items() if key not in {"VIRTUAL_ENV", "PYTHONPATH"}}
    environment["UV_PYTHON"] = os.path.realpath(sys.executable)
    environment["PATH"] = os.pathsep.join([str(uv_dir), _real_node_directory(), "/usr/bin", "/bin"])

    completed = subprocess.run(
        ["node", "scripts/format-staged.mjs", selected],
        cwd=snapshot,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )

    assert completed.returncode == 0, (
        f"format-staged exited {completed.returncode}:\n{completed.stdout}{completed.stderr}"
    )
    after = _tree_digests(snapshot)
    changed = {path for path in before.keys() | after.keys() if before.get(path) != after.get(path)}
    unexpected = sorted(changed - {selected})
    assert not unexpected, f"paths outside the selected file changed or appeared: {unexpected[:20]}"
    assert changed == {selected}, f"the selected file did not change: {sorted(changed)}"
    assert (snapshot / selected).read_text(encoding="utf-8") == "x = 1\n"


IGNORED_PATHS = ("CHANGELOG.md", "local-tmp/demo.md")
UNFORMATTED_MARKDOWN = "# Title\n\n\n* item\n"
BROKEN_TYPESCRIPT = "const value = {a: 1,\n"


def _run_format_staged_with_locked_oxfmt(tmp_path: Path, relative_paths: list[str]) -> subprocess.CompletedProcess[str]:
    """Run format-staged in a checkout with the repository's .oxfmtrc.json and the locked oxfmt on PATH."""
    locked_bin = REPO_ROOT / "node_modules" / ".bin"
    assert (locked_bin / "oxfmt").exists(), "run pnpm install so the locked oxfmt is installed"
    shutil.copy2(REPO_ROOT / ".oxfmtrc.json", tmp_path / ".oxfmtrc.json")
    _copy_format_staged(tmp_path)

    environment = {key: value for key, value in os.environ.items() if key not in {"VIRTUAL_ENV", "PYTHONPATH"}}
    environment["UV_PYTHON"] = os.path.realpath(sys.executable)
    environment["PATH"] = os.pathsep.join([str(locked_bin), _real_node_directory(), "/usr/bin", "/bin"])

    return subprocess.run(
        ["node", "scripts/format-staged.mjs", *relative_paths],
        cwd=tmp_path,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )


@pytest.mark.parametrize("relative", IGNORED_PATHS)
def test_format_staged_skips_a_path_the_oxfmt_config_ignores(tmp_path: Path, relative: str) -> None:
    """Oxfmt exits 2 when every path it is given is ignored, so a staged path it ignores must still pass the hook."""
    target = tmp_path / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(UNFORMATTED_MARKDOWN, encoding="utf-8")

    completed = _run_format_staged_with_locked_oxfmt(tmp_path, [relative])

    assert completed.returncode == 0, (
        f"format-staged exited {completed.returncode}:\n{completed.stdout}{completed.stderr}"
    )
    assert target.read_text(encoding="utf-8") == UNFORMATTED_MARKDOWN


@pytest.mark.parametrize("relative_paths", [["broken.ts"], ["CHANGELOG.md", "broken.ts"]])
def test_format_staged_still_fails_on_a_formatter_error(tmp_path: Path, relative_paths: list[str]) -> None:
    """Skipping ignored paths must not hide a real formatter failure, alone or in the same run."""
    (tmp_path / "CHANGELOG.md").write_text(UNFORMATTED_MARKDOWN, encoding="utf-8")
    (tmp_path / "broken.ts").write_text(BROKEN_TYPESCRIPT, encoding="utf-8")

    completed = _run_format_staged_with_locked_oxfmt(tmp_path, relative_paths)

    assert completed.returncode != 0, f"a formatter error was hidden:\n{completed.stdout}{completed.stderr}"
    assert "broken.ts" in completed.stdout + completed.stderr

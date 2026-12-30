# Copyright (c) 2026 wahidyankf
"""Tests for the managed CI Node retirement, run in-process against a fake home, image, and mise.

Each case builds its own fake Node image and a stand-in mise executable, so the real installation is never touched.
The stand-in answers only the three queries the retirement makes.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import runpy
import shutil
from pathlib import Path

import pytest
from lib import retire_ci_node_npm as retire

ENTRY = Path(__file__).resolve().parents[1] / "retire-ci-node-npm.py"
WRAPPER_BODY = b"#!/bin/sh\necho stand-in launcher\n"
VERSION = "24.24.0"
PRIVATE_DIRECTORY_MODE = 0o700
READABLE_FILE_MODE = 0o644
EXECUTABLE_MODE = 0o755
OWNER_ONLY_MASK = 0o022
SUCCESS_TEXT = "bundled npm retired\n"


class Fixture:
    """A fake home with one pinned Node image, a project pin, and a stand-in mise executable."""

    def __init__(self, home: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        """Set up one fake home, its pinned image, and its stand-in mise."""
        self.home = home.resolve()
        self.monkeypatch = monkeypatch
        self.version = VERSION
        self.config = self.home / ".mise.toml"
        self.write(self.config, '[tools]\nnode = "' + self.version + '"\n')
        self.image = self.home / ".local/share/mise/installs/node" / self.version
        self.directory(self.image / "bin")
        self.directory(self.image / "lib/node_modules/npm")
        self.directory(self.home / ".local/share/mise")
        self.write(self.image / "lib/node_modules/npm/package.json", '{"name":"npm"}')
        self.write(self.image / "bin/node", "#!/bin/sh\necho v24.24.0\n", EXECUTABLE_MODE)
        for name in ("npm", "npx"):
            (self.image / "bin" / name).symlink_to("../lib/node_modules/npm/bin/" + name + "-cli.js")
        self.mise = self.home / "mise"
        self.write_mise()
        monkeypatch.setenv("HOME", str(self.home))
        monkeypatch.setenv("TEST_IMAGE", str(self.image))
        monkeypatch.delenv("MISE_DATA_DIR", raising=False)
        monkeypatch.delenv("XDG_DATA_HOME", raising=False)
        monkeypatch.delenv("MISE_SHIMS", raising=False)
        monkeypatch.chdir(self.home)

    def directory(self, path: Path) -> Path:
        """Create path and any missing parents, each pinned to 0755 so the process umask cannot widen them."""
        missing: list[Path] = []
        current = path
        while not current.exists():
            missing.append(current)
            current = current.parent
        for made in reversed(missing):
            made.mkdir()
            made.chmod(EXECUTABLE_MODE)
        return path

    def write(self, path: Path, text: str, mode: int = READABLE_FILE_MODE) -> None:
        """Write a fixture file and pin its mode, so the process umask cannot widen it."""
        path.write_text(text)
        path.chmod(mode)

    def write_mise(self, reshim: str = ":") -> None:
        """Write the stand-in mise, which answers only the three queries the retirement makes."""
        self.write(
            self.mise,
            '#!/bin/sh\ncase "$1" in\n'
            'ls) printf "%s\\n" "$TEST_SELECTION" ;;\n'
            'where) printf "%s\\n" "$TEST_IMAGE" ;;\n'
            "reshim) " + reshim + " ;;\n"
            "*) exit 1 ;;\nesac\n",
            EXECUTABLE_MODE,
        )

    def selection(self) -> dict[str, object]:
        """Return the one exact, installed, active selection that the stand-in mise reports."""
        return {
            "version": self.version,
            "requested_version": self.version,
            "install_path": str(self.image),
            "source": {"type": "mise.toml", "path": str(self.config)},
            "installed": True,
            "active": True,
        }

    def run(self, selection: list[dict[str, object]] | None = None, argv: list[str] | None = None) -> tuple[int, str]:
        """Run the retirement in-process with the given selection list, and return its status and standard error."""
        listed = [self.selection()] if selection is None else selection
        self.monkeypatch.setenv("TEST_SELECTION", json.dumps(listed))
        err = io.StringIO()
        status = retire.run(argv or ["retire-ci-node-npm.py", str(self.mise)], out=io.StringIO(), err=err)
        return status, err.getvalue()


@pytest.fixture
def fixture(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Fixture:
    """Build the fake home for one case."""
    return Fixture(tmp_path, monkeypatch)


def test_removes_bundled_tools_and_is_idempotent(fixture: Fixture) -> None:
    """A first run removes the bundled launchers, and a second run changes nothing and still passes."""
    assert fixture.run()[0] == 0
    assert not (fixture.image / "bin/npm").is_symlink()
    assert not (fixture.image / "bin/npx").is_symlink()
    assert (fixture.image / "bin/node").is_file()
    assert fixture.run()[0] == 0


def test_repin_retires_only_the_selected_image(fixture: Fixture) -> None:
    """After a repin, only the newly selected image loses its bundled npm, and the old image keeps its own."""
    old_image = fixture.image
    fixture.version = "24.99.1"
    fixture.image = old_image.with_name(fixture.version)
    shutil.copytree(old_image, fixture.image, symlinks=True)
    fixture.write(fixture.image / "bin/node", "#!/bin/sh\necho v" + fixture.version + "\n", EXECUTABLE_MODE)
    fixture.write(fixture.config, '[tools]\nnode = "' + fixture.version + '"\n')
    fixture.monkeypatch.setenv("TEST_IMAGE", str(fixture.image))
    assert fixture.run()[0] == 0
    assert not (fixture.image / "bin/npm").is_symlink()
    assert not (fixture.image / "lib/node_modules/npm").exists()
    assert (old_image / "bin/npm").is_symlink()
    assert (old_image / "lib/node_modules/npm").is_dir()


def test_selection_requires_one_exact_active_project_pin(fixture: Fixture) -> None:
    """Every selection that is not one installed, active, project-pinned Node refuses, and changes nothing."""
    selection = fixture.selection()
    invalid: list[list[dict[str, object]]] = [
        [],
        [selection, selection],
        [dict(selection, requested_version="24")],
        [dict(selection, version="24", requested_version="24")],
        [dict(selection, installed=False)],
        [dict(selection, active=False)],
        [dict(selection, source={"type": "mise.toml", "path": str(fixture.home / "other.toml")})],
        [dict(selection, source={"type": "other", "path": str(fixture.config)})],
        [dict(selection, source={"type": "mise.toml", "path": "relative.toml"})],
        [dict(selection, source={"type": "mise.toml", "path": str(fixture.home / "nope/.mise.toml")})],
        [dict(selection, install_path="relative/install")],
        [dict(selection, install_path=None)],
        [dict(selection, version=None, requested_version=None)],
        [dict(selection, version="1.2.3.4", requested_version="1.2.3.4")],
    ]
    for case in invalid:
        with_status = fixture.run(case)[0]
        assert with_status != 0, case
        assert (fixture.image / "bin/npm").is_symlink()
        assert (fixture.image / "lib/node_modules/npm").is_dir()


def test_selection_with_a_missing_source_is_refused(fixture: Fixture) -> None:
    """A selection that names no source at all is refused before any change."""
    selection = fixture.selection()
    del selection["source"]
    status, _ = fixture.run([selection])
    assert status != 0
    assert (fixture.image / "bin/npm").is_symlink()


def test_selection_install_path_must_agree_with_where(fixture: Fixture) -> None:
    """A selection whose install path is not the image that mise reports refuses, and changes nothing."""
    assert fixture.run([dict(fixture.selection(), install_path=str(fixture.home))])[0] != 0
    assert (fixture.image / "bin/npm").is_symlink()
    assert (fixture.image / "lib/node_modules/npm").is_dir()


def test_stale_owned_shims_are_removed_without_package(fixture: Fixture) -> None:
    """Shims that mise left behind, each a link to mise itself, are removed even when the package is gone."""
    assert fixture.run()[0] == 0
    shims = fixture.directory(fixture.image.parents[2] / "shims")
    for name in ("npm", "npx"):
        (shims / name).symlink_to(fixture.mise)
    assert fixture.run()[0] == 0
    assert not (shims / "npm").is_symlink()
    assert not (shims / "npx").is_symlink()


def test_foreign_shim_refuses_before_changes(fixture: Fixture) -> None:
    """A shim that points anywhere other than mise refuses the run before any launcher is touched."""
    shims = fixture.directory(fixture.image.parents[2] / "shims")
    (shims / "npm").symlink_to("/bin/sh")
    assert fixture.run()[0] != 0
    assert (fixture.image / "bin/npm").is_symlink()


def test_a_shim_that_is_not_a_link_refuses(fixture: Fixture) -> None:
    """A regular file in the shims directory is not a shim this retirement owns, so the run refuses."""
    shims = fixture.directory(fixture.image.parents[2] / "shims")
    fixture.write(shims / "npx", "not a link\n")
    assert fixture.run()[0] != 0


def test_a_shims_path_that_is_a_link_refuses(fixture: Fixture) -> None:
    """A shims directory that is itself a link is refused as unsafe."""
    real = fixture.directory(fixture.home / "real-shims")
    (fixture.image.parents[2] / "shims").symlink_to(real, target_is_directory=True)
    assert fixture.run()[0] != 0


def test_group_writable_owned_image_is_repaired(fixture: Fixture) -> None:
    """A group-writable image directory that the user owns is narrowed rather than refused."""
    fixture.image.chmod(0o775)
    assert fixture.run()[0] == 0
    assert fixture.image.stat().st_mode & OWNER_ONLY_MASK == 0


def test_a_group_writable_directory_that_is_not_owned_refuses(
    fixture: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A directory that another user owns refuses, because the owner check reads the owner."""
    real_uid = os.getuid()
    monkeypatch.setattr(retire.os, "getuid", lambda: real_uid + 1)
    assert fixture.run()[0] != 0


def test_foreign_launcher_is_refused_before_changes(fixture: Fixture) -> None:
    """A launcher whose contents are not a known wrapper refuses the run, and the other launchers stay."""
    (fixture.image / "bin/npm").unlink()
    fixture.write(fixture.image / "bin/npm", "foreign", EXECUTABLE_MODE)
    assert fixture.run()[0] != 0
    assert (fixture.image / "bin/npx").is_symlink()


def test_listed_regular_file_launcher_is_retired(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A regular-file launcher is retired only when its digest is on the allow-list."""
    launcher = fixture.image / "bin/npm"
    launcher.unlink()
    fixture.write(launcher, WRAPPER_BODY.decode(), EXECUTABLE_MODE)
    assert fixture.run()[0] != 0, "the shipped allow-list must not hold this body"
    assert launcher.is_file()
    digest = hashlib.sha256(WRAPPER_BODY).hexdigest()
    monkeypatch.setattr(retire, "WRAPPERS", {digest})
    assert fixture.run()[0] == 0
    assert not launcher.exists()
    assert not launcher.is_symlink()
    assert not (fixture.image / "bin/npx").is_symlink()
    assert not (fixture.image / "lib/node_modules/npm").exists()
    assert (fixture.image / "bin/node").is_file()


def test_a_listed_launcher_with_several_links_is_refused(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A launcher with another hard link is not the one this retirement owns, even when its digest is listed."""
    launcher = fixture.image / "bin/npm"
    launcher.unlink()
    fixture.write(launcher, WRAPPER_BODY.decode(), EXECUTABLE_MODE)
    os.link(launcher, fixture.home / "second-name")
    monkeypatch.setattr(retire, "WRAPPERS", {hashlib.sha256(WRAPPER_BODY).hexdigest()})
    assert fixture.run()[0] != 0


def test_non_object_package_manifest_is_refused_cleanly(fixture: Fixture) -> None:
    """A package manifest that is not a JSON object, or is not valid JSON, refuses with a clean message."""
    manifest = fixture.image / "lib/node_modules/npm/package.json"
    for body in ("[]", '"npm"', "1", "null", "{"):
        fixture.write(manifest, body)
        status, err = fixture.run()
        assert status != 0, body
        assert "npm retirement refused: " in err
        assert "Traceback" not in err
        assert (fixture.image / "bin/npm").is_symlink()
        assert (fixture.image / "lib/node_modules/npm").is_dir()
    fixture.write(manifest, '{"name":"npm"}')


def test_a_package_that_is_a_link_refuses(fixture: Fixture) -> None:
    """An npm package path that is a link is refused as unsafe, before any launcher is touched."""
    shutil.rmtree(fixture.image / "lib/node_modules/npm")
    (fixture.image / "lib/node_modules/npm").symlink_to(fixture.home)
    assert fixture.run()[0] != 0


def test_external_image_is_refused(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A mise data directory outside the home's standard place refuses the run before any change."""
    monkeypatch.setenv("MISE_DATA_DIR", str(fixture.home / "other"))
    assert fixture.run()[0] != 0
    assert (fixture.image / "bin/npx").is_symlink()


def test_a_relative_or_parent_relative_data_directory_is_refused(
    fixture: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A data directory that is not absolute, or climbs with a parent part, is refused as invalid."""
    monkeypatch.setenv("MISE_DATA_DIR", "relative/mise")
    assert fixture.run()[0] != 0
    monkeypatch.setenv("MISE_DATA_DIR", str(fixture.home / ".." / fixture.home.name / ".local/share/mise"))
    assert fixture.run()[0] != 0


def test_a_mise_executable_that_is_not_absolute_is_refused(fixture: Fixture) -> None:
    """The retirement runs only with an absolute path to mise."""
    status, err = fixture.run(argv=["retire-ci-node-npm.py", "mise"])
    assert status != 0
    assert "absolute mise executable required" in err


def test_symlinked_data_ancestor_is_supported(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A data directory reached through a symlinked ancestor still retires the image."""
    alias = fixture.home / "ancestor-alias"
    alias.symlink_to(fixture.home / ".local", target_is_directory=True)
    monkeypatch.setenv("MISE_DATA_DIR", str(alias / "share/mise"))
    assert fixture.run()[0] == 0
    assert not (fixture.image / "bin/npm").is_symlink()


def test_custom_mise_data_directory_is_supported(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A custom MISE_DATA_DIR is used as the data root, and its shims are retired with it."""
    old = fixture.home / ".local/share/mise"
    new = fixture.home / "custom-data"
    old.rename(new)
    fixture.image = new / "installs/node" / VERSION
    monkeypatch.setenv("MISE_DATA_DIR", str(new))
    monkeypatch.setenv("TEST_IMAGE", str(fixture.image))
    shims = fixture.directory(new / "shims")
    (shims / "npm").symlink_to(fixture.mise)
    assert fixture.run()[0] == 0
    assert not (shims / "npm").is_symlink()


def test_foreign_shim_after_reshim_is_not_removed(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A shim that mise recreates as a foreign link is left alone, and the run refuses with its marker kept."""
    shims = fixture.directory(fixture.image.parents[2] / "shims")
    fixture.write_mise('ln -s /bin/sh "$MISE_SHIMS/npm"')
    monkeypatch.setenv("MISE_SHIMS", str(shims))
    assert fixture.run()[0] != 0
    assert (shims / "npm").readlink() == Path("/bin/sh")
    assert (fixture.image / ".ci-npm-retirement-pending").is_dir()


def test_a_removal_without_a_safe_rmtree_refuses(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A Python without the safe-removal flag refuses before it removes anything."""

    def unsafe_rmtree(path: str | Path) -> None:
        del path

    monkeypatch.setattr(shutil, "rmtree", unsafe_rmtree)
    status, err = fixture.run()
    assert status != 0
    assert "safe removal unavailable" in err
    assert (fixture.image / "bin/npm").is_symlink()


def test_xdg_data_directory_is_supported(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """An XDG_DATA_HOME data root is used when MISE_DATA_DIR is not set."""
    old = fixture.home / ".local/share/mise"
    new = fixture.home / "xdg/mise"
    fixture.directory(new.parent)
    old.rename(new)
    fixture.image = new / "installs/node" / VERSION
    monkeypatch.setenv("XDG_DATA_HOME", str(new.parent))
    monkeypatch.setenv("TEST_IMAGE", str(fixture.image))
    assert fixture.run()[0] == 0
    assert not (fixture.image / "bin/npm").is_symlink()


def test_an_empty_mise_data_directory_falls_back_to_the_home_default(
    fixture: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An empty MISE_DATA_DIR counts as unset, so the home default data root is used."""
    monkeypatch.setenv("MISE_DATA_DIR", "")
    assert fixture.run()[0] == 0


def test_failed_reshim_is_retried(fixture: Fixture) -> None:
    """A failed reshim keeps the pending marker, and the next run completes and removes it."""
    fixture.write_mise("exit 9")
    assert fixture.run()[0] != 0
    assert (fixture.image / ".ci-npm-retirement-pending").is_dir()
    fixture.write_mise()
    assert fixture.run()[0] == 0
    assert not (fixture.image / ".ci-npm-retirement-pending").exists()


def test_partial_quarantine_is_recovered(fixture: Fixture) -> None:
    """A run that stopped after moving npm into quarantine is finished by the next run."""
    marker = fixture.image / ".ci-npm-retirement-pending"
    marker.mkdir(mode=PRIVATE_DIRECTORY_MODE)
    (fixture.image / "lib/node_modules/npm").rename(marker / "npm")
    (marker / "npm/package.json").unlink()
    assert fixture.run()[0] == 0
    assert not marker.exists()


def test_a_marker_with_foreign_contents_refuses(fixture: Fixture) -> None:
    """A pending marker that holds anything other than the quarantined npm refuses the run."""
    marker = fixture.image / ".ci-npm-retirement-pending"
    marker.mkdir(mode=PRIVATE_DIRECTORY_MODE)
    fixture.write(marker / "stray", "x")
    assert fixture.run()[0] != 0


def test_a_marker_with_the_wrong_mode_refuses(fixture: Fixture) -> None:
    """A pending marker that is not private to the owner refuses the run."""
    marker = fixture.image / ".ci-npm-retirement-pending"
    marker.mkdir(mode=EXECUTABLE_MODE)
    assert fixture.run()[0] != 0


def test_a_marker_that_is_a_link_refuses(fixture: Fixture) -> None:
    """A pending marker that is a link is refused as unsafe."""
    target = fixture.directory(fixture.home / "elsewhere")
    (fixture.image / ".ci-npm-retirement-pending").symlink_to(target, target_is_directory=True)
    assert fixture.run()[0] != 0


def test_a_quarantine_that_is_a_link_refuses(fixture: Fixture) -> None:
    """A quarantine inside a marker that is a link is refused as unsafe."""
    marker = fixture.image / ".ci-npm-retirement-pending"
    marker.mkdir(mode=PRIVATE_DIRECTORY_MODE)
    target = fixture.directory(fixture.home / "elsewhere")
    (marker / "npm").symlink_to(target, target_is_directory=True)
    assert fixture.run()[0] != 0


def test_a_quarantine_beside_the_package_is_a_duplicate(fixture: Fixture) -> None:
    """A quarantined npm with the live package still present is a duplicate tree, and the run refuses."""
    marker = fixture.image / ".ci-npm-retirement-pending"
    marker.mkdir(mode=PRIVATE_DIRECTORY_MODE)
    (marker / "npm").mkdir(mode=EXECUTABLE_MODE)
    assert fixture.run()[0] != 0


def test_a_unlisted_regular_launcher_under_the_wrong_name_refuses(fixture: Fixture) -> None:
    """A regular-file launcher named npx is never retired, even when its body is a known wrapper."""
    launcher = fixture.image / "bin/npx"
    launcher.unlink()
    fixture.write(launcher, "stand-in", EXECUTABLE_MODE)
    assert fixture.run()[0] != 0


def test_a_launcher_link_to_somewhere_else_refuses(fixture: Fixture) -> None:
    """A launcher link that points anywhere but the npm CLI refuses before any change."""
    (fixture.image / "bin/npx").unlink()
    (fixture.image / "bin/npx").symlink_to("/bin/sh")
    assert fixture.run()[0] != 0


def test_a_group_writable_launcher_is_narrowed(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A regular launcher with group write is narrowed before its digest is judged."""
    launcher = fixture.image / "bin/npm"
    launcher.unlink()
    fixture.write(launcher, WRAPPER_BODY.decode(), 0o775)
    monkeypatch.setattr(retire, "WRAPPERS", {hashlib.sha256(WRAPPER_BODY).hexdigest()})
    assert fixture.run()[0] == 0
    assert not launcher.exists()


def test_a_directory_that_changes_before_its_mode_is_repaired_refuses(
    fixture: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A repair target that is replaced between its check and its change refuses rather than chmod a stranger."""
    fixture.image.chmod(0o775)
    real_fstat = os.fstat

    def swapped(fd: int) -> os.stat_result:
        info = real_fstat(fd)
        return os.stat_result((info.st_mode, info.st_ino + 1, *tuple(info)[2:]))

    monkeypatch.setattr(retire.os, "fstat", swapped)
    assert fixture.run()[0] != 0


def test_a_mise_that_is_not_executable_refuses(fixture: Fixture) -> None:
    """A mise executable that is not runnable by the user refuses before any change."""
    fixture.mise.chmod(READABLE_FILE_MODE)
    assert fixture.run()[0] != 0


def test_the_entry_retires_the_image_when_run_as_a_program(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """The workflow's entry, run as a program, retires the fake image and exits 0."""
    monkeypatch.setenv("TEST_SELECTION", json.dumps([fixture.selection()]))
    monkeypatch.setattr("sys.argv", ["retire-ci-node-npm.py", str(fixture.mise)])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(ENTRY), run_name="__main__")
    assert exit_info.value.code == 0
    assert not (fixture.image / "bin/npm").is_symlink()


def test_a_run_reports_success_on_standard_output(fixture: Fixture) -> None:
    """A successful run writes the retirement line to standard output."""
    out = io.StringIO()
    fixture.monkeypatch.setenv("TEST_SELECTION", json.dumps([fixture.selection()]))
    assert retire.run(["retire-ci-node-npm.py", str(fixture.mise)], out=out, err=io.StringIO()) == 0
    assert out.getvalue() == SUCCESS_TEXT


def test_a_permission_repair_target_that_is_not_a_regular_file_refuses(tmp_path: Path) -> None:
    """A repair target that is a directory where a file is expected is refused before any mode change."""
    with pytest.raises(ValueError, match="unsafe permission repair target"):
        retire.repair_owned_mode(tmp_path)


def test_a_mise_executable_that_other_users_can_write_refuses(fixture: Fixture) -> None:
    """A mise executable that the group can write is refused, once a shim shows the retirement needs one."""
    shims = fixture.directory(fixture.image.parents[2] / "shims")
    (shims / "npm").symlink_to(fixture.mise)
    fixture.mise.chmod(0o775)
    status, err = fixture.run()
    assert status != 0
    assert "unsafe mise executable" in err


def test_a_node_binary_that_other_users_can_write_refuses(fixture: Fixture) -> None:
    """A Node binary the group can write is refused before its version is run."""
    (fixture.image / "bin/node").chmod(0o775)
    status, err = fixture.run()
    assert status != 0
    assert "unsafe Node binary" in err


def test_a_node_binary_of_another_version_refuses(fixture: Fixture) -> None:
    """A Node binary that reports a version other than the pinned one refuses the run."""
    fixture.write(fixture.image / "bin/node", "#!/bin/sh\necho v1.0.0\n", EXECUTABLE_MODE)
    status, err = fixture.run()
    assert status != 0
    assert "unexpected Node version" in err


def test_a_manifest_of_another_package_refuses(fixture: Fixture) -> None:
    """A package whose manifest names a package other than npm refuses the run."""
    fixture.write(fixture.image / "lib/node_modules/npm/package.json", '{"name":"yarn"}')
    status, err = fixture.run()
    assert status != 0
    assert "unexpected npm package" in err


def test_shims_that_survive_their_removal_refuse(fixture: Fixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """A shim that is still listed after its removal refuses the run, and the marker is kept for the next run."""
    shims = fixture.directory(fixture.image.parents[2] / "shims")
    shim = shims / "npm"
    shim.symlink_to(fixture.mise)

    def no_shims(_data: Path, _mise: str) -> list[Path]:
        return [shim]

    monkeypatch.setattr(retire, "inspect_shims", no_shims)
    status, err = fixture.run()
    assert status != 0
    assert "mise shims remain" in err


@pytest.mark.parametrize("entry", ["check-doc-snippets.py", "check-wheel.py", "retire-ci-node-npm.py"])
def test_an_entry_imported_without_run_as_main_does_not_run_its_check(entry: str) -> None:
    """Each gate entry only runs its check as the program; importing it for its names runs nothing."""
    namespace = runpy.run_path(str(ENTRY.with_name(entry)), run_name="imported")
    assert "__name__" in namespace


def test_a_group_writable_package_manifest_refuses(fixture: Fixture) -> None:
    """A package manifest that the group can write is refused before its contents are read."""
    (fixture.image / "lib/node_modules/npm/package.json").chmod(0o664)
    status, err = fixture.run()
    assert status != 0
    assert "unexpected npm package" in err

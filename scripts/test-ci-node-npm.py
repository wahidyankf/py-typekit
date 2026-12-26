# Copyright (c) 2026 wahidyankf
"""Tests for the managed CI Node retirement helper, run only against a fake home, image, and mise."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("retire-ci-node-npm.py")
WRAPPER_BODY = b"#!/bin/sh\necho stand-in launcher\n"


class Retirement(unittest.TestCase):
    """Each case builds its own fake Node image and mise, so the real installation is never touched."""

    def setUp(self) -> None:
        """Build a fake home with one Node image, a project pin, and a stand-in mise executable."""
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name).resolve()
        self.version = "24.24.0"
        self.config = self.home / ".mise.toml"
        self.write(self.config, '[tools]\nnode = "' + self.version + '"\n')
        self.image = self.home / ".local/share/mise/installs/node" / self.version
        self.directory(self.image / "bin")
        self.directory(self.image / "lib/node_modules/npm")
        self.directory(self.home / ".local/share/mise")
        self.write(self.image / "lib/node_modules/npm/package.json", '{"name":"npm"}')
        self.write(self.image / "bin/node", "#!/bin/sh\necho v24.24.0\n", 0o755)
        for name in ("npm", "npx"):
            (self.image / "bin" / name).symlink_to("../lib/node_modules/npm/bin/" + name + "-cli.js")
        self.mise = self.home / "mise"
        self.write_mise()
        self.env = dict(os.environ, HOME=str(self.home), TEST_IMAGE=str(self.image), PATH="/usr/bin:/bin")
        self.env.pop("MISE_DATA_DIR", None)
        self.env.pop("XDG_DATA_HOME", None)

    def directory(self, path: Path) -> Path:
        """Create path and any missing parents, each pinned to 0755 so the process umask cannot widen them."""
        missing: list[Path] = []
        current = path
        while not current.exists():
            missing.append(current)
            current = current.parent
        for made in reversed(missing):
            made.mkdir()
            made.chmod(0o755)
        return path

    def write(self, path: Path, text: str, mode: int = 0o644) -> None:
        """Write a fixture file and pin its mode, so the process umask cannot widen it."""
        path.write_text(text)
        path.chmod(mode)

    def write_mise(self, reshim: str = ":") -> None:
        """Write the stand-in mise, which answers only the three queries the helper makes."""
        self.write(
            self.mise,
            '#!/bin/sh\ncase "$1" in\n'
            'ls) printf "%s\\n" "$TEST_SELECTION" ;;\n'
            'where) printf "%s\\n" "$TEST_IMAGE" ;;\n'
            "reshim) " + reshim + " ;;\n"
            "*) exit 1 ;;\nesac\n",
            0o755,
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

    def run_script(
        self, selection: list[dict[str, object]] | None = None, script: Path = SCRIPT
    ) -> subprocess.CompletedProcess[str]:
        """Run the helper against the stand-in mise with the given selection list."""
        listed = [self.selection()] if selection is None else selection
        env = dict(self.env, TEST_SELECTION=json.dumps(listed))
        return subprocess.run(
            ["python3", "-I", "-B", str(script), str(self.mise)],
            cwd=self.home,
            env=env,
            capture_output=True,
            check=False,
            text=True,
        )

    def script_allowing(self, *digests: str) -> Path:
        """Return a copy of the helper whose launcher allow-list holds only the given digests."""
        text = SCRIPT.read_text()
        start = text.index("WRAPPERS = {")
        end = text.index("\n}\n", start) + 3
        allowed = "".join('    "' + digest + '",\n' for digest in digests)
        path = self.home / "retire-with-allow-list.py"
        path.write_text(text[:start] + "WRAPPERS = {\n" + allowed + "}\n" + text[end:])
        return path

    def test_removes_bundled_tools_and_is_idempotent(self) -> None:
        """A first run removes the bundled launchers, and a second run changes nothing and still passes."""
        assert self.run_script().returncode == 0
        assert not (self.image / "bin/npm").is_symlink()
        assert not (self.image / "bin/npx").is_symlink()
        assert (self.image / "bin/node").is_file()
        assert self.run_script().returncode == 0

    def test_repin_retires_only_the_selected_image(self) -> None:
        """After a repin, only the newly selected image loses its bundled npm, and the old image keeps its own."""
        old_image = self.image
        self.version = "24.99.1"
        self.image = old_image.with_name(self.version)
        shutil.copytree(old_image, self.image, symlinks=True)
        self.write(self.image / "bin/node", "#!/bin/sh\necho v" + self.version + "\n", 0o755)
        self.write(self.config, '[tools]\nnode = "' + self.version + '"\n')
        self.env["TEST_IMAGE"] = str(self.image)
        assert self.run_script().returncode == 0
        assert not (self.image / "bin/npm").is_symlink()
        assert not (self.image / "lib/node_modules/npm").exists()
        assert (old_image / "bin/npm").is_symlink()
        assert (old_image / "lib/node_modules/npm").is_dir()

    def test_selection_requires_one_exact_active_project_pin(self) -> None:
        """Every selection that is not one installed, active, project-pinned Node refuses, and changes nothing."""
        selection = self.selection()
        invalid: list[list[dict[str, object]]] = [
            [],
            [selection, selection],
            [dict(selection, requested_version="24")],
            [dict(selection, version="24", requested_version="24")],
            [dict(selection, installed=False)],
            [dict(selection, active=False)],
            [dict(selection, source={"type": "mise.toml", "path": str(self.home / "other.toml")})],
        ]
        for case in invalid:
            with self.subTest(selection=case):
                assert self.run_script(case).returncode != 0
                assert (self.image / "bin/npm").is_symlink()
                assert (self.image / "lib/node_modules/npm").is_dir()

    def test_selection_install_path_must_agree_with_where(self) -> None:
        """A selection whose install path is not the image that mise reports refuses, and changes nothing."""
        assert self.run_script([dict(self.selection(), install_path=str(self.home))]).returncode != 0
        assert (self.image / "bin/npm").is_symlink()
        assert (self.image / "lib/node_modules/npm").is_dir()

    def test_stale_owned_shims_are_removed_without_package(self) -> None:
        """Shims that mise left behind, each a link to mise itself, are removed even when the package is gone."""
        assert self.run_script().returncode == 0
        shims = self.directory(self.image.parents[2] / "shims")
        for name in ("npm", "npx"):
            (shims / name).symlink_to(self.mise)
        assert self.run_script().returncode == 0
        assert not (shims / "npm").is_symlink()
        assert not (shims / "npx").is_symlink()

    def test_foreign_shim_refuses_before_changes(self) -> None:
        """A shim that points anywhere other than mise refuses the run before any launcher is touched."""
        shims = self.directory(self.image.parents[2] / "shims")
        (shims / "npm").symlink_to("/bin/sh")
        assert self.run_script().returncode != 0
        assert (self.image / "bin/npm").is_symlink()

    def test_group_writable_owned_image_is_repaired(self) -> None:
        """A group-writable image directory that the user owns is narrowed rather than refused."""
        self.image.chmod(0o775)
        assert self.run_script().returncode == 0
        assert self.image.stat().st_mode & 0o022 == 0

    def test_foreign_launcher_is_refused_before_changes(self) -> None:
        """A launcher whose contents are not a known wrapper refuses the run, and the other launchers stay."""
        (self.image / "bin/npm").unlink()
        self.write(self.image / "bin/npm", "foreign", 0o755)
        assert self.run_script().returncode != 0
        assert (self.image / "bin/npx").is_symlink()

    def test_listed_regular_file_launcher_is_retired(self) -> None:
        """A regular-file launcher is retired only when its digest is on the allow-list."""
        launcher = self.image / "bin/npm"
        launcher.unlink()
        self.write(launcher, WRAPPER_BODY.decode(), 0o755)
        digest = hashlib.sha256(WRAPPER_BODY).hexdigest()
        assert self.run_script().returncode != 0, "the shipped allow-list must not hold this body"
        assert launcher.is_file()
        result = self.run_script(script=self.script_allowing(digest))
        assert result.returncode == 0, result.stderr
        assert not launcher.exists()
        assert not launcher.is_symlink()
        assert not (self.image / "bin/npx").is_symlink()
        assert not (self.image / "lib/node_modules/npm").exists()
        assert (self.image / "bin/node").is_file()

    def test_non_object_package_manifest_is_refused_cleanly(self) -> None:
        """A package manifest that is not a JSON object, or is not valid JSON, refuses with a clean message."""
        manifest = self.image / "lib/node_modules/npm/package.json"
        for body in ("[]", '"npm"', "1", "null", "{"):
            with self.subTest(body=body):
                self.write(manifest, body)
                result = self.run_script()
                assert result.returncode != 0
                assert "npm retirement refused: " in result.stderr
                assert "Traceback" not in result.stderr
                assert (self.image / "bin/npm").is_symlink()
                assert (self.image / "lib/node_modules/npm").is_dir()
        self.write(manifest, '{"name":"npm"}')

    def test_external_image_is_refused(self) -> None:
        """A mise data directory outside the home's standard place refuses the run before any change."""
        self.env["MISE_DATA_DIR"] = str(self.home / "other")
        assert self.run_script().returncode != 0
        assert (self.image / "bin/npx").is_symlink()

    def test_symlinked_data_ancestor_is_supported(self) -> None:
        """A data directory reached through a symlinked ancestor still retires the image."""
        alias = self.home / "ancestor-alias"
        alias.symlink_to(self.home / ".local", target_is_directory=True)
        self.env["MISE_DATA_DIR"] = str(alias / "share/mise")
        assert self.run_script().returncode == 0
        assert not (self.image / "bin/npm").is_symlink()

    def test_custom_mise_data_directory_is_supported(self) -> None:
        """A custom MISE_DATA_DIR is used as the data root, and its shims are retired with it."""
        old = self.home / ".local/share/mise"
        new = self.home / "custom-data"
        old.rename(new)
        self.image = new / "installs/node/24.24.0"
        self.env.update(MISE_DATA_DIR=str(new), TEST_IMAGE=str(self.image))
        shims = self.directory(new / "shims")
        (shims / "npm").symlink_to(self.mise)
        assert self.run_script().returncode == 0
        assert not (shims / "npm").is_symlink()

    def test_foreign_shim_after_reshim_is_not_removed(self) -> None:
        """A shim that mise recreates as a foreign link is left alone, and the run refuses with its marker kept."""
        shims = self.directory(self.image.parents[2] / "shims")
        self.write_mise('ln -s /bin/sh "$MISE_SHIMS/npm"')
        self.env["MISE_SHIMS"] = str(shims)
        assert self.run_script().returncode != 0
        assert (shims / "npm").readlink() == Path("/bin/sh")
        assert (self.image / ".ci-npm-retirement-pending").is_dir()

    def test_xdg_data_directory_is_supported(self) -> None:
        """An XDG_DATA_HOME data root is used when MISE_DATA_DIR is not set."""
        old = self.home / ".local/share/mise"
        new = self.home / "xdg/mise"
        self.directory(new.parent)
        old.rename(new)
        self.image = new / "installs/node/24.24.0"
        self.env.update(XDG_DATA_HOME=str(new.parent), TEST_IMAGE=str(self.image))
        assert self.run_script().returncode == 0
        assert not (self.image / "bin/npm").is_symlink()

    def test_failed_reshim_is_retried(self) -> None:
        """A failed reshim keeps the pending marker, and the next run completes and removes it."""
        self.write_mise("exit 9")
        assert self.run_script().returncode != 0
        assert (self.image / ".ci-npm-retirement-pending").is_dir()
        self.write_mise()
        assert self.run_script().returncode == 0
        assert not (self.image / ".ci-npm-retirement-pending").exists()

    def test_partial_quarantine_is_recovered(self) -> None:
        """A run that stopped after moving npm into quarantine is finished by the next run."""
        marker = self.image / ".ci-npm-retirement-pending"
        marker.mkdir(mode=0o700)
        (self.image / "lib/node_modules/npm").rename(marker / "npm")
        (marker / "npm/package.json").unlink()
        assert self.run_script().returncode == 0
        assert not marker.exists()


if __name__ == "__main__":
    unittest.main()

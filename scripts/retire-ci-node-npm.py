"""Retire the bundled npm from the selected mise-managed CI Node image."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from typing import cast

WRAPPERS = {
    "b5b9e4ea55578d78472243a8c65cf0d27264a226d4596ea7203379b42a167192",
    "0a6f43cb58b81269aad0d3eff77f68b5d06ea7c241c199a63bee8b0dd337effc",
}


def object_mapping(value: object) -> dict[str, object] | None:
    """Return a JSON object as a mapping, and None for any other JSON value."""
    if isinstance(value, dict):
        return cast("dict[str, object]", value)
    return None


def selected_node(mise: str) -> tuple[str, Path]:
    """Return the version and install path of the one active Node selection that the project pins."""
    listed: object = json.loads(subprocess.check_output([mise, "ls", "--current", "--json", "node"], text=True))
    records = cast("list[object]", listed) if isinstance(listed, list) else []
    record = object_mapping(records[0]) if len(records) == 1 else None
    if record is None:
        raise ValueError("one active Node selection required")
    version = record.get("version")
    if (
        not isinstance(version, str)
        or not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version)
        or record.get("requested_version") != version
        or record.get("installed") is not True
        or record.get("active") is not True
    ):
        raise ValueError("exact installed Node selection required")
    source = object_mapping(record.get("source"))
    source_text = source.get("path") if source is not None and source.get("type") == "mise.toml" else None
    if not isinstance(source_text, str):
        raise ValueError("project mise configuration required")
    source_path = Path(source_text)
    if not source_path.is_absolute() or source_path.resolve() != (Path.cwd() / ".mise.toml").resolve(strict=True):
        raise ValueError("unexpected Node selection source")
    install_text = record.get("install_path")
    if not isinstance(install_text, str) or not Path(install_text).is_absolute():
        raise ValueError("unexpected Node install path")
    return version, Path(install_text)


def owned_directory(path: Path) -> None:
    """Refuse a directory that is a link, is not owned by this user, or is writable by others."""
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise ValueError("unsafe directory")


def repair_owned_mode(path: Path, directory: bool = False) -> None:
    """Remove group and other write permission from an owned file or directory, without following a link."""
    info = path.lstat()
    valid_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not valid_type or info.st_uid != os.getuid() or (not directory and info.st_nlink != 1):
        raise ValueError("unsafe permission repair target")
    if not info.st_mode & 0o022:
        return
    flags = os.O_RDONLY | os.O_NOFOLLOW | (os.O_DIRECTORY if directory else 0)
    fd = os.open(path, flags)
    try:
        current = os.fstat(fd)
        if (current.st_dev, current.st_ino, current.st_mode, current.st_uid) != (
            info.st_dev,
            info.st_ino,
            info.st_mode,
            info.st_uid,
        ):
            raise ValueError("permission repair target changed")
        os.fchmod(fd, stat.S_IMODE(info.st_mode) & ~0o022)
    finally:
        os.close(fd)


def inspect_shims(data: Path, mise: str) -> list[Path]:
    """Return the npm and npx shims that mise left behind, each proven to be a link to the mise executable."""
    root = data / "shims"
    if root.is_symlink():
        raise ValueError("unsafe shims directory")
    if not root.exists():
        return []
    owned_directory(root)
    executable = Path(mise).resolve(strict=True)
    info = executable.stat()
    if (
        not stat.S_ISREG(info.st_mode)
        or info.st_uid not in (0, os.getuid())
        or info.st_mode & 0o022
        or not os.access(executable, os.X_OK)
    ):
        raise ValueError("unsafe mise executable")
    found: list[Path] = []
    for name in ("npm", "npx"):
        path = root / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISLNK(info.st_mode) or info.st_uid != os.getuid() or path.resolve(strict=True) != executable:
            raise ValueError("unexpected mise shim")
        found.append(path)
    return found


def main() -> None:
    """Retire the bundled npm and npx from the selected managed Node image, or report that they are already retired."""
    if len(sys.argv) != 2 or not Path(sys.argv[1]).is_absolute():
        raise ValueError("absolute mise executable required")
    mise = sys.argv[1]
    home = Path(os.environ["HOME"])
    data = Path(
        os.environ.get("MISE_DATA_DIR") or (Path(os.environ.get("XDG_DATA_HOME") or home / ".local/share") / "mise")
    )
    if not home.is_absolute() or not data.is_absolute() or ".." in data.parts:
        raise ValueError("invalid mise data directory")
    data = data.parent.resolve(strict=True) / data.name
    version, install_path = selected_node(mise)
    expected = data / "installs/node" / version
    selected = Path(subprocess.check_output([mise, "where", "node"], text=True).strip())
    if install_path.resolve(strict=True) != expected or selected.resolve(strict=True) != expected:
        raise ValueError("unexpected Node install path")
    current = data
    owned_directory(current)
    for part in ("installs", "node", version):
        current /= part
        if part == version:
            repair_owned_mode(current, directory=True)
        owned_directory(current)
    for part in ("bin", "lib", "lib/node_modules"):
        owned_directory(expected / part)
    node = expected / "bin/node"
    info = node.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise ValueError("unsafe Node binary")
    if subprocess.check_output([str(node), "--version"], text=True).strip() != "v" + version:
        raise ValueError("unexpected Node version")
    package = expected / "lib/node_modules/npm"
    marker = expected / ".ci-npm-retirement-pending"
    quarantine = marker / "npm"
    if marker.is_symlink():
        raise ValueError("unsafe marker")
    if marker.exists():
        owned_directory(marker)
        if stat.S_IMODE(marker.stat().st_mode) != 0o700 or any(p.name != "npm" for p in marker.iterdir()):
            raise ValueError("unexpected marker contents")
    if quarantine.is_symlink():
        raise ValueError("unsafe quarantine")
    if quarantine.exists():
        owned_directory(quarantine)
        if package.exists() or package.is_symlink():
            raise ValueError("duplicate npm tree")
    if package.is_symlink():
        raise ValueError("unsafe package")
    if package.exists():
        owned_directory(package)
        metadata = package / "package.json"
        info = metadata.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise ValueError("unexpected npm package")
        manifest = object_mapping(json.loads(metadata.read_text()))
        if manifest is None or manifest.get("name") != "npm":
            raise ValueError("unexpected npm package")
    shims = inspect_shims(data, mise)
    launchers: list[Path] = []
    for name in ("npm", "npx"):
        path = expected / "bin" / name
        if path.is_symlink():
            if os.readlink(path) != "../lib/node_modules/npm/bin/" + name + "-cli.js":
                raise ValueError("unexpected launcher link")
        elif path.exists():
            info = path.lstat()
            if (
                name != "npm"
                or not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.getuid()
                or info.st_nlink != 1
                or hashlib.sha256(path.read_bytes()).hexdigest() not in WRAPPERS
            ):
                raise ValueError("unexpected launcher")
            repair_owned_mode(path)
        else:
            continue
        launchers.append(path)
    if launchers or package.exists() or marker.exists() or shims:
        # A missing flag means this Python cannot prove the removal is safe, so the helper refuses rather than guess.
        if not getattr(shutil.rmtree, "avoids_symlink_attacks", False):
            raise ValueError("safe removal unavailable")
        marker.mkdir(mode=0o700, exist_ok=True)
        for launcher in launchers:
            launcher.unlink()
        if package.exists():
            os.rename(package, quarantine)
        if quarantine.exists():
            shutil.rmtree(quarantine)
        subprocess.run([mise, "reshim"], check=True, timeout=60)
        for shim in inspect_shims(data, mise):
            shim.unlink()
        if inspect_shims(data, mise):
            raise ValueError("mise shims remain")
        marker.rmdir()
    print("bundled npm retired")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, json.JSONDecodeError) as error:
        print("npm retirement refused: " + str(error), file=sys.stderr)
        sys.exit(1)

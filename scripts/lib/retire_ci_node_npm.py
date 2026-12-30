# Copyright (c) 2026 wahidyankf
"""Retire the bundled npm from the selected mise-managed CI Node image.

The entry scripts/retire-ci-node-npm.py runs this module. The workflow starts that entry with python3 -I, so the logic
is imported by name only after the entry adds its own directory to the import path.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
from pathlib import Path
from typing import TYPE_CHECKING, cast

if TYPE_CHECKING:
    from collections.abc import Sequence

    from _typeshed import SupportsWrite

PRIVATE_DIRECTORY_MODE = 0o700
# The script name and the mise executable.
ARGV_LENGTH = 2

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
        msg = "one active Node selection required"
        raise ValueError(msg)
    version = record.get("version")
    if (
        not isinstance(version, str)
        or not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version)
        or record.get("requested_version") != version
        or record.get("installed") is not True
        or record.get("active") is not True
    ):
        msg = "exact installed Node selection required"
        raise ValueError(msg)
    source = object_mapping(record.get("source"))
    source_text = source.get("path") if source is not None and source.get("type") == "mise.toml" else None
    if not isinstance(source_text, str):
        msg = "project mise configuration required"
        raise TypeError(msg)
    source_path = Path(source_text)
    if not source_path.is_absolute() or source_path.resolve() != (Path.cwd() / ".mise.toml").resolve(strict=True):
        msg = "unexpected Node selection source"
        raise ValueError(msg)
    install_text = record.get("install_path")
    if not isinstance(install_text, str) or not Path(install_text).is_absolute():
        msg = "unexpected Node install path"
        raise ValueError(msg)
    return version, Path(install_text)


def owned_directory(path: Path) -> None:
    """Refuse a directory that is a link, is not owned by this user, or is writable by others."""
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        msg = "unsafe directory"
        raise ValueError(msg)


def repair_owned_mode(path: Path, *, directory: bool = False) -> None:
    """Remove group and other write permission from an owned file or directory, without following a link."""
    info = path.lstat()
    valid_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not valid_type or info.st_uid != os.getuid() or (not directory and info.st_nlink != 1):
        msg = "unsafe permission repair target"
        raise ValueError(msg)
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
            msg = "permission repair target changed"
            raise ValueError(msg)
        os.fchmod(fd, stat.S_IMODE(info.st_mode) & ~0o022)
    finally:
        os.close(fd)


def inspect_shims(data: Path, mise: str) -> list[Path]:
    """Return the npm and npx shims that mise left behind, each proven to be a link to the mise executable."""
    root = data / "shims"
    if root.is_symlink():
        msg = "unsafe shims directory"
        raise ValueError(msg)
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
        msg = "unsafe mise executable"
        raise ValueError(msg)
    found: list[Path] = []
    for name in ("npm", "npx"):
        path = root / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISLNK(info.st_mode) or info.st_uid != os.getuid() or path.resolve(strict=True) != executable:
            msg = "unexpected mise shim"
            raise ValueError(msg)
        found.append(path)
    return found


def retirement_data_directory() -> Path:
    """Return the absolute mise data directory, resolved, after refusing a relative or parent-relative path."""
    home = Path(os.environ["HOME"])
    data = Path(
        os.environ.get("MISE_DATA_DIR") or (Path(os.environ.get("XDG_DATA_HOME") or home / ".local/share") / "mise")
    )
    if not home.is_absolute() or not data.is_absolute() or ".." in data.parts:
        msg = "invalid mise data directory"
        raise ValueError(msg)
    return data.parent.resolve(strict=True) / data.name


def verify_node_install(mise: str, data: Path) -> Path:
    """Prove the selected Node install is the exact pinned one, owned by this user, and return its path."""
    version, install_path = selected_node(mise)
    expected = data / "installs/node" / version
    selected = Path(subprocess.check_output([mise, "where", "node"], text=True).strip())
    if install_path.resolve(strict=True) != expected or selected.resolve(strict=True) != expected:
        msg = "unexpected Node install path"
        raise ValueError(msg)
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
        msg = "unsafe Node binary"
        raise ValueError(msg)
    if subprocess.check_output([str(node), "--version"], text=True).strip() != "v" + version:
        msg = "unexpected Node version"
        raise ValueError(msg)
    return expected


def verify_retirement_state(expected: Path) -> tuple[Path, Path, Path]:
    """Refuse any pending marker, quarantine, or npm package this script did not leave; return their paths."""
    package = expected / "lib/node_modules/npm"
    marker = expected / ".ci-npm-retirement-pending"
    quarantine = marker / "npm"
    if marker.is_symlink():
        msg = "unsafe marker"
        raise ValueError(msg)
    if marker.exists():
        owned_directory(marker)
        if stat.S_IMODE(marker.stat().st_mode) != PRIVATE_DIRECTORY_MODE or any(
            p.name != "npm" for p in marker.iterdir()
        ):
            msg = "unexpected marker contents"
            raise ValueError(msg)
    if quarantine.is_symlink():
        msg = "unsafe quarantine"
        raise ValueError(msg)
    if quarantine.exists():
        owned_directory(quarantine)
        if package.exists() or package.is_symlink():
            msg = "duplicate npm tree"
            raise ValueError(msg)
    verify_package(package)
    return package, marker, quarantine


def verify_package(package: Path) -> None:
    """Refuse an npm package that is a link, is not owned by this user, or does not declare itself as npm."""
    if package.is_symlink():
        msg = "unsafe package"
        raise ValueError(msg)
    if package.exists():
        owned_directory(package)
        metadata = package / "package.json"
        info = metadata.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            msg = "unexpected npm package"
            raise ValueError(msg)
        manifest = object_mapping(json.loads(metadata.read_text()))
        if manifest is None or manifest.get("name") != "npm":
            msg = "unexpected npm package"
            raise ValueError(msg)


def verify_launchers(expected: Path) -> list[Path]:
    """Return the npm and npx launchers that are still present, each proven to be the one this script retires."""
    launchers: list[Path] = []
    for name in ("npm", "npx"):
        path = expected / "bin" / name
        if path.is_symlink():
            if path.readlink() != Path("../lib/node_modules/npm/bin/" + name + "-cli.js"):
                msg = "unexpected launcher link"
                raise ValueError(msg)
        elif path.exists():
            info = path.lstat()
            if (
                name != "npm"
                or not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.getuid()
                or info.st_nlink != 1
                or hashlib.sha256(path.read_bytes()).hexdigest() not in WRAPPERS
            ):
                msg = "unexpected launcher"
                raise ValueError(msg)
            repair_owned_mode(path)
        else:
            continue
        launchers.append(path)
    return launchers


def retire(argv: Sequence[str]) -> None:
    """Retire the bundled npm and npx from the selected managed Node image, or report that they are already retired."""
    if len(argv) != ARGV_LENGTH or not Path(argv[1]).is_absolute():
        msg = "absolute mise executable required"
        raise ValueError(msg)
    mise = argv[1]
    data = retirement_data_directory()
    expected = verify_node_install(mise, data)
    package, marker, quarantine = verify_retirement_state(expected)
    shims = inspect_shims(data, mise)
    launchers = verify_launchers(expected)
    if launchers or package.exists() or marker.exists() or shims:
        # A missing flag means this Python cannot prove the removal is safe, so the helper refuses rather than guess.
        if not getattr(shutil.rmtree, "avoids_symlink_attacks", False):
            msg = "safe removal unavailable"
            raise ValueError(msg)
        marker.mkdir(mode=PRIVATE_DIRECTORY_MODE, exist_ok=True)
        for launcher in launchers:
            launcher.unlink()
        if package.exists():
            package.rename(quarantine)
        if quarantine.exists():
            shutil.rmtree(quarantine)
        subprocess.run([mise, "reshim"], check=True, timeout=60)
        for shim in inspect_shims(data, mise):
            shim.unlink()
        if inspect_shims(data, mise):
            msg = "mise shims remain"
            raise ValueError(msg)
        marker.rmdir()


def run(argv: Sequence[str], *, out: SupportsWrite[str], err: SupportsWrite[str]) -> int:
    """Retire the bundled npm and npx from the selected managed Node image, and return the exit status.

    A refusal writes one line to err and returns 1. A successful run, including one that finds the launchers already
    retired, writes the retirement line to out.
    """
    try:
        retire(argv)
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError, json.JSONDecodeError) as error:
        err.write("npm retirement refused: " + str(error) + "\n")
        return 1
    out.write("bundled npm retired\n")
    return 0

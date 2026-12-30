# Copyright (c) 2026 wahidyankf
"""Integration check for scripts/check-js-toolchain.mjs: an oxlint rule with options needs a reason above it."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
CHECK_SCRIPT = REPO_ROOT / "scripts" / "check-js-toolchain.mjs"
CHECK_LIBRARY = REPO_ROOT / "scripts" / "lib" / "js-toolchain.mjs"

WITHOUT_REASON = """{
  "rules": {
    "eslint/no-magic-numbers": [
      "error",
      { "ignore": [-1, 0, 1] }
    ]
  }
}
"""

WITH_REASON = """{
  "rules": {
    // Relaxed for structural numbers only.
    "eslint/no-magic-numbers": [
      "error",
      { "ignore": [-1, 0, 1] }
    ]
  }
}
"""


def _repo_node() -> str:
    """Resolve the node binary the repository finds from its own root, so the check runs under the pinned Node.

    A version manager's shim picks node per project and may have none outside one, so the check runs from a temporary
    directory by this absolute path instead of a bare name.
    """
    completed = subprocess.run(
        ["node", "-p", "process.execPath"], cwd=REPO_ROOT, capture_output=True, text=True, check=True, timeout=600
    )
    return completed.stdout.strip()


def _run_check(tmp_path: Path, oxlintrc: str) -> subprocess.CompletedProcess[str]:
    """Run the check over a temporary tracked tree whose only interesting file is .oxlintrc.json."""
    (tmp_path / "scripts").mkdir()
    shutil.copy2(CHECK_SCRIPT, tmp_path / "scripts" / "check-js-toolchain.mjs")
    (tmp_path / "scripts" / "lib").mkdir()
    shutil.copy2(CHECK_LIBRARY, tmp_path / "scripts" / "lib" / "js-toolchain.mjs")
    # The checker imports js-yaml, so the fixture links the repository's installed copy for Node to resolve.
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "js-yaml").symlink_to(REPO_ROOT / "node_modules" / "js-yaml", target_is_directory=True)
    (tmp_path / ".oxlintrc.json").write_text(oxlintrc, encoding="utf-8")
    (tmp_path / "package.json").write_text("{}\n", encoding="utf-8")
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(
        {
            "GIT_CEILING_DIRECTORIES": str(tmp_path.parent.resolve()),
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_SYSTEM": os.devnull,
            "GIT_DIR": str(tmp_path.resolve() / ".git"),
        }
    )
    subprocess.run(
        ["git", "init", "-q", "--template="], cwd=tmp_path, env=env, check=True, capture_output=True, timeout=600
    )
    discovery_env = dict(env)
    del discovery_env["GIT_DIR"]
    top = subprocess.run(
        ["git", "rev-parse", "--show-toplevel"],
        cwd=tmp_path,
        env=discovery_env,
        check=True,
        capture_output=True,
        text=True,
        timeout=600,
    )
    git_dir = subprocess.run(
        ["git", "rev-parse", "--absolute-git-dir"],
        cwd=tmp_path,
        env=env,
        check=True,
        capture_output=True,
        text=True,
        timeout=600,
    )
    assert Path(top.stdout.strip()).resolve() == tmp_path.resolve()
    assert Path(git_dir.stdout.strip()).resolve() == (tmp_path / ".git").resolve()
    subprocess.run(["git", "add", "-A"], cwd=tmp_path, env=env, check=True, capture_output=True, timeout=600)

    return subprocess.run(
        [_repo_node(), "scripts/check-js-toolchain.mjs"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )


def _rule_line(oxlintrc: str) -> int:
    """Return the one-based line of the rule that carries the options object."""
    for number, line in enumerate(oxlintrc.split("\n"), start=1):
        if "eslint/no-magic-numbers" in line:
            return number
    msg = "the fixture names no rule"
    raise AssertionError(msg)


def test_an_options_object_without_a_reason_fails_the_check(tmp_path: Path) -> None:
    """A configured rule with no reason comment directly above it fails rule 13."""
    completed = _run_check(tmp_path, WITHOUT_REASON)

    expected = f"rule 13: .oxlintrc.json:{_rule_line(WITHOUT_REASON)} has no one-line reason directly above it"
    assert completed.returncode != 0
    assert expected in completed.stderr, completed.stderr


def test_an_options_object_with_a_reason_passes_rule_13(tmp_path: Path) -> None:
    """The same configured rule with a reason comment above it raises no rule 13 finding."""
    completed = _run_check(tmp_path, WITH_REASON)

    assert "rule 13" not in completed.stderr, completed.stderr


OBJECT_FORM_PLUGIN = """{
  "jsPlugins": [
    {
      "name": "example",
      "specifier": "example-plugin"
    }
  ],
  "rules": {
    // Relaxed for structural numbers only.
    "eslint/no-magic-numbers": [
      "error",
      { "ignore": [-1, 0, 1] }
    ]
  }
}
"""

ARRAY_OF_OBJECTS_OPTION = """{
  "rules": {
    // Relaxed for the generated fixtures only.
    "eslint/no-magic-numbers": [
      "error",
      {
        "patterns": [
          { "group": "generated" }
        ]
      }
    ]
  }
}
"""


def test_an_object_form_jsplugins_entry_is_not_a_rule(tmp_path: Path) -> None:
    """A jsPlugins array of objects is plugin configuration, so it needs no rule 13 reason."""
    completed = _run_check(tmp_path, OBJECT_FORM_PLUGIN)

    assert "rule 13" not in completed.stderr, completed.stderr


def test_a_rule_option_holding_an_array_of_objects_is_not_a_rule(tmp_path: Path) -> None:
    """A nested option array inside a rule that has its reason raises no rule 13 finding."""
    completed = _run_check(tmp_path, ARRAY_OF_OBJECTS_OPTION)

    assert "rule 13" not in completed.stderr, completed.stderr


OVERRIDE_WITHOUT_REASON = """{
  "overrides": [
    {
      "files": ["**/*.ts"],
      "rules": {
        "eslint/no-magic-numbers": ["error", { "ignore": [-1, 0, 1] }]
      }
    }
  ]
}
"""
OVERRIDE_WITH_REASON = """{
  "overrides": [
    {
      "files": ["**/*.ts"],
      "rules": {
        // Relaxed for the typed fixtures only.
        "eslint/no-magic-numbers": ["error", { "ignore": [-1, 0, 1] }]
      }
    }
  ]
}
"""


@pytest.mark.parametrize(
    ("oxlintrc", "has_reason"),
    [(OVERRIDE_WITHOUT_REASON, False), (OVERRIDE_WITH_REASON, True)],
    ids=["without-reason", "with-reason"],
)
def test_an_options_rule_under_an_overrides_entry_needs_a_reason(
    tmp_path: Path, oxlintrc: str, *, has_reason: bool
) -> None:
    """A rule inside an overrides entry's rules is a rule, so its options need the reason a top-level rule needs."""
    completed = _run_check(tmp_path, oxlintrc)

    if has_reason:
        assert "rule 13" not in completed.stderr, completed.stderr
    else:
        finding = f"rule 13: .oxlintrc.json:{_rule_line(oxlintrc)} has no one-line reason directly above it"
        assert finding in completed.stderr, completed.stderr


def test_inherited_git_selectors_cannot_redirect_fixture_writes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Fixture setup must never add files to a repository named by inherited Git selectors."""
    other = tmp_path / "other"
    other.mkdir()
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(
        {
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_SYSTEM": os.devnull,
            "GIT_CEILING_DIRECTORIES": str(tmp_path),
            "GIT_DIR": str(other / ".git"),
        }
    )
    subprocess.run(
        ["git", "init", "-q", "--template=", str(other)], env=env, check=True, capture_output=True, timeout=600
    )
    discovery_env = dict(env)
    del discovery_env["GIT_DIR"]
    top = subprocess.run(
        ["git", "-C", str(other), "rev-parse", "--show-toplevel"],
        env=discovery_env,
        check=True,
        capture_output=True,
        text=True,
        timeout=600,
    )
    git_dir = subprocess.run(
        ["git", "-C", str(other), "rev-parse", "--absolute-git-dir"],
        env=env,
        check=True,
        capture_output=True,
        text=True,
        timeout=600,
    )
    assert Path(top.stdout.strip()).resolve() == other.resolve()
    assert Path(git_dir.stdout.strip()).resolve() == (other / ".git").resolve()
    original_config = (other / ".git" / "config").read_bytes()
    monkeypatch.setenv("GIT_DIR", str(other / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(other))
    fixture = tmp_path / "fixture"
    fixture.mkdir()

    completed = _run_check(fixture, WITH_REASON)

    assert "rule 13" not in completed.stderr, completed.stderr
    tracked = subprocess.run(
        ["git", "-C", str(other), "ls-files"], env=env, check=True, capture_output=True, text=True, timeout=600
    )
    assert tracked.stdout == ""
    assert (other / ".git" / "config").read_bytes() == original_config
    assert not (other / ".git" / "index").exists()
    assert (fixture / ".git").is_dir()


def test_fixture_git_setup_failure_stops_the_test(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A failed Git setup must abort before the checker runs."""
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    marker = tmp_path / "git-called"
    fake_git = fake_bin / "git"
    fake_git.write_text('#!/bin/sh\nprintf "%s\\n" "$1" >> "$FIXTURE_TEST_MARKER"\nexit 1\n', encoding="utf-8")
    fake_git.chmod(0o755)
    monkeypatch.setenv("PATH", str(fake_bin))
    monkeypatch.setenv("FIXTURE_TEST_MARKER", str(marker))
    fixture = tmp_path / "fixture"
    fixture.mkdir()

    with pytest.raises(subprocess.CalledProcessError):
        _run_check(fixture, WITH_REASON)

    assert marker.read_text(encoding="utf-8") == "init\n"

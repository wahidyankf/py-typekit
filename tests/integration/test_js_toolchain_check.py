"""Integration check for scripts/check-js-toolchain.mjs: an oxlint rule with options needs a reason above it."""

import os
import shutil
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CHECK_SCRIPT = REPO_ROOT / "scripts" / "check-js-toolchain.mjs"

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


def _run_check(tmp_path: Path, oxlintrc: str) -> subprocess.CompletedProcess[str]:
    """Run the check over a temporary tracked tree whose only interesting file is .oxlintrc.json."""

    (tmp_path / "scripts").mkdir()
    shutil.copy2(CHECK_SCRIPT, tmp_path / "scripts" / "check-js-toolchain.mjs")
    (tmp_path / ".oxlintrc.json").write_text(oxlintrc, encoding="utf-8")
    (tmp_path / "package.json").write_text("{}\n", encoding="utf-8")
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True, capture_output=True, timeout=600)
    subprocess.run(["git", "add", "-A"], cwd=tmp_path, check=True, capture_output=True, timeout=600)

    return subprocess.run(
        ["node", "scripts/check-js-toolchain.mjs"],
        cwd=tmp_path,
        env=dict(os.environ),
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )


def _rule_line(oxlintrc: str) -> int:
    """The one-based line of the rule that carries the options object."""

    for number, line in enumerate(oxlintrc.split("\n"), start=1):
        if "eslint/no-magic-numbers" in line:
            return number
    raise AssertionError("the fixture names no rule")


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

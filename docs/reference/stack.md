# Stack adoption record

This record lists each language this repository uses, with its pins, and each deviation from the stack standard. The
pins live in the files named below; this page repeats them so a reader can compare them in one place.

## Python

- Interpreter: Python 3.14.11, pinned in `.python-version` and `.mise.toml`.
- Package manager: uv 0.13.1, pinned by `required-version` in `[tool.uv]`. The lock is `uv.lock`.
- Build backend: `uv_build` 0.13.1, pinned in `[build-system]`.
- Dev tools, pinned exactly in the `dev` group: coverage 7.18.0, pyright 1.1.414, pytest 9.2.0, pytest-bdd 9.0.1, ruff
  0.17.6, pip-audit 2.10.1, semgrep 1.182.0, and uv-build 0.13.1.
- Dependency age: `exclude-newer = "7 days"` in `[tool.uv]`.

## JavaScript and TypeScript (contributor tooling only)

- Node.js 24.24.0 and pnpm 12.29.0, pinned in `.mise.toml`; `packageManager` in `package.json` pins pnpm too.
- The scripts under `scripts/` run on Node's built-in test runner and its coverage report. No coverage package is added:
  the `script-tests` and `public-safety-tests` gates check each production file against a 99 percent floor.
- Exact devDependencies: TypeScript 7.0.2, oxlint 1.97.0, oxlint-tsgolint 7.0.2009, oxfmt 0.82.0, markdownlint-cli2
  0.23.3, @commitlint/cli 21.2.4, @commitlint/config-conventional 21.2.4, husky 9.1.7, js-yaml 5.4.1, and @types/node
  24.19.2.
- Lock: `pnpm-lock.yaml`, with `minimumReleaseAge: 10080` minutes (seven days) in `pnpm-workspace.yaml`.

## Shell

- ShellCheck 0.11.0, pinned in `.mise.toml`. The `shellcheck` gate refuses any other version and enables every check.

## Behaviour corpus

- Gherkin scenarios in `specs/behaviours/`, bound to tests by pytest-bdd 9.0.1.

## Governance tooling

- RHINO v0.20.0, pinned in `rhino.lock` and verified by the `./rhino` wrapper before it runs.

## Deviations

- **Coverage floor 100 instead of 99.** `pyproject.toml` sets `fail_under = 100` for branch coverage, above the
  contract's 99. The library is small and every branch is reachable by a unit test, so the stricter floor costs little.
- **Newer releases.** These pins were released less than 60 days before they were pinned here: coverage 7.18.0, pytest
  9.2.0, pytest-bdd 9.0.1, ruff 0.17.6, Node.js 24.24.0, pnpm 12.29.0, oxfmt 0.82.0, oxlint 1.97.0, oxlint-tsgolint
  7.0.2009, and the `js-yaml` 4.3.3 override. Each is at least seven days old, and the dependency audits report no
  advisory.
- **Semgrep transitive overrides.** `override-dependencies` in `[tool.uv]` holds Semgrep's transitive dependencies at
  the releases that pip-audit reports clean. The reasons are in [security waivers](security-waivers.md).
- **No end-to-end level.** A library has no end-to-end suite. The installed-wheel proof is an integration test in
  `tests/integration/test_wheel_behaviours.py`.
- **Interpreter pinned twice.** uv 0.13.1 cannot download Python 3.14.11, so mise installs the interpreter for local
  runs and for CI. `.python-version` still names the same release for uv.

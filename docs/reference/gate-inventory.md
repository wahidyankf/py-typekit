# Gate inventory

This page lists each gate in `repo-config.yml` that runs on a local hook or a CI surface, one row per gate id. The
registry is the source of this table: where the two differ, `repo-config.yml` is right. `Surface` lists the run-on keys
a gate declares, in the order pre-commit, commit-msg, pre-push, pull-request, and main.

| Gate id                 | Surface                  | Command                                                |
| ----------------------- | ------------------------ | ------------------------------------------------------ |
| `format-staged`         | pre-commit, pull-request | `bash scripts/format-staged.sh <staged.paths>`         |
| `tracked-paths`         | pre-commit, pull-request | `bash scripts/check-tracked-paths.sh`                  |
| `commit-message`        | commit-msg, pull-request | `bash scripts/check-commit-message.sh`                 |
| `public-safety`         | pull-request, main       | `bash scripts/public-safety/check.sh`                  |
| `public-safety-message` | pull-request             | `bash scripts/public-safety/check.sh`                  |
| `public-safety-range`   | pre-push, pull-request   | `bash scripts/public-safety/check.sh`                  |
| `format-check`          | pull-request, main       | `pnpm exec oxfmt --check .`                            |
| `js-lint`               | pull-request             | `pnpm exec oxlint ...`                                 |
| `js-typecheck`          | pull-request             | `pnpm exec tsc -p tsconfig.json`                       |
| `js-audit`              | pull-request             | `pnpm audit --audit-level=low`                         |
| `js-toolchain`          | pull-request             | `bash -c ...`                                          |
| `markdown-line-length`  | pull-request, main       | `bash scripts/check-markdown-line-length.sh`           |
| `markdownlint`          | pull-request             | `pnpm exec markdownlint-cli2 "**/*.md"`                |
| `ruff-format`           | pull-request, main       | `uv run --locked ruff format --check`                  |
| `ruff-lint`             | pull-request, main       | `uv run --locked ruff check`                           |
| `pyright`               | pull-request, main       | `uv run --locked pyright`                              |
| `tests`                 | pull-request, main       | `uv run --locked coverage run -m pytest ...`           |
| `coverage`              | pull-request, main       | `uv run --locked coverage report`                      |
| `test-integration`      | pull-request             | `uv run --locked pytest tests/integration`             |
| `doc-snippets`          | pull-request, main       | `uv run --locked python scripts/check-doc-snippets.py` |
| `repo-config`           | pull-request, main       | `./rhino repo-config validate`                         |
| `gate-registry`         | pull-request, main       | `./rhino gate validate`                                |
| `word-budget`           | pull-request, main       | `./rhino governance word-budget validate`              |
| `internal-links`        | pull-request, main       | `./rhino md internal-link validate`                    |
| `mermaid`               | pull-request, main       | `./rhino md mermaid validate`                          |
| `md-naming`             | pull-request, main       | `./rhino md naming validate`                           |
| `directory-map`         | pull-request, main       | `./rhino governance directory-map validate`            |
| `wheel-check`           | pull-request, main       | `bash scripts/check-wheel.sh`                          |
| `public-safety-tests`   | pull-request, main       | `bash scripts/public-safety/tests/run.sh`              |
| `behaviour-coverage`    | pull-request             | `./rhino behaviour coverage validate`                  |
| `tracked-paths-tests`   | pull-request             | `bash scripts/check-tracked-paths.test.sh`             |
| `e2e`                   | main                     | `uv run --locked pytest tests/e2e`                     |

The table shortens three commands. Their full text follows.

- `tests`: `uv run --locked coverage run -m pytest --ignore tests/e2e --ignore tests/integration`.
- `js-lint`: `pnpm exec oxlint -c .oxlintrc.json --deny-warnings --type-aware .`.
- `js-toolchain`: `bash -c` runs the following command, stopping if the checker fails:

```text
node scripts/check-js-toolchain.mjs && node --test scripts/check-js-toolchain.test.mjs \
  scripts/check-gate-parity.test.mjs
```

## Local surfaces

The `wiring.local-surfaces` block in `repo-config.yml` names the four gates that the local hooks run. Each hook calls
`./rhino gate run` with its own surface:

- `.husky/pre-commit` runs `./rhino gate run --surface pre-commit`, which runs `format-staged`, formatting the staged
  files with `scripts/format-staged.sh`, and `tracked-paths`, refusing a secret or machine-local path in the Git index.
- `.husky/commit-msg` runs `./rhino gate run --surface commit-msg --message-file "$1"`, which runs `commit-message`:
  Commitlint checks the commit message.
- `.husky/pre-push` runs `./rhino gate run --surface pre-push --push-updates-stdin`, which runs `public-safety-range`:
  the leak scan over the pushed range.

Every other gate runs at `pull-request` or `main` only, so the local hooks stay short.

## Conformance Record

This table records the status of each module of the test and gate contract for this repository. The module definitions
live in the command center.

| Module                  | Status  | Reason                                                                      |
| ----------------------- | ------- | --------------------------------------------------------------------------- |
| Registry and Dispatch   | adopted | `repo-config.yml` is the one registry; hooks and CI run `./rhino gate run`. |
| Surface Placement       | adopted | Formatter plus index guard before a commit. Surface check not applicable.   |
| Pull-Request Scope      | adopted | The Surface column names where each gate runs; four gates run locally.      |
| Test Levels and Targets | adopted | scripts set test targets; ruff TID251 bans impure APIs in unit tests.       |
| Behaviour Corpus        | adopted | Corpus is `specs/behaviours/`; the behaviour coverage gate checks it.       |
| Coverage Floor          | adopted | `pyproject.toml` sets 100% branch coverage; the contract floor is 99%.      |
| Conformance Record      | adopted | Governance text lives in the command center; this table is the record.      |

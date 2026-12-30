# Gate inventory

This page lists each gate in `repo-config.yml`, one row per gate id. The registry is the source of this table: where the
two differ, `repo-config.yml` is right.

- `Surface` lists where a gate runs: `PC` pre-commit, `CM` commit-msg, `PP` pre-push, `PR` pull-request, `MN` main.
- `Scope` names what the gate reads.
- `Command` drops the `scripts/` prefix from a path, and a Python tool runs as `uv run --locked <tool>`. The full
  commands follow the table.
- `Test location` names the test that proves the gate, or `none` when the pinned tool is the proof.

| Gate id                 | Surface | Scope        | Command                          | Test location                |
| ----------------------- | ------- | ------------ | -------------------------------- | ---------------------------- |
| `format-staged`         | PC, PR  | git index    | format-staged.mjs                | format-staged tests          |
| `tracked-paths`         | PC, PR  | git index    | check-tracked-paths.mjs          | tracked-paths-tests gate     |
| `commit-message`        | CM, PR  | message      | check-commit-message.sh          | none (commitlint rules)      |
| `public-safety`         | PR, MN  | tree         | check-public-safety.mjs          | public-safety-tests gate     |
| `public-safety-message` | PR      | message      | check-public-safety.mjs          | public-safety-tests gate     |
| `public-safety-range`   | PP, PR  | commits      | check-public-safety.mjs          | public-safety-tests gate     |
| `format-check`          | PR, MN  | JS, MD       | pnpm exec oxfmt --check .        | none (formatter)             |
| `js-lint`               | PR      | JS, TS       | pnpm exec oxlint                 | .oxlintrc.json               |
| `js-typecheck`          | PR      | JS, TS       | pnpm exec tsc -p tsconfig.json   | tsconfig.json                |
| `js-audit`              | PR      | pnpm lock    | pnpm audit --audit-level=low     | none (pinned tool)           |
| `js-toolchain`          | PR      | JS config    | check-js-toolchain.mjs           | script-tests gate, toolchain |
| `markdown-line-length`  | PR, MN  | Markdown     | check-markdown-line-length.sh    | none (line counter)          |
| `markdownlint`          | PR      | Markdown     | pnpm exec markdownlint-cli2      | .markdownlint-cli2.jsonc     |
| `ruff-format`           | PR, MN  | Python       | ruff format --check              | none (formatter)             |
| `ruff-lint`             | PR, MN  | Python       | ruff check                       | pyproject.toml               |
| `pyright`               | PR, MN  | Python       | pyright                          | pyproject.toml               |
| `tests`                 | PR, MN  | Python unit  | coverage run -m pytest           | tests/test_*.py              |
| `coverage`              | PR, MN  | typekit      | coverage report                  | 100% branch floor            |
| `test-integration`      | PR, MN  | Python       | pytest tests/integration         | tests/integration            |
| `doc-snippets`          | PR, MN  | docs         | check-doc-snippets.py            | python-script-tests gate     |
| `repo-config`           | PR, MN  | registry     | ./rhino repo-config validate     | RHINO schema                 |
| `gate-registry`         | PR, MN  | registry     | ./rhino gate validate            | RHINO lifecycle rules        |
| `gate-wiring`           | PR, MN  | hooks, CI    | ./rhino gate wiring validate     | RHINO wiring rules           |
| `word-budget`           | PR, MN  | AGENTS.md    | ./rhino governance word-budget   | repo-config.yml              |
| `internal-links`        | PR, MN  | Markdown     | ./rhino md internal-link         | RHINO link rules             |
| `mermaid`               | PR, MN  | Markdown     | ./rhino md mermaid               | repo-config.yml              |
| `md-naming`             | PR, MN  | docs         | ./rhino md naming                | repo-config.yml              |
| `md-frontmatter`        | PR, MN  | Markdown     | ./rhino md frontmatter           | repo-config.yml              |
| `md-heading-hierarchy`  | PR, MN  | Markdown     | ./rhino md heading-hierarchy     | repo-config.yml              |
| `readme-index`          | PR, MN  | README trees | ./rhino md readme-index          | repo-config.yml              |
| `directory-map`         | PR, MN  | docs         | ./rhino governance directory-map | RHINO sibling rule           |
| `wheel-check`           | PR, MN  | built wheel  | check-wheel.py (via uv run)      | python-script-tests gate     |
| `public-safety-tests`   | PR, MN  | scanner      | check-script-coverage --group    | public-safety tests, 99%     |
| `script-tests`          | PR, MN  | Node scripts | check-script-coverage --group    | scripts/*.test.mjs, 99%      |
| `python-script-tests`   | PR, MN  | Python       | check-script-coverage --group    | scripts/lib/test-*.py, 99%   |
| `behaviour-coverage`    | PR      | specs        | ./rhino behaviour coverage       | repo-config.yml              |
| `tracked-paths-tests`   | PR, MN  | guard        | check-script-coverage --group    | check-tracked-paths.test.mjs |
| `pip-audit`             | PR      | uv lock      | check-pip-audit.sh               | none (pinned tool)           |
| `semgrep`               | PR      | JS, TS       | semgrep scan                     | scripts/semgrep/rules        |
| `semgrep-rule-tests`    | PR      | rules        | semgrep --test                   | scripts/semgrep/rules        |
| `shellcheck`            | PR      | shell        | check-shellcheck.mjs             | shellcheck tests, ShellCheck |

Full commands for the shortened entries:

- `format-staged`: `node scripts/format-staged.mjs <staged paths>`. Its tests are the format-staged unit tests and
  `tests/integration/test_format_staged.py`.
- `tracked-paths`: `node scripts/check-tracked-paths.mjs`.
- `commit-message`: `bash scripts/check-commit-message.sh`.
- `public-safety`, `public-safety-message`, `public-safety-range`: `node scripts/check-public-safety.mjs`, with the
  message or range as input.
- `js-lint`: `pnpm exec oxlint -c .oxlintrc.json --deny-warnings --type-aware .`.
- `js-toolchain`: `node scripts/check-js-toolchain.mjs`. Its rule tests run in the `script-tests` gate.
- `markdown-line-length`: `bash scripts/check-markdown-line-length.sh`.
- `ruff-lint`: `uv run --locked ruff check`. The `S` rules are part of `ALL`, so they run here.
- `tests`: `uv run --locked coverage run -m pytest --ignore tests/integration`.
- `doc-snippets`: `uv run --locked python scripts/check-doc-snippets.py`.
- `wheel-check`: `uv run --locked python scripts/check-wheel.py`.
- `public-safety-tests`: `node scripts/check-script-coverage.mjs --group public-safety`. The group runs the
  public-safety test files and checks that every public-safety production file reaches the floor.
- `script-tests`: `node scripts/check-script-coverage.mjs --group scripts`. The group runs every other Node test file
  under `scripts/`. It also checks that each tracked production `.mjs` file is in the report.
- `python-script-tests`: `node scripts/check-script-coverage.mjs --group python`. The group runs the pytest files under
  `scripts/lib/` with branch coverage, and checks each production Python file against the floor.
- `tracked-paths-tests`: `node scripts/check-script-coverage.mjs --group tracked-paths`.
- `pip-audit`: `uv run --locked bash scripts/check-pip-audit.sh`.
- `semgrep`: `uv run --locked semgrep scan --config scripts/semgrep/rules --error --metrics=off`
  `--disable-version-check --disable-nosem --exclude scripts/semgrep --exclude node_modules .`
- `semgrep-rule-tests`: `uv run --locked semgrep --test --metrics=off --disable-version-check scripts/semgrep/rules`.
- `shellcheck`: `node scripts/check-shellcheck.mjs`, which runs ShellCheck 0.11.0 with every check enabled over each
  tracked shell file.

## Coverage floors

The coverage gates share one floor of 99 percent. Each production file must reach it on its own, for lines and branches,
and for functions too in JavaScript. A file that no test loads counts as 0 percent, so it fails the gate. Each gate
measures only its own files, so no test file runs in two gates:

- `public-safety-tests` measures the public-safety scanner and its leaf.
- `tracked-paths-tests` measures the tracked-path guard.
- `script-tests` measures every other Node production file under `scripts/`. The test helpers that only tests import are
  the exception, and the list is in `scripts/lib/script-coverage.mjs`.
- `python-script-tests` measures every Python production file under `scripts/`, with coverage.py.

Node's own coverage thresholds run in the same gates. The per-file check is the stricter one.

## Dependency audits

- **`js-audit`** — owner: the repository maintainer. Scope: the pnpm lock, which holds the contributor tooling only.
  Failure handling: a finding at `low` or above fails the gate. The fix is an upgrade, or a documented override in
  [security waivers](security-waivers.md). A skipped audit is never the fix.
- **`pip-audit`** — owner: the repository maintainer. Scope: every package in `uv.lock`, dev group included. The wrapper
  exports the lock with its hashes and audits that export with `--require-hashes`. Failure handling: a known
  vulnerability fails the gate. The fix is an upgrade, or a documented override in
  [security waivers](security-waivers.md). A skipped audit is never the fix.

## Security checks

Each check has one status: `adopted`, `adapted`, or `not applicable`.

| Check          | Ecosystem       | Status         | Reason                                                       |
| -------------- | --------------- | -------------- | ------------------------------------------------------------ |
| `pip-audit`    | Python          | adopted        | `pip-audit` gate over the locked dependencies                |
| `js-audit`     | JavaScript      | adopted        | `pnpm audit` gate over the pnpm lock                         |
| ruff `S` rules | Python          | adopted        | `ruff-lint` runs the bandit-style `S` rules                  |
| Semgrep        | JavaScript, TS  | adapted        | Local ruleset in `scripts/semgrep/rules`, not registry rules |
| ShellCheck     | Shell           | adopted        | `shellcheck` gate, pinned, with every check enabled          |
| govulncheck    | Go              | not applicable | No Go code in this repository                                |
| gosec          | Go              | not applicable | No Go code in this repository                                |
| Sobelow        | Elixir          | not applicable | No Elixir code in this repository                            |
| hex audit      | Elixir          | not applicable | No Hex packages in this repository                           |
| trivy          | Containers, IaC | not applicable | No container image or infrastructure code is built           |

Load testing: not applicable yet, planned with k6.

## Local surfaces

The `wiring.local-surfaces` block in `repo-config.yml` names the four gates that the local hooks run. Each hook calls
`./rhino gate run` with its own surface:

- `.husky/pre-commit` runs `format-staged`, which formats the staged files, and `tracked-paths`, which refuses a secret
  or machine-local path in the Git index.
- `.husky/commit-msg` runs `commit-message`, which checks the commit message with Commitlint.
- `.husky/pre-push` runs `public-safety-range`, the leak scan over the pushed range.

Every other gate runs at `pull-request` or `main` only, so the local hooks stay short. The hosted checks run each
pull-request gate exactly once, in the jobs that the pull-request workflow names.

## Conformance Record

This table records the status of each module of the test and gate contract for this repository. The module definitions
live in the command center.

| Module                  | Status  | Reason                                                                       |
| ----------------------- | ------- | ---------------------------------------------------------------------------- |
| Registry and Dispatch   | adopted | `repo-config.yml` is the one registry; hooks and CI run `./rhino gate run`.  |
| Surface Placement       | adopted | Formatter plus index guard before a commit. Surface check not applicable.    |
| Pull-Request Scope      | adopted | The Surface column names where each gate runs; four gates run locally.       |
| Test Levels and Targets | adapted | Unit and integration; the e2e level names the installed-wheel run.           |
| Behaviour Corpus        | adopted | Corpus is `specs/behaviours/`; the behaviour coverage gate checks it.        |
| Coverage Floor          | adopted | `pyproject.toml` sets 100% branch coverage, above the contract floor of 99%. |
| Conformance Record      | adopted | Governance text lives in the command center; this table is the record.       |

# Scripts

Repository scripts that the gates run. Each entry checks one thing and exits non-zero with a finding when it fails. Each
entry is thin: the logic sits in [lib](lib/), and each module's tests sit beside it.

- [check-commit-message.sh](check-commit-message.sh) — the `commit-message` gate.
- [check-doc-snippets.py](check-doc-snippets.py) — the `doc-snippets` gate: documentation code blocks run under Pyright.
- [check-gate-parity.mjs](check-gate-parity.mjs) — the parity check: each pull-request gate runs exactly once in the
  hosted jobs. Its logic and tests are in [lib](lib/).
- [check-js-toolchain.mjs](check-js-toolchain.mjs) — the `js-toolchain` gate's rule checker.
- [check-markdown-line-length.sh](check-markdown-line-length.sh) — the `markdown-line-length` gate.
- [check-pip-audit.sh](check-pip-audit.sh) — the `pip-audit` gate over the locked Python dependencies.
- [check-public-safety.mjs](check-public-safety.mjs) — the `public-safety`, `public-safety-message`, and
  `public-safety-range` gate: what is outbound at a surface. Its tests are
  [check-public-safety.test.mjs](check-public-safety.test.mjs).
- [check-public-safety.test.mjs](check-public-safety.test.mjs) — tests for the public-safety gate, run by the
  `public-safety-tests` gate.
- [check-script-coverage.mjs](check-script-coverage.mjs) — the coverage gates: one group of production scripts, named by
  `--group`, with its tests and a 99 percent floor per file.
- [check-shellcheck.mjs](check-shellcheck.mjs) — the `shellcheck` gate over every tracked shell file.
- [check-tracked-paths.mjs](check-tracked-paths.mjs) — the `tracked-paths` gate for secret and machine-local paths.
- [check-tracked-paths.test.mjs](check-tracked-paths.test.mjs) — tests for the tracked-path guard, run by the
  `tracked-paths-tests` gate.
- [check-wheel.py](check-wheel.py) — the `wheel-check` gate: the built wheel and its installed import.
- [format-staged.mjs](format-staged.mjs) — formats the staged files for the `format-staged` gate.
- [lib](lib/) — the logic the entries share, with each module's tests beside it.
- [outbound-preflight.mjs](outbound-preflight.mjs) — the leaf that decides whether outbound content is prohibited. Its
  tests are [outbound-preflight.test.mjs](outbound-preflight.test.mjs),
  [outbound-preflight-cache.test.mjs](outbound-preflight-cache.test.mjs), and
  [outbound-preflight-faults.test.mjs](outbound-preflight-faults.test.mjs).
- [public-safety](public-safety/) — the outbound leak scanner's shape set and its README.
- [public-safety-wiring.test.mjs](public-safety-wiring.test.mjs) — checks that `repo-config.yml` runs the public-safety
  entries and that the `public-safety-tests` group selects every port test. Run by the `public-safety-tests` gate.
- [retire-ci-node-npm.py](retire-ci-node-npm.py) — removes the bundled npm from the CI Node image. Its logic and tests
  are in [lib](lib/).
- [semgrep](semgrep/) — the local Semgrep ruleset and its rule tests.

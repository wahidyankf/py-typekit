# Scripts

Repository scripts that the gates run. Each file checks one thing and exits non-zero with a finding when it fails.

- [check-commit-message.sh](check-commit-message.sh) — the `commit-message` gate.
- [check-doc-snippets.py](check-doc-snippets.py) — the `doc-snippets` gate: documentation code blocks run under Pyright.
- [check-gate-parity.mjs](check-gate-parity.mjs) — the pull-request parity checker that its tests exercise.
- [check-gate-parity.test.mjs](check-gate-parity.test.mjs) — tests for the parity checker.
- [check-js-toolchain.mjs](check-js-toolchain.mjs) — the `js-toolchain` gate's rule checker.
- [check-js-toolchain.test.mjs](check-js-toolchain.test.mjs) — tests for the toolchain checker.
- [check-markdown-line-length.sh](check-markdown-line-length.sh) — the `markdown-line-length` gate.
- [check-pip-audit.sh](check-pip-audit.sh) — the `pip-audit` gate over the locked Python dependencies.
- [check-shellcheck.sh](check-shellcheck.sh) — the `shellcheck` gate over every tracked shell file.
- [check-tracked-paths.sh](check-tracked-paths.sh) — the `tracked-paths` gate for secret and machine-local paths.
- [check-tracked-paths.test.sh](check-tracked-paths.test.sh) — tests for the tracked-path guard.
- [check-wheel.sh](check-wheel.sh) — the `wheel-check` gate: the built wheel and its installed import.
- [format-staged.sh](format-staged.sh) — formats the staged files for the `format-staged` gate.
- [public-safety](public-safety/) — the outbound leak scanner and its regression suite.
- [retire-ci-node-npm.py](retire-ci-node-npm.py) — removes the bundled npm from the CI Node image.
- [semgrep](semgrep/) — the local Semgrep ruleset and its rule tests.
- [test-ci-node-npm.py](test-ci-node-npm.py) — tests for the npm retirement script.

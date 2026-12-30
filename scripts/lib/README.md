# Script Libraries

Logic that the entries in `scripts/` share or hold. Each entry file stays thin: it resolves the repository root and
calls one function here. Each module's tests sit beside it, in the same directory. Tests run under `node --test` for
JavaScript and under pytest for Python, through the coverage gates in `scripts/check-script-coverage.mjs`.

- `public-safety/`: the public-safety gate and its leaf, with the test harness they share. See its README.
- `entry-run.mjs`, `js-toolchain-fixtures.mjs`: test-only helpers. The tests import them; no gate runs them alone.
- `entry-run.test.mjs`: the fixture copy leaves out Python bytecode.
- `format-staged.mjs`, `format-staged.test.mjs`: the logic of the `format-staged` entry.
- `gate-parity.mjs`, `gate-parity.test.mjs`: the hosted-job parity check.
- `js-toolchain.mjs`, `js-toolchain.test.mjs`: the toolchain rules, and their fixture tests.
- `js-toolchain-rules.test.mjs`, `js-toolchain-rules-pnpm.test.mjs`, `js-toolchain-rules-config.test.mjs`,
  `js-toolchain-rules-workflow.test.mjs`, `js-toolchain-rules-shell.test.mjs`, `js-toolchain-rules-coverage.test.mjs`:
  table-driven cases for each toolchain rule, over fixture repositories.
- `process.mjs`, `process.test.mjs`: the child-process helpers the entries share.
- `script-coverage.mjs`, `script-coverage.test.mjs`: the coverage groups and their per-file floor.
- `shellcheck.mjs`, `shellcheck.test.mjs`: the ShellCheck gate.
- `tracked-paths.mjs`: the logic of the tracked-path guard. Its tests are in `scripts/check-tracked-paths.test.mjs`.
- `doc_snippets.py`, `test-doc-snippets.py`: the documentation snippet check and its tests.
- `retire_ci_node_npm.py`, `test-retire-ci-node-npm.py`: the CI npm retirement and its tests.
- `wheel_check.py`, `test-wheel-check.py`: the wheel check and its tests.

# Semgrep rules

Each rule is a YAML file. Its fixture has the same name with a JavaScript extension, and it marks the lines the rule
must flag with `ruleid:` and the lines it must not flag with `ok:`. The `semgrep-rule-tests` gate runs the fixtures, and
the `semgrep` gate excludes this directory so that the fixtures are never scanned as code.

- [no-eval.yaml](no-eval.yaml) and [no-eval.mjs](no-eval.mjs) — `eval` runs a string as code.
- [no-function-constructor.yaml](no-function-constructor.yaml) and
  [no-function-constructor.mjs](no-function-constructor.mjs) — the `Function` constructor compiles a string as code.
- [no-shell-child-process.yaml](no-shell-child-process.yaml) and
  [no-shell-child-process.mjs](no-shell-child-process.mjs) — a command that a shell runs.
- [no-unsafe-deserialization.yaml](no-unsafe-deserialization.yaml) and
  [no-unsafe-deserialization.mjs](no-unsafe-deserialization.mjs) — `unserialize` runs code from its input.
- [no-hard-coded-secret.yaml](no-hard-coded-secret.yaml) and [no-hard-coded-secret.mjs](no-hard-coded-secret.mjs) — a
  credential written into source.

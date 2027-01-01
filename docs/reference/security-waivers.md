# Security waivers

This page records each override that changes a dependency's resolved version, with the reason for it. No audit waiver is
active. `pip-audit` and `pnpm audit` report no finding that is ignored, and no gate skips an audit.

## pnpm overrides

These overrides are in `pnpm-workspace.yaml`. Each one holds a transitive dependency at a patched release, so that
`pnpm audit --audit-level=low` passes.

- `js-yaml` 4.3.3, for versions from 4.0.0 up to but not including 4.3.3: `@commitlint/load` reaches 4.3.2 through
  `cosmiconfig`, which has advisory GHSA-2xrw-5p2q-h55j. The direct `js-yaml` 5.4.1 pin is outside that range.
- `katex` 0.18.10: a transitive dependency, held at the release the lock already resolves.
- `markdown-it` 15.0.3: a transitive dependency, held at the release the lock already resolves.
- `smol-toml` 1.9.1: a transitive dependency, held at the release the lock already resolves.

## uv overrides

These overrides are in `[tool.uv]` in `pyproject.toml`. They hold Semgrep's transitive dependencies at releases that
pip-audit reports clean. Each release is at least seven days old, the floor that `exclude-newer` enforces.

- `mcp` 1.30.0: semgrep 1.182.0 asks for `mcp` 1.29.0, which has known advisories CVE-2026-115563, CVE-2026-59951,
  CVE-2026-116684, CVE-2026-116685, and CVE-2026-116686.
- `wcmatch` 13.0.0: semgrep 1.182.0 asks for `wcmatch` 8.x, which has known advisories CVE-2026-132276 and
  CVE-2026-141598.
- `opentelemetry-api` 1.45.2: semgrep 1.182.0 asks for `opentelemetry-api` 1.37.0, which has known advisories
  CVE-2026-114603 and CVE-2026-126360. The other OpenTelemetry packages move with the api package: `opentelemetry-sdk`,
  `opentelemetry-exporter-otlp-proto-http`, `opentelemetry-exporter-otlp-proto-common`, and `opentelemetry-proto` at
  1.45.2; `opentelemetry-semantic-conventions`, `opentelemetry-instrumentation`,
  `opentelemetry-instrumentation-requests`, `opentelemetry-instrumentation-threading`, and `opentelemetry-util-http` at
  0.66b2.

An override is removed when the upstream release that Semgrep needs is clean without it. Removing one is a change of its
own, with its own audit run.

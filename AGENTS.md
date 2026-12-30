# py-typekit: agent instructions

py-typekit is a zero-dependency, strictly typed Python 3.14 library of functional primitives. See [README.md](README.md)
for the public description. It is one of seven `ose-projects` repositories, a navigation label only; see
[related repositories](docs/README.md#project-context).

Write clear, simple, and natural English that non-native speakers can follow, including in replies.

## Library

`src/typekit/` holds `result.py` (`Ok`, `Err`, `Result`, and the curried `map`, `map_err`, `flat_map`, `flat_map_err`,
`tap`, `tap_err`), `option.py` (`Some`, `Option`, `from_optional`, and the curried `map`, `flat_map`, `tap`, `ok_or`),
`boundary.py` (`attempt`, the one `except` in the package), and `pipeline.py` (`pipe`, one to nine stages, with its
overloads in `pipeline.pyi`). `__all__` lists exactly ten names. Consumers reach the combinators through their modules,
`from typekit import option, result`, so none shadows the builtin `map`. A runtime dependency is never added.

## Build and Test Commands

```text
pnpm run test:quick                        # typecheck, lint, unit tests, behaviour coverage
pnpm run test:unit                         # unit tests, with the coverage report
pnpm run test:integration                  # integration tests, including the installed-wheel run
pnpm run test:behaviour:coverage           # behaviour coverage
pnpm run typecheck                         # pyright, strict
pnpm run lint                              # oxlint, ruff format check, ruff check
pnpm run format:check                      # oxfmt, check only
uv run pytest                              # all tests, no coverage
./rhino gate run --surface pull-request    # every gate the pull-request check runs
```

`repo-config.yml` is the one gate registry. The husky hooks and the aggregate command dispatch it through
`./rhino gate run --surface <surface>`. Hosted jobs select entries with `--entry`; when a gate changes, keep those
selections aligned with the pull-request surface. The [gate inventory](docs/reference/gate-inventory.md) lists each
gate, its surfaces, and its rule.

`pre-commit` formats staged files and refuses protected or machine-local paths. `pre-push` runs only the leak scan. The
pull-request surface runs the tests, the 100% branch coverage floor, the 99% per-file floor for the scripts under
`scripts/`, and the link, word, line-length, format, lint, type, audit, shell, Semgrep, toolchain, and Mermaid checks.

`./rhino` runs the RHINO release that `rhino.lock` pins, and it verifies that release before running. Exit `125` means
the wrapper refused to run. This repository pins RHINO only: no HIPPO and no FERRET.

## Testing

Work test-first: write a failing test, see it fail, make it pass, then refactor. The suite spans unit and integration
tests. Unit tests are hermetic. They do not touch the file system, the network, a process, the wall clock, or the
environment, and ruff bans those APIs in the unit layer. Integration tests may touch the machine.

Gherkin scenarios in `specs/behaviours/` are the behaviour corpus. pytest-bdd binds each scenario to its tests, and the
behaviour coverage gate checks that binding.

Branch coverage over `typekit` has a 100% floor, measured with coverage.py, and it has no coverage exclusion. Pyright
runs in strict mode.

## Tooling Pins

- Python 3.14.11 is pinned in `.python-version` and `.mise.toml`. uv 0.13.1 installs the locked dev dependencies in
  `uv.lock`: coverage, pyright, pytest, pytest-bdd, ruff, pip-audit, semgrep, and uv-build.
- Node 24.24.0, pnpm 12.29.0, and ShellCheck 0.11.0 are pinned in `.mise.toml`. `packageManager` in `package.json` pins
  pnpm too.
- pnpm installs repository tooling only: oxfmt, oxlint, TypeScript, markdownlint-cli2, commitlint, and husky. Node is
  never part of the library, its wheel, or its Python dependencies.
- RHINO is pinned in `rhino.lock`. Change a pin only in its own change, with its own verification.

## Delivery

- Every change starts in a task worktree at `worktrees/<task>`, never in a sibling directory.
- Commit with Conventional Commits. The commit-message gate checks each message.
- Open a pull request. Merge it by squash, and only after the `quality-gate` check passes on its head.
- Before every push and every merge, run a leak review of the head from a command center, such as ose-private. A review
  of an older head does not count.
- An agent merges only a pull request that has been ready for review for at least 30 minutes.

## Safety Rules

- This repository is public. Everything pushed is public, including commit messages, branch names, and pull-request
  text.
- Never commit or print secrets, tokens, passwords, or keys.
- Never open `.env` files, files under `secrets/` or `credentials/`, `agent-context.local.yml`, or
  `repo-config.local.yml`. Those files are never committed.
- Never connect to a production data store. Hand the human the query text to run instead.
- Keep machine-specific values out of tracked files: no home directory paths, host names, LAN addresses, or private
  details. Name a private repository only by its name.
- Run the outbound screen in `scripts/public-safety/` before anything leaves this machine.
- Never delete an unlanded branch or stash.
- Never bypass a hook or a gate. Do not skip a check, use `--no-verify`, or loosen a threshold.
- The library has zero runtime dependencies. Keep it that way.

## Documents

- Keep every Markdown line within 120 columns. The markdown-line-length gate checks it.
- Draw each conceptual diagram as a Mermaid block. Do not use ASCII-art diagrams, images, or inline HTML.
- Keep this file within 1000 words.

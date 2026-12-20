# py-typekit

py-typekit is a zero-dependency, strictly typed Python 3.14 library of functional primitives. See
[README.md](README.md). It is one of eight `ose-projects` repositories, a navigation label only; see
[related repositories](docs/README.md#project-context).

For English writing, including replies, use clear, simple, and natural English that is easy for non-native speakers to
understand. Follow [Content Quality](repo-governance/conventions/writing/content-quality.md).

## Library

`src/typekit/` holds `result.py` (`Ok`, `Err`, `Result`, and the curried `map`, `map_err`, `flat_map`, `flat_map_err`,
`tap`, `tap_err`), `option.py` (`Some`, `Option`, `from_optional`, and the curried `map`, `flat_map`, `tap`, `ok_or`),
`boundary.py` (`attempt`, the one `except` in the package), and `pipeline.py` (`pipe`, one to nine stages, with its
overloads in `pipeline.pyi`). `__all__` lists exactly ten names; consumers reach the combinators through their modules,
`from typekit import option, result`, so none shadows the builtin `map`. A runtime dependency is never added.

## Gates

```text
pnpm run test:quick                        # unit tests, with the coverage report
pnpm run test:integration                  # integration tests
pnpm run test:e2e                          # end-to-end tests
pnpm run test:behaviour:coverage           # behaviour coverage
pnpm run lint                             # oxlint, strict, type-aware
pnpm run format:check                     # oxfmt, check only
uv run pytest                             # all tests, no coverage
./rhino gate run --surface pull-request   # every gate the pull-request check runs
```

`repo-config.yml` is the one gate registry. The husky hooks and aggregate command dispatch it through
`./rhino gate run --surface <surface>`. Hosted jobs select entries explicitly with `--entry`; when a hosted gate
changes, keep those selections aligned with the registered pull-request surface and verify execution in the hosted job
log. The [gate inventory](docs/reference/gate-inventory.md) lists each gate, its surfaces, and its rule.

`pre-commit` formats staged files and refuses protected or machine-local paths; `pre-push` runs only the leak scan. The
tests and the 100% branch coverage floor run at pull-request, with the link, word-budget, 120-column, oxfmt, oxlint,
TypeScript, dependency-audit, JavaScript-toolchain, generated-adapter, staged-path, and Mermaid checks.

`./rhino` installs the RHINO release `rhino.lock` pins and verifies it before running; exit `125` is the wrapper
refusing. This repository pins RHINO only: no HIPPO and no FERRET.

## Testing

Work test-first under [Test-Driven Development](repo-governance/development/quality/testing/test-driven-development.md).
The suite spans unit, integration, and end-to-end tests. Gherkin scenarios in `specs/behaviours/` are adopted, bound
with pytest-bdd. Branch coverage over `typekit` stays at 100%, measured with coverage.py directly, and it has no
coverage exclusion. Pyright runs in strict mode. The
[repository adapter](repo-governance/development/quality/stacks/repository-adapter.md) records these decisions.

## Tooling

uv provisions Python and the dev dependencies: pytest, coverage, pyright, and ruff. mise pins Node, and pnpm installs
repository tooling only — oxfmt, oxlint, TypeScript, markdownlint-cli2, and husky, as `devDependencies` of a private
`package.json` — and is never part of the library, its wheel, or its Python dependencies. `pnpm install` installs it and
the hooks.

## Delivery

Every change starts in a task worktree at `worktrees/<task>`, never a sibling directory, and lands through a pull
request merged by squash under [Pull Request Merge](repo-governance/development/workflow/pull-request-merge.md), once
the `quality-gate` check passes on its head. The [PR Leak Review](repo-governance/workflows/quality/pr-leak-review.md)
harness refuses any push or merge without a fresh `leak-reviewer` pass on that head. Everything pushed is public, so
commits, branch names, and pull-request text pass the `scripts/public-safety/` screen first. After the merge,
[Dev Artifact Clean-Up](repo-governance/workflows/maintenance/dev-artifact-clean-up.md) removes the worktree and task
branch and fast-forwards `main`.

## Documents

- Every Markdown line is at most 120 columns, and every conceptual diagram is an accessible Mermaid block, per
  [Markdown Prose Wrap](repo-governance/conventions/writing/markdown-prose-wrap.md) and
  [Diagrams](repo-governance/conventions/writing/diagrams.md): no ASCII-art diagram, image, or inline HTML.
- `AGENTS.md`, `CLAUDE.md`, and each `repo-governance/**/*.md` and `.agents/**/*.md` file hold 1000 words at most.
- Governed documents declare `description` and `when_to_use` front matter, per
  [Artifact Metadata](repo-governance/conventions/structure/artifact-metadata.md).
- Before any rule edit, follow [Rules Propagation](repo-governance/workflows/quality/rules-propagation.md). A later
  catalog change is taken only through [Adopt Artifact](repo-governance/workflows/adoption/adopt-artifact.md).
- Plans live under `plans/`, per the [Plans Convention](repo-governance/conventions/structure/plans.md).

## Machine-Local Files

- When a task needs another repository, a notes folder, or another machine, run `./rhino context list` first and never
  open or commit `agent-context.local.yml`, per
  [Local Agent Context](repo-governance/conventions/structure/local-agent-context.md).
- A person's models and efforts go in the ignored `repo-config.local.yml`, per
  [Local Configuration](repo-governance/conventions/structure/local-configuration.md).
- Remote compute goes only to machines that listing names, per
  [Remote Dispatch](repo-governance/development/workflow/resource-aware-development/004-remote-dispatch.md).
- Hooks generate agent adapters after a merge, a branch change, an install, and a session start; a rebase with local
  commits skips the merge hook, per
  [Adapter Generation Hooks](repo-governance/development/agents/harness-adapters/004-adapter-generation-hooks.md).
- Start Pi at the repository root, or its [policy guard](.pi/README.md) does not load.

## User Steps

Every agent, in any report, list, or question, hands the user only a step that needs the user's own access, presence, or
a new decision. A step the user already decided or approved, or one the agent's own access and tools can carry out, the
agent does and never lists as the user's; see
[Last-Resort Questions](repo-governance/development/agents/last-resort-questions.md).

An agent never connects to, queries, inspects, or changes a production data store directly; it hands the human query
text to run manually, per [Production Data Access](repo-governance/conventions/security/production-data-access.md).

## Governance and Agents

| Path               | Holds                                                                          |
| ------------------ | ------------------------------------------------------------------------------ |
| `repo-governance/` | principles, conventions, development standards, and workflows from `ose-rules` |
| `agents/`          | canonical agent definitions                                                    |
| `.agents/skills/`  | canonical skills, one directory each with a `SKILL.md`                         |

`./rhino harness adapters generate` renders the declared harness adapters from `agents/`, `.agents/skills/`, and
`repo-config.yml`; never hand-edit them. Agent adapters are generated on each machine and ignored by Git, so run it
after cloning and after the first pull past this rule; skill adapters and `CLAUDE.md` stay tracked. Dispatch every
create, modify, update, or delete of code or declarative configuration to the fitting `swe-*` agent, except a harness
without subagents or a tool repin, per [SWE Delegation](repo-governance/development/agents/swe-delegation.md).
`pr-review-*` agents run the PR Review gate; plan and docs agents run their workflows.

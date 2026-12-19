#!/usr/bin/env bash
# Format only paths the gate selected from the index or immutable review range.
set -euo pipefail

# uv creates the project environment at .venv unless told otherwise. A local apply formats a full index snapshot and
# refuses any file the formatter creates there, ignored paths included. The default keeps the environment in the user
# cache, outside every checkout. A caller that already sets UV_PROJECT_ENVIRONMENT keeps its value.
export UV_PROJECT_ENVIRONMENT="${UV_PROJECT_ENVIRONMENT:-${XDG_CACHE_HOME:-$HOME/.cache}/py-typekit/format-staged-venv}"

for file in "$@"; do
	# A selected path can be a deletion. It has no working-tree bytes to format,
	# and asking either formatter to read it turns a valid removal into a false
	# pre-commit failure.
	[[ -e "$file" || -L "$file" ]] || continue
	case "$file" in
	.claude/skills/catalog.json | .claude/skills/provenance.json)
		# These manifests are byte-for-byte output of `harness adapters generate`.
		# Reformatting them would make a generated adapter stale immediately.
		continue
		;;
	pnpm-lock.yaml) ;; # pnpm writes this lockfile, and oxfmt ignores it by default.
	*.md | *.json | *.yml | *.yaml | *.js | *.mjs | *.cjs | *.ts | *.tsx | *.jsx)
		# oxfmt comes from the locked node_modules (pnpm install). RHINO puts the launch root's
		# node_modules/.bin first on PATH, so the bare name resolves to that binary in any
		# checkout, including a replay checkout with no node_modules. A package runner is not used:
		# it resolves from the working directory and can fetch an unlocked version.
		# --no-error-on-unmatched-pattern: oxfmt 0.82.0 exits 2 when every path it is given is excluded by its ignore
		# rules, such as CHANGELOG.md or a SKILL.md under .claude/skills/. Those files are not formatted, which is the
		# intent. Any other formatter error, such as a parse failure, still exits non-zero.
		oxfmt --no-error-on-unmatched-pattern --write "$file"
		;;
	# ruff comes from the locked uv environment (uv.lock).
	*.py) uv run --locked ruff format --no-cache "$file" ;;
	*) ;;
	esac
done

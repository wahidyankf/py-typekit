#!/usr/bin/env bash
# check-wheel.sh — the `wheel-check` gate: build the wheel and prove it is typed, has no runtime dependency, and imports
# from an installed copy outside the repository.
#
# A consumer of py-typekit needs three things from the built wheel, and each is easy to lose without noticing:
#   1. `typekit/py.typed`, the marker that makes the consumer's Pyright read these types instead of treating the
#      package as untyped;
#   2. no `Requires-Dist` line in METADATA, because the library promises zero runtime dependencies (D10); and
#   3. an installed copy that `import typekit` loads from its own site-packages, not from this checkout.
#
# The wheel is built with the uv_build pinned in the synced environment, offline, so the gate needs no network. Run it
# through uv so that the locked environment is the one that builds:
#   uv run --locked bash scripts/check-wheel.sh
# Exit: 0 when every check passes; non-zero otherwise, naming what is wrong.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Everything is written into a throwaway directory, removed on every exit path, so the check leaves no `dist/` behind.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

uv build --wheel --no-build-isolation --offline --out-dir "${tmp}" "${root}"

wheels=("${tmp}"/*.whl)
if [[ "${#wheels[@]}" -ne 1 ]] || [[ ! -f "${wheels[0]}" ]]; then
	echo "check-wheel: expected exactly one wheel in the build output, found ${#wheels[@]}" >&2
	exit 1
fi
wheel="${wheels[0]}"

# Each listing is captured before it is searched. A `grep -q` that stops at its first match would otherwise close the
# pipe under `unzip`, whose SIGPIPE status `pipefail` turns into a false answer, a false pass for the second check.
#
# `unzip -l` prints the archive listing; the marker is the last column of its line.
listing="$(unzip -l "${wheel}")"
if ! grep -Eq '[[:space:]]typekit/py\.typed$' <<<"${listing}"; then
	echo "check-wheel: ${wheel##*/} does not list typekit/py.typed" >&2
	exit 1
fi

# `unzip -p` prints one member; the glob matches the single `<name>-<version>.dist-info/METADATA`.
metadata="$(unzip -p "${wheel}" '*.dist-info/METADATA')"
if grep -Eq '^Requires-Dist:' <<<"${metadata}"; then
	echo "check-wheel: ${wheel##*/} declares a runtime dependency (a Requires-Dist line in METADATA)" >&2
	exit 1
fi

# The installed copy lives in a fresh environment outside the checkout. The interpreter is the synced one, so the
# environment needs no index: the wheel has no dependency to fetch.
python="$(uv run --locked --no-sync python -c 'import sys; print(sys.executable)')"
uv venv --quiet --python "${python}" "${tmp}/venv"
uv pip install --quiet --offline --no-deps --python "${tmp}/venv/bin/python" "${wheel}"

run_dir="${tmp}/run"
mkdir "${run_dir}"
probe="$(cd "${run_dir}" && "${tmp}/venv/bin/python" -I -c 'import typekit; print(typekit.__file__)')"
case "${probe}" in
"${tmp}/venv/"*) ;;
*)
	echo "check-wheel: typekit imported from ${probe}, not from the installed wheel" >&2
	exit 1
	;;
esac

echo "check-wheel: ${wheel##*/} lists typekit/py.typed, declares no runtime dependency, and imports from its install"

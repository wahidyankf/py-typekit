#!/usr/bin/env bash
# check-shellcheck.sh — the `shellcheck` gate: every tracked shell file, Git hooks included, passes ShellCheck with every
# optional check enabled. The gate refuses any ShellCheck other than the pinned release, because a newer release can add
# a finding that an older one never reported.
set -euo pipefail

pinned="0.11.0"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${root}"

version="$(shellcheck --version | sed -n 's/^version: //p')"
if [[ "${version}" != "${pinned}" ]]; then
	echo "check-shellcheck: found ShellCheck ${version}; the gate pins ${pinned}" >&2
	exit 1
fi

# A tracked file is shell when its name ends in .sh, or when its first line is a shell shebang (the Git hooks).
files=()
while IFS= read -r -d '' name; do
	if [[ -f "${name}" ]] && { [[ "${name}" == *.sh ]] || head -n 1 "${name}" | grep -Eq '^#!.*[[:space:]/](ba|da|z|k)?sh([[:space:]]|$)'; }; then
		files+=("${name}")
	fi
done < <(git ls-files -z || true)

if [[ "${#files[@]}" -eq 0 ]]; then
	echo "check-shellcheck: no tracked shell file was found" >&2
	exit 1
fi

shellcheck --enable=all --external-sources --source-path=SCRIPTDIR "${files[@]}"
echo "check-shellcheck: ${#files[@]} shell files pass ShellCheck ${pinned} with every check enabled"

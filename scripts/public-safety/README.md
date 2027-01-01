# Public Safety

This repository is published, so everything it emits — file contents, file names, commit messages, branch names, tags,
release notes — is outbound material. This directory is the gate that screens all of it. The local `pre-push` hook runs
its range screen. The `pull-request` gate runs its tree, message, and range screens, and the `main` gate runs its `main`
screen.

Two entry files and the set they read, deliberately separate. The logic lives in `scripts/lib/public-safety/`:

| File                              | Owns                                                                |
| --------------------------------- | ------------------------------------------------------------------- |
| `scripts/check-public-safety.mjs` | what is outbound at a given surface                                 |
| `scripts/outbound-preflight.mjs`  | whether any of it is prohibited                                     |
| `shape-terms.txt`                 | the generic private-metadata shapes screened for, alongside secrets |

The split is what lets the leaf be tested with synthetic inputs and no repository at all, and it is why the leaf never
runs `git`.

## The Gate

```bash
RHINO_GATE_SURFACE=<commit-msg|pre-commit|pre-push|pull-request|main> node scripts/check-public-safety.mjs
```

The surface arrives in the environment and nowhere else. A missing or unknown value is a protocol failure, not a
default. A gate that infers its own surface will eventually infer a weaker one, and that is exactly the case where
inferring is expensive.

| Surface        | Outbound at that moment                                                         |
| -------------- | ------------------------------------------------------------------------------- |
| `commit-msg`   | the declared message text and current ref name                                  |
| `pre-commit`   | the tracked tree and its names, then the staged additions                       |
| `pre-push`     | one declared immutable range: IDs, messages, names, and each commit's additions |
| `pull-request` | the declared tree, message, and range gates replayed independently              |
| `main`         | the ref, the head commit message, and the checked-out tree                      |

The registry never calls the `pre-commit` or `commit-msg` surface, so those rows describe what the gate screens if a
surface asks for it.

A range is screened commit by commit, never as its final files: a value one commit adds and the next deletes is still in
every clone. Each commit contributes only the lines it added, at the line numbers they occupy, labelled
`<commit>/<path>:<line>`; a merge contributes what it resolved beyond the automatic merge. Content the range did not add
is not screened again.

A symbolic link is screened as the target text Git records for it, wherever it points. The tree and staged screens read
that text from the index, and the range screen reads it from each commit.

`pre-commit` screens the whole tracked tree, not only the change. A leak that is already committed does not become safe
because this particular commit did not introduce it.

## The Leaf

```bash
node scripts/outbound-preflight.mjs --surface <surface> \
  [--text <string>]... [--file <path>]... [--file-list <path>]... [--names-list <path>]... \
  [--terms <path>]
```

| Exit | Meaning    | What it means for publication  |
| ---: | ---------- | ------------------------------ |
|    0 | clean      | may proceed                    |
|    1 | blocked    | must not proceed; a finding    |
|    2 | scan error | must not proceed; not screened |

`1` and `2` are both refusals. They differ only in whether we know what is wrong. A scan that failed to run never counts
as a pass, and there is no allowlist, suppression, or bypass for either.

Leaf surfaces are `baseline`, `diff`, `commit`, `ref`, `pull-request`, `release`, and `logs`. A surface outside that set
exits `2`, and so does a surface given no input.

## How It Screens

Two layers, in this order:

1. **Shape screening.** Each input is matched against `shape-terms.txt`. The input's own path is screened too: a
   prohibited path is never printed, and appears as `<blocked-path>` instead.
2. **Credential scanning.** TruffleHog `v3.97.1`, pinned by SHA-256, downloaded once into a cache outside the
   repository, verified before extraction, and run offline with
   `--no-verification --no-update --fail --fail-on-scan-errors`. The scanner is extracted into a temporary directory
   beside the cache, stamped with the digest of the extracted binary, and published by one atomic rename; a cached
   scanner without a matching stamp is refused.

Before either layer touches real material, a **canary** runs: an inert, unissued token-shaped marker assembled at run
time and scanned by the pinned scanner with verification disabled. The canary must produce a real detection while
sanitized output contains none of the marker. Missing detection, scanner errors, or disclosure block as scan errors;
temporary canary data is removed before continuation. It creates and reads no private key.

## The Shape Set

`shape-terms.txt` holds shapes, never values: an absolute home directory, a private address range, an internal hostname
suffix. It is published, so a denylist of real names would publish exactly what it exists to protect.

The shapes name machines, not ranges or identifiers. A private-range CIDR network prefix — last octet `0` followed by a
prefix length — is left alone, because a range reads the same on every network that uses it; a bare address, a port, a
URL path, and a prefix with host bits set still match. An underscore continues a token on both sides of a hostname, so a
dotted API member that starts with a suffix word is code, not a host.

A workspace that must also screen for named private identifiers keeps that list outside every public checkout and passes
it with `--terms`. That second layer is the owner's, not this repository's.

The set is validated before it is trusted. A set that is missing, unreadable, empty, only comments, malformed, or
holding a credential-shaped value makes the leaf exit `2`. An empty set is refused on purpose: nothing separates it from
"this repository has nothing to screen for" — the one answer that would be wrong.

## Output

The entire diagnostic vocabulary is four fields:

```text
[public-safety] <status> <detector> <path>:<line>
```

`status` is `finding`, `scan-error`, or `blocked`; `detector` is a class name from the shape set or a TruffleHog
detector name; `path` is the input as the caller named it, screened, and never the temporary copy a scanner read; `line`
is an integer.

None of the following ever appears — not on stdout, not on stderr, not in a temporary file, not in evidence: text that
matched, the values of terms, decoder output, verification errors, commit author data, or raw scanner JSON. The
scanner's raw output passes over a pipe held only in memory to a strict extractor of named fields, and nothing else
survives; an unrecognized record shape counts as a scan error, and a scan error blocks.

## What Is Prohibited

Secrets and credentials; personal data that was never meant to be public; absolute home paths of maintainers; internal
hostnames, addresses, and topology; identifiers of private repositories; and raw detector output from which any of these
could be recovered. The one exception, a private repository name its owner deliberately made public, is defined in
Public Outbound Safety (the command center's convention, section what is prohibited).

Make examples safe by swapping in semantic placeholders — `<api-token>`, `<private-host>`, `<repository-path>`. When a
placeholder would destroy what the artifact means, the artifact has no place in a public repository.

## Tests

```bash
node --test scripts/check-public-safety.test.mjs \
  "scripts/outbound-preflight*.test.mjs" \
  "scripts/lib/public-safety/*.test.mjs"
```

This is the `public-safety-tests` gate. Each test file sits beside the module it covers, and the suite uses only
`node:test`:

- `scripts/outbound-preflight*.test.mjs`: the leaf through its entry. It covers exit codes, term-set refusals, the seven
  surfaces, file and name lists, the cached scanner and its stamp, canary faults, and signals.
- `scripts/check-public-safety.test.mjs` and `scripts/lib/public-safety/check.test.mjs`: the gate through its entry. It
  covers the five surfaces, the refusals for an unset or unknown surface, pre-commit, pre-push, pull-request, main,
  commit-msg, and a listing that fails.
- `scripts/lib/public-safety/history.test.mjs`: range history, commit by commit.
- `scripts/public-safety-wiring.test.mjs`: the gate entries in `repo-config.yml` run these entries.

The leaf needs `git`, `grep`, `sort`, `mv`, `chmod`, `tar`, `curl`, `jq`, and a SHA-256 tool on `PATH`. The pinned
TruffleHog build is cached outside the repository.

Every probe value is assembled at run time from fragments, so no string that this repository's own gate would flag
exists in any test file. A test that hardcoded one would block the commit that added it. `assertAbsent` reports only the
value's length on failure: naming the value would make a failing test the disclosure the test prevents.

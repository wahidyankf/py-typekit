import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkWith,
  workflowRunning,
  WORKFLOW,
} from "./js-toolchain-fixtures.mjs";

const CLEAN = null;
const UNFROZEN = "installs without --frozen-lockfile";
const FORM = "in a form other than one simple command";
const UNREADABLE = "cannot read";

/**
 * Runs one hosted step that runs the command, and asserts the finding it draws.
 * @param {string} command
 * @param {string | null} expected - a fragment of the finding, or null for a clean run
 */
function assertStep(command, expected) {
  const run = checkWith({ [WORKFLOW]: workflowRunning(command) });
  const detail = `${command}: ${run.stderr}`;
  if (expected === null) {
    assert.equal(run.status, 0, detail);
  } else {
    assert.equal(run.status, 1, detail);
    assert.ok(run.stderr.includes(expected), detail);
  }
}

// [prefix before the install, the finding for a frozen install, the finding for an unfrozen one]. A canonical launcher
// keeps a frozen install a simple command; any other launcher makes it a form the checker does not accept.
/** @type {Array<[string, string | null, string | null]>} */
const WRAPPERS = [
  ["", CLEAN, UNFROZEN],
  ["FOO=1 BAR=2 ", CLEAN, UNFROZEN],
  ["env FOO=1 ", CLEAN, UNFROZEN],
  ["env -i ", CLEAN, UNFROZEN],
  ["env -u HOME ", CLEAN, UNFROZEN],
  ["env --unset=HOME ", CLEAN, UNFROZEN],
  ["env -- ", CLEAN, UNFROZEN],
  ["env -iv ", CLEAN, UNFROZEN],
  ["env -C /tmp ", CLEAN, UNFROZEN],
  ["env -Cx ", CLEAN, UNFROZEN],
  ["env --chdir=/tmp ", CLEAN, UNFROZEN],
  ["env --debug ", CLEAN, UNFROZEN],
  ["env --null ", CLEAN, CLEAN],
  ["env --ignore-signal=INT ", CLEAN, UNFROZEN],
  ["env --default-signal ", CLEAN, UNFROZEN],
  ['env -S "a b" ', CLEAN, CLEAN],
  ["sudo -E ", CLEAN, UNFROZEN],
  ["sudo -u root ", CLEAN, UNFROZEN],
  ["sudo -g wheel ", CLEAN, UNFROZEN],
  ["sudo FOO=1 ", CLEAN, UNFROZEN],
  ["sudo -- ", CLEAN, UNFROZEN],
  ["sudo --user=root ", CLEAN, UNFROZEN],
  ["sudo -n -H ", CLEAN, UNFROZEN],
  ["timeout 10 ", CLEAN, UNFROZEN],
  ["timeout -s KILL 10 ", CLEAN, UNFROZEN],
  ["timeout -sKILL 10 ", CLEAN, UNFROZEN],
  ["timeout -k 1s 10 ", CLEAN, UNFROZEN],
  ["timeout --kill-after=1 10 ", CLEAN, UNFROZEN],
  ["timeout --signal=TERM 10 ", CLEAN, UNFROZEN],
  ["timeout -v 10 ", CLEAN, UNFROZEN],
  ["timeout -- 10 ", CLEAN, UNFROZEN],
  ["timeout 1.5m ", CLEAN, UNFROZEN],
  ["nice -n 5 ", CLEAN, UNFROZEN],
  ["nice -n5 ", CLEAN, UNFROZEN],
  ["nice --adjustment=2 ", CLEAN, UNFROZEN],
  ["nice ", CLEAN, UNFROZEN],
  ["nice -- ", CLEAN, UNFROZEN],
  ["ionice -c 2 -n 4 ", FORM, UNFROZEN],
  ["ionice -t ", FORM, UNFROZEN],
  ["hippo run -- ", CLEAN, UNFROZEN],
  ["hippo run --class ephemeral -- ", CLEAN, UNFROZEN],
  ["hippo --class ephemeral run -- ", CLEAN, UNFROZEN],
  ["hippo run --disk-path=. -- ", CLEAN, UNFROZEN],
  ["hippo run --help=false -- ", CLEAN, UNFROZEN],
  ["time ", CLEAN, UNFROZEN],
  ["time -p ", CLEAN, UNFROZEN],
  ["command ", CLEAN, UNFROZEN],
  ["command -p ", CLEAN, UNFROZEN],
  ["command -pp ", CLEAN, UNFROZEN],
  ["exec ", FORM, UNFROZEN],
  ["exec -a name ", FORM, UNFROZEN],
  ["flock /tmp/lock ", FORM, UNFROZEN],
  ["flock -w 5 /tmp/lock -- ", CLEAN, CLEAN],
  ["flock -E 3 /tmp/lock ", FORM, UNFROZEN],
  ["nohup ", FORM, UNFROZEN],
  ["setsid ", FORM, UNFROZEN],
  ["stdbuf -o0 ", FORM, UNFROZEN],
  ["stdbuf -i0 -e0 ", FORM, UNFROZEN],
  ["doas -u root ", FORM, UNFROZEN],
  ["doas -C /tmp ", FORM, UNFROZEN],
  ["xargs -n1 ", FORM, UNFROZEN],
  ["xargs -- ", FORM, UNFROZEN],
  ["xargs -0 -P 2 ", FORM, UNFROZEN],
  ["corepack ", CLEAN, UNFROZEN],
  ["corepack --version ", CLEAN, UNFROZEN],
  ["npx -p pnpm ", FORM, UNFROZEN],
  ["npx -- ", FORM, UNFROZEN],
  ["pnpx ", FORM, UNFROZEN],
  ["! ", FORM, UNFROZEN],
  ["{ ", CLEAN, UNFROZEN],
  ["if true; then ", FORM, UNFROZEN],
];

/**
 * Runs every case and reports all the mismatches together, so one failure does not hide the rest.
 * @param {Array<[string, string | null]>} cases
 */
function assertAll(cases) {
  const problems = [];
  for (const [command, expected] of cases) {
    const run = checkWith({ [WORKFLOW]: workflowRunning(command) });
    const found = run.status === 0 ? null : run.stderr;
    const ok =
      expected === null
        ? run.status === 0
        : run.status === 1 && run.stderr.includes(expected);
    if (!ok) {
      problems.push(
        `${JSON.stringify(command)} expected ${String(expected)} got ${JSON.stringify(found)}`,
      );
    }
  }
  assert.deepEqual(problems, []);
}

const NESTING_DEPTH = 17;

/**
 * The two cases of one launcher: its frozen install, and its unfrozen one.
 * @param {string} prefix
 * @param {string | null} frozen
 * @param {string | null} unfrozen
 * @returns {Array<[string, string | null]>}
 */
function launcherCases(prefix, frozen, unfrozen) {
  return [
    [`${prefix}pnpm install --frozen-lockfile`, frozen],
    [`${prefix}pnpm install`, unfrozen],
  ];
}

await test("an install behind each launcher is judged by whether the launcher keeps it a simple command", () => {
  const cases = WRAPPERS.flatMap(([prefix, frozen, unfrozen]) =>
    launcherCases(prefix, frozen, unfrozen),
  );
  assertAll(cases);
});

await test("a shell payload is read from its quoted command, and an unquoted one installs nothing", () => {
  assertStep("bash -c 'pnpm install --frozen-lockfile'", CLEAN);
  assertStep('bash -c "pnpm install"', UNFROZEN);
  assertStep("sh -c 'pnpm install --frozen-lockfile'", CLEAN);
  assertStep("bash -c", CLEAN);
  assertStep("bash --rcfile x -c 'pnpm install --frozen-lockfile'", CLEAN);
  assertStep("bash -O extglob -c 'pnpm install --frozen-lockfile'", CLEAN);
  assertStep("bash -c 'echo $(pnpm install)'", UNFROZEN);
  assertStep("bash -c 'sh -c \"bash -c pnpm install\"'", CLEAN);
  assertStep('eval "pnpm install"', UNFROZEN);
  assertStep("npx -c 'pnpm install'", UNFROZEN);
  assertStep("watch -n 2 pnpm install", UNFROZEN);
});

await test("shell syntax that is read, quoted, substituted, or redirected is judged by the command inside it", () => {
  /** @type {Array<[string, string | null]>} */
  const cases = [
    [String.raw`echo $'a\tb'`, CLEAN],
    ['echo $"text"', CLEAN],
    ['echo "$(pnpm install)"', UNFROZEN],
    ["echo $(( 1 + 2 ))", CLEAN],
    ["echo $((1+(2*3)))", CLEAN],
    ['echo "unterminated', UNREADABLE],
    ["echo 'unterminated", UNREADABLE],
    ["echo $(unterminated", UNREADABLE],
    [`echo \${VAR:-default}`, CLEAN],
    [`echo \${VAR`, UNREADABLE],
    ["echo `date`", CLEAN],
    ["echo `date", UNREADABLE],
    ["cat <<EOF\nhi\nEOF", CLEAN],
    ["cat <<-EOF\n\thi\n\tEOF", CLEAN],
    ["cat <<'EOF'\n$x\nEOF", CLEAN],
    ["cat <<EOF", CLEAN],
    ['cat << "EOF"\nx\nEOF', CLEAN],
    ["cat <<EOF\nhi", CLEAN],
    ["pnpm install --frozen-lockfile > out.txt", FORM],
    ["pnpm install 2>&1 | tee log", UNFROZEN],
    ["pnpm install --frozen-lockfile && echo ok", FORM],
    ["pnpm install --frozen-lockfile; echo ok", FORM],
    ["pnpm install --frozen-lockfile &", FORM],
    ["echo a; ; echo b", CLEAN],
    ["(pnpm install --frozen-lockfile)", CLEAN],
    ["{ pnpm install --frozen-lockfile; }", CLEAN],
    ["echo a # pnpm install", CLEAN],
    ["echo a#b", CLEAN],
    [String.raw`echo "a\"b"`, CLEAN],
    ['echo "$(echo "nested $(echo x)")"', CLEAN],
    ["FOO=$(date) pnpm install --frozen-lockfile", FORM],
    ["pnpm install --frozen-lockfile $(echo x)", FORM],
    ["pnpm install --frozen-lockfile -- --frozen", CLEAN],
    ["pnpm install '--frozen-lockfile'", CLEAN],
    ['pnpm install "--frozen-lockfile"', CLEAN],
    ["pnpm install --frozen-$(echo lockfile)", UNFROZEN],
    [
      "pnpm install --frozen-lockfile && exit 0 ; x=1 y=2 pnpm install",
      UNFROZEN,
    ],
    ["echo $?", CLEAN],
    [`echo \${#VAR}`, CLEAN],
    [`echo "\${VAR:-$(date)}"`, CLEAN],
    ["echo $((2#11))", CLEAN],
    ["echo $((x))", CLEAN],
    [`echo "\${`, UNREADABLE],
    ["echo $((1 + ", UNREADABLE],
    ['echo "$((1+2)"', UNREADABLE],
  ];
  assertAll(cases);
});

await test("a nested shell payload deeper than the checker reads is refused as unreadable", () => {
  let command = "pnpm install";
  for (let depth = 0; depth < NESTING_DEPTH; depth += 1) {
    command = `bash -c '${command}'`;
  }
  assertStep(command, UNREADABLE);
});

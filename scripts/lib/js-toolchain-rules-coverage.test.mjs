import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  checkWith,
  root,
  workflowRunning,
  workflowWithSteps,
  WORKFLOW,
} from "./js-toolchain-fixtures.mjs";

const CLEAN = null;
const UNFROZEN = "installs without --frozen-lockfile";
const FORM = "in a form other than one simple command";
const UNREADABLE = "cannot read";
const RETIRE =
  "      - run: 'python3 -I -B scripts/retire-ci-node-npm.py \"$(command -v mise)\"'";
const MISE_NODE = "      - run: mise install node pnpm";

/**
 * Escapes text so it reads back unchanged as one shell word: each backslash and each space gets a backslash.
 * @param {string} text
 * @returns {string}
 */
function escapeWord(text) {
  return text.replaceAll("\\", String.raw`\\`).replaceAll(" ", String.raw`\ `);
}

/**
 * Wraps a command in the given number of bash -c payloads. Backslash escaping keeps each level's growth small.
 * @param {number} depth
 * @param {string} inner
 * @returns {string}
 */
function chain(depth, inner) {
  let command = inner;
  for (let level = 0; level < depth; level += 1) {
    command = `bash -c ${escapeWord(command)}`;
  }
  return command;
}

/**
 * Runs each case, reporting every mismatch together.
 * @param {Array<[string, Record<string, string>, string | null]>} cases
 */
function assertAll(cases) {
  const problems = [];
  for (const [label, changes, expected] of cases) {
    const run = checkWith(changes);
    const ok =
      expected === CLEAN
        ? run.status === 0
        : run.status === 1 && run.stderr.includes(expected);
    if (!ok) {
      problems.push(
        `${label} expected ${String(expected)}, got ${JSON.stringify(run.status === 0 ? null : run.stderr)}`,
      );
    }
  }
  assert.deepEqual(problems, []);
}

/**
 * A hosted workflow with one job of the given YAML lines.
 * @param {...string} lines
 * @returns {Record<string, string>}
 */
function steps(...lines) {
  return { [WORKFLOW]: workflowWithSteps(...lines) };
}

/**
 * A hosted workflow whose one step runs the command.
 * @param {string} command
 * @returns {Record<string, string>}
 */
function running(command) {
  return { [WORKFLOW]: workflowRunning(command) };
}

const DEPTH_LIMIT = 16;
const DEPTH_PAST_LIMIT = 17;
const JSON_INDENT = 2;

/**
 * An oxlint config with every category set, and the given lines as its rules.
 * @param {string} lines
 * @returns {string}
 */
function config(lines) {
  return `{\n  "categories": { "correctness": "error", "suspicious": "error", "pedantic": "error", "perf": "error", "style": "error", "restriction": "error", "nursery": "error" },\n${lines}\n}\n`;
}

await test("a launcher that takes its command from an option is judged by that command", () => {
  assertAll([
    [
      "flock -c with an unfrozen install",
      running("flock -c 'pnpm install' /tmp/l"),
      UNFROZEN,
    ],
    [
      "flock -c with a frozen install",
      running("flock -c 'pnpm install --frozen-lockfile' /tmp/l"),
      FORM,
    ],
    [
      "flock --command with an unfrozen install",
      running("flock --command 'pnpm install' /tmp/l"),
      UNFROZEN,
    ],
    [
      "flock after its double dash",
      running("flock -- /tmp/l pnpm install"),
      UNFROZEN,
    ],
    [
      "flock after its double dash, frozen",
      running("flock -- /tmp/l pnpm install --frozen-lockfile"),
      FORM,
    ],
    [
      "pnpm exec with an option before its command",
      running("pnpm exec -r pnpm install"),
      UNFROZEN,
    ],
    [
      "npx with a call option",
      running("npx --call='pnpm install' x"),
      UNFROZEN,
    ],
    [
      "watch after its double dash",
      running("watch -n 2 -- pnpm install"),
      UNFROZEN,
    ],
    [
      "env with a split-string option",
      running("env --split-string='pnpm install'"),
      UNFROZEN,
    ],
    [
      "env with an attached split-string",
      running("env -S'pnpm install'"),
      UNFROZEN,
    ],
    [
      "env with a split-string flag and value",
      running("env -S 'pnpm install --frozen-lockfile'"),
      FORM,
    ],
  ]);
});

await test("arithmetic with quotes, and arithmetic that never closes, are judged as the scanner reads them", () => {
  assertAll([
    [
      "a quoted escape in arithmetic",
      running(String.raw`echo $(( "a\"b" ))`),
      CLEAN,
    ],
    [
      "an unterminated quote in arithmetic",
      running('echo $(( "unterminated ))'),
      UNREADABLE,
    ],
    ["an arithmetic that never closes", running("echo $((1 + 2"), UNREADABLE],
    [
      "a substitution in quoted arithmetic that never closes",
      running('echo $(( "$(x )'),
      UNREADABLE,
    ],
  ]);
});

await test("a nested shell payload is read up to the depth limit, and refused past it", () => {
  assertAll([
    [
      "sixteen levels of payload",
      running(chain(DEPTH_LIMIT, "pnpm install")),
      UNFROZEN,
    ],
    [
      "seventeen levels of payload",
      running(chain(DEPTH_PAST_LIMIT, "pnpm install")),
      UNREADABLE,
    ],
    [
      "seventeen levels of frozen payload after the retirement",
      steps(
        MISE_NODE,
        RETIRE,
        `      - run: ${JSON.stringify(chain(DEPTH_PAST_LIMIT, "pnpm install --frozen-lockfile"))}`,
      ),
      "does not run pnpm install --frozen-lockfile directly after the retirement step",
    ],
    [
      "a frozen payload after the retirement, at depth one",
      steps(
        MISE_NODE,
        RETIRE,
        `      - run: ${JSON.stringify(chain(1, "pnpm install --frozen-lockfile"))}`,
      ),
      CLEAN,
    ],
  ]);
});

await test("a YAML timestamp is a value the checker keeps as it is", () => {
  assertAll([
    [
      "a timestamp in a workflow",
      {
        [WORKFLOW]:
          "name: Case\non: push\nreleased: 2026-12-30\njobs:\n  case:\n    runs-on: x\n    steps:\n      - run: echo hi\n",
      },
      CLEAN,
    ],
  ]);
});

await test("a disabled rule with no class heading above it is refused when the heading is a label, a blank line, or nothing", () => {
  assertAll([
    [
      "a label that is not a class",
      {
        ".oxlintrc.json": config(
          '  // (z) not a class\n  "rules": {\n    "foo/bar": "off"\n  }',
        ),
      },
      "turns a rule off with no class heading above it",
    ],
    [
      "a blank line above the rule",
      { ".oxlintrc.json": config('  "rules": {\n\n    "foo/bar": "off"\n  }') },
      "turns a rule off with no class heading above it",
    ],
    [
      "no heading anywhere above the rule",
      { ".oxlintrc.json": config('  "rules": {\n    "foo/bar": "off"\n  }') },
      "turns a rule off with no class heading above it",
    ],
  ]);
});

await test("a timestamp and a plain value inside a merge are read without changing them", () => {
  assertAll([
    [
      "a date as a merge source value",
      {
        [WORKFLOW]:
          "name: Case\non: push\nreleased: 2026-12-30\njobs:\n  case:\n    <<: { runs-on: x }\n    steps:\n      - run: echo hi\n",
      },
      CLEAN,
    ],
  ]);
});

await test("launchers with no command after their options, and options of each launcher, are read as the checker reads them", () => {
  assertAll([
    ["nice with its value and no command", running("nice -n 5"), CLEAN],
    [
      "ionice with its values and no command",
      running("ionice -c 2 -n 4"),
      CLEAN,
    ],
    ["flock with only a lock file", running("flock /tmp/lock"), CLEAN],
    [
      "flock with a flag before its command",
      running("flock -x /tmp/lock pnpm install"),
      UNFROZEN,
    ],
    [
      "flock with a flag before its payload",
      running("flock -x -c 'pnpm install' /tmp/l"),
      UNFROZEN,
    ],
    [
      "flock with a valued option before its payload",
      running("flock -w 5 -c 'pnpm install' /tmp/l"),
      UNFROZEN,
    ],
    ["npx with a flag and no command", running("npx --yes"), CLEAN],
    [
      "npx with a flag before its command",
      running("npx --yes pnpm install"),
      UNFROZEN,
    ],
    [
      "npx with a value option before its call",
      running("npx -p pnpm -c 'pnpm install'"),
      UNFROZEN,
    ],
    [
      "npx with a flag before its call",
      running("npx --yes -c 'pnpm install'"),
      UNFROZEN,
    ],
    ["pnpm exec with an option and no command", running("pnpm exec -r"), CLEAN],
    ["watch with an interval and no command", running("watch -n 2"), CLEAN],
    [
      "watch with a flag before its command",
      running("watch -x pnpm install"),
      UNFROZEN,
    ],
    ["a fork-and-append redirection", running("echo a &>> b"), CLEAN],
    [
      "a setting with a value that is not a boolean",
      running("pnpm install --link-workspace-packages foo --frozen-lockfile"),
      CLEAN,
    ],
    [
      "a short option that is not a cluster of flags",
      running('pnpm install "-\n" --frozen-lockfile'),
      CLEAN,
    ],
  ]);
});

await test("quoted arithmetic is read through its quotes, and a quote that never closes is unreadable", () => {
  assertAll([
    [
      "a single quote in arithmetic that never closes",
      running("echo $(( 'abc ))"),
      UNREADABLE,
    ],
    [
      "a backslash in quoted arithmetic",
      running(String.raw`echo $(( "a\b" ))`),
      CLEAN,
    ],
    [
      "a substitution in quoted arithmetic that never closes",
      running('echo $(( "$(x" ))'),
      UNREADABLE,
    ],
  ]);
});

await test("a sudo with only its options installs nothing, and a heading above a rule must be a class heading", () => {
  assertAll([
    [
      "a retirement followed by a bare sudo",
      steps(MISE_NODE, RETIRE, "      - run: sudo -E"),
      "does not run pnpm install --frozen-lockfile directly after the retirement step",
    ],
    [
      "a value line above a disabled rule",
      {
        ".oxlintrc.json": config(
          '  "rules": {\n    "other": "error",\n    "foo/bar": "off"\n  }',
        ),
      },
      "turns a rule off with no class heading above it",
    ],
    [
      "an oxlint config without categories",
      { ".oxlintrc.json": '{\n  "rules": {}\n}\n' },
      "the oxlint category correctness is not error",
    ],
    [
      "a scoped override whose files are a string",
      {
        ".oxlintrc.json":
          '{\n  "categories": { "correctness": "error", "suspicious": "error", "pedantic": "error", "perf": "error", "style": "error", "restriction": "error", "nursery": "error" },\n  "rules": {},\n  "overrides": [\n    {\n      "files": "**/*.ts",\n      "rules": {\n        // (c) a class heading\n        // a scoped reason\n        "foo/bar": "off"\n      }\n    }\n  ]\n}\n',
      },
      "is a class (c) rule outside a scoped override",
    ],
  ]);
});

await test("an oxlint config that is not valid JSON stops the check rather than passing", () => {
  for (const text of ['{ "rules": { "x": [1] ', '{ "rules" "x" }', "{ [1] }"]) {
    const run = checkWith({ ".oxlintrc.json": text });
    assert.notEqual(run.status, 0, text);
    assert.match(run.stderr, /JSON/u, text);
  }
});

await test("arithmetic that starts a command is read through its quotes, and a corepack of an unknown tool installs nothing", () => {
  assertAll([
    [
      "a single-quoted arithmetic word that never closes",
      running("(( 'abc ))"),
      UNREADABLE,
    ],
    [
      "a single-quoted arithmetic word that closes",
      running("(( 'x' ))"),
      CLEAN,
    ],
    [
      "a quoted arithmetic word with a backslash",
      running(String.raw`(( "a\b" ))`),
      CLEAN,
    ],
    [
      "a quoted arithmetic word with a substitution that never closes",
      running('(( "$(x" ))'),
      UNREADABLE,
    ],
    [
      "a quoted arithmetic word that never closes",
      running('(( "abc'),
      UNREADABLE,
    ],
    [
      "an arithmetic command that never closes is a harmless group",
      running("(( 1 + 2"),
      CLEAN,
    ],
    [
      "corepack of a tool that is not a package manager",
      running("corepack foo pnpm install"),
      CLEAN,
    ],
  ]);
});

await test("a package manifest without a packageManager field fails both the pin and the mise agreement", () => {
  /** @type {unknown} */
  const manifest = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  );
  assert.ok(typeof manifest === "object" && manifest !== null);
  Reflect.deleteProperty(manifest, "packageManager");
  assertAll([
    [
      "no packageManager field",
      { "package.json": `${JSON.stringify(manifest, null, JSON_INDENT)}\n` },
      "packageManager must name one exact pnpm version",
    ],
  ]);
});

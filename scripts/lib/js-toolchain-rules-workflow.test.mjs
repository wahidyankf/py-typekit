import { test } from "node:test";
import assert from "node:assert/strict";
import { checkWith, WORKFLOW } from "./js-toolchain-fixtures.mjs";

const CLEAN = null;

/** The hexadecimal digits as code points, walked with a fixed stride. */
const HEX_DIGITS = 10;
const HEX_RADIX = 16;
const HEX_STRIDE = 5;
const ASCII_ZERO = 48;
const ASCII_LOWER_A = 97;
const SHA_LENGTH = 40;

/**
 * A lowercase hexadecimal run of the given length, built from code points with a fixed stride, so each call gives the same run.
 * @param {number} length
 * @param {number} seed
 * @returns {string}
 */
function hexRun(length, seed) {
  return Array.from({ length }, (_, i) => {
    const v = (i * HEX_STRIDE + seed) % HEX_RADIX;
    return String.fromCodePoint(
      v < HEX_DIGITS ? ASCII_ZERO + v : ASCII_LOWER_A + v - HEX_DIGITS,
    );
  }).join("");
}
const SETUP_NODE_SHA = hexRun(SHA_LENGTH, 0);
const MISE_ACTION_SHA = hexRun(SHA_LENGTH, 1);
const RETIRE =
  "      - run: 'python3 -I -B scripts/retire-ci-node-npm.py \"$(command -v mise)\"'";
const FROZEN = "      - run: pnpm install --frozen-lockfile";
const SETUP = `      - uses: actions/setup-node@${SETUP_NODE_SHA}`;
const MISE_NODE = "      - run: mise install node pnpm";
const MISE_ACTION = `      - uses: jdx/mise-action@${MISE_ACTION_SHA}\n        with:\n          install_args: node pnpm`;

/**
 * A workflow with one job of the given YAML lines, and the case's file name.
 * @param {string[]} lines
 * @returns {Record<string, string>}
 */
function workflow(...lines) {
  return {
    [WORKFLOW]: `${[
      "name: Case",
      "on: push",
      "jobs:",
      "  case:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      ...lines,
    ].join("\n")}\n`,
  };
}

/**
 * Runs each case, reporting all the mismatches together.
 * @param {Array<[string, Record<string, string>, string | null]>} cases
 */
function assertCases(cases) {
  const problems = [];
  for (const [label, changes, expected] of cases) {
    const run = checkWith(changes);
    const ok =
      expected === CLEAN
        ? run.status === 0
        : run.status === 1 && run.stderr.includes(expected);
    if (!ok) {
      problems.push(
        `${label}: expected ${String(expected)}, got ${JSON.stringify(run.status === 0 ? null : run.stderr)}`,
      );
    }
  }
  assert.deepEqual(problems, []);
}

const PROVISIONS =
  "provisions Node.js without the npm and npx retirement step directly after it";

await test("a workflow file that is not YAML, or whose YAML cannot be resolved, is a finding", () => {
  assertCases([
    ["invalid YAML", { [WORKFLOW]: "name: Case\non: [\n" }, "has invalid YAML"],
    [
      "a cyclic alias",
      {
        [WORKFLOW]: "name: Case\non: push\njobs:\n  case: &a\n    steps: *a\n",
      },
      "has YAML aliases or merge keys that the checker cannot resolve",
    ],
    [
      "a merge of a scalar",
      {
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    <<: 5\n    runs-on: x\n",
      },
      "has YAML aliases or merge keys that the checker cannot resolve",
    ],
    [
      "a list at the root",
      { [WORKFLOW]: "- a\n- b\n" },
      "is not a YAML mapping",
    ],
    [
      "no jobs",
      { [WORKFLOW]: "name: Case\non: push\n" },
      "has no jobs mapping",
    ],
    [
      "a job that is a number",
      { [WORKFLOW]: "name: Case\non: push\njobs:\n  case: 5\n" },
      "job case is not a mapping",
    ],
    [
      "steps that are a string",
      { [WORKFLOW]: "name: Case\non: push\njobs:\n  case:\n    steps: nope\n" },
      "steps that are not a list of mappings",
    ],
    [
      "a step that is a number",
      {
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    steps:\n      - 5\n",
      },
      "steps that are not a list of mappings",
    ],
    [
      "a job with no steps",
      { [WORKFLOW]: "name: Case\non: push\njobs:\n  case:\n    runs-on: x\n" },
      null,
    ],
    [
      "an unreadable run string",
      workflow(String.raw`      - run: "echo \"$(unterminated"`),
      "runs a shell command string the checker cannot read",
    ],
  ]);
});

await test("merge keys resolve to the mapping they name, and a merge of several mappings is accepted", () => {
  assertCases([
    [
      "one merge",
      {
        [WORKFLOW]:
          "name: Case\non: push\nbase: &base\n  runs-on: ubuntu-latest\njobs:\n  case:\n    <<: *base\n    steps:\n      - run: echo hi\n",
      },
      CLEAN,
    ],
    [
      "a list of merges",
      {
        [WORKFLOW]:
          "name: Case\non: push\nbase: &base\n  runs-on: ubuntu-latest\nextra: &extra\n  timeout-minutes: 5\njobs:\n  case:\n    <<: [*base, *extra]\n    steps:\n      - run: echo hi\n",
      },
      CLEAN,
    ],
    [
      "a merge of a list that holds a scalar",
      {
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    <<: [5]\n    runs-on: x\n",
      },
      "has YAML aliases or merge keys that the checker cannot resolve",
    ],
  ]);
});

await test("a composite action is a runs mapping, and a referenced one must be one", () => {
  const composite =
    "name: Local\ndescription: local\nruns:\n  using: composite\n  steps:\n    - run: echo hi\n      shell: bash\n";
  assertCases([
    [
      "a composite with a runs mapping",
      { ".github/actions/local/action.yml": composite },
      CLEAN,
    ],
    [
      "a composite whose runs is a number",
      { ".github/actions/local/action.yml": "runs: 5\n" },
      "is not a composite action with a runs mapping",
    ],
    [
      "a composite that is invalid YAML",
      { ".github/actions/local/action.yml": "runs: [\n" },
      "has invalid YAML",
    ],
    [
      "a referenced action with no runs",
      {
        ".github/actions/local/action.yml": "name: Local\n",
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    steps:\n      - uses: ./.github/actions/local/\n",
      },
      "is not a composite action with a runs mapping",
    ],
    [
      "a referenced action file of its own",
      {
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    steps:\n      - uses: ./tools/action.yml\n",
        "tools/action.yml": "name: Tool\n",
      },
      "is not a composite action with a runs mapping",
    ],
    [
      "an unreferenced action that is not YAML",
      { "other/action.yml": "runs: [\n" },
      CLEAN,
    ],
    [
      "a referenced composite named by directory",
      {
        ".github/actions/local/action.yml": composite,
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    steps:\n      - uses: ./.github/actions/local\n",
      },
      CLEAN,
    ],
    [
      "a referenced action on its own mapping",
      {
        [WORKFLOW]:
          "name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    steps:\n      - uses: ./tools/action.yml\n",
        "tools/action.yml": "runs:\n  using: composite\n  steps: []\n",
      },
      CLEAN,
    ],
  ]);
});

await test("the Node version is pinned in mise, not in a setup action's inputs, and run defaults keep provisioning in bash", () => {
  assertCases([
    [
      "a setup action with a node version",
      workflow(
        `${SETUP}\n        with:\n          node-version: 24\n`,
        RETIRE,
        FROZEN,
      ),
      "sets a Node.js version outside mise",
    ],
    [
      "a run default that moves the shell",
      {
        [WORKFLOW]: `name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    defaults:\n      run:\n        shell: sh\n    steps:\n${MISE_NODE}\n${RETIRE}\n${FROZEN}\n`,
      },
      "sets run defaults that move a job which provisions Node.js",
    ],
    [
      "a run default that moves the directory",
      {
        [WORKFLOW]: `name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    defaults:\n      run:\n        working-directory: sub\n    steps:\n${MISE_NODE}\n${RETIRE}\n${FROZEN}\n`,
      },
      "sets run defaults that move a job which provisions Node.js",
    ],
    [
      "a run default with no move",
      {
        [WORKFLOW]: `name: Case\non: push\njobs:\n  case:\n    runs-on: x\n    defaults:\n      run:\n        shell: bash\n    steps:\n${MISE_NODE}\n${RETIRE}\n${FROZEN}\n`,
      },
      CLEAN,
    ],
  ]);
});

await test("a step that provisions Node.js is followed by the retirement, which is followed by the frozen install", () => {
  assertCases([
    ["a mise install with no retirement", workflow(MISE_NODE), PROVISIONS],
    [
      "a mise install with the retirement and frozen install",
      workflow(MISE_NODE, RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install followed by an unfrozen install",
      workflow(MISE_NODE, RETIRE, "      - run: pnpm install"),
      "does not run pnpm install --frozen-lockfile directly after the retirement step",
    ],
    [
      "a frozen install with a working directory",
      workflow(
        MISE_NODE,
        RETIRE,
        "      - run: pnpm install --frozen-lockfile\n        working-directory: sub",
      ),
      "gives the frozen install step a working-directory: key",
    ],
    [
      "a retirement with a condition",
      workflow(MISE_NODE, `${RETIRE}\n        if: always()`, FROZEN),
      "gives the retirement step an if:, continue-on-error:, working-directory:, or shell other than bash",
    ],
    [
      "a retirement with a shell",
      workflow(MISE_NODE, `${RETIRE}\n        shell: sh`, FROZEN),
      "gives the retirement step an if:, continue-on-error:, working-directory:, or shell other than bash",
    ],
    [
      "a retirement with a commented line",
      workflow(
        MISE_NODE,
        '      - run: |\n          # the retirement\n          python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"',
        FROZEN,
      ),
      CLEAN,
    ],
    ["a setup action", workflow(SETUP, "      - run: echo hi"), PROVISIONS],
    [
      "a mise action that installs node",
      workflow(MISE_ACTION, RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise action that installs pnpm alone",
      workflow(
        `      - uses: jdx/mise-action@${MISE_ACTION_SHA}\n        with:\n          install_args: pnpm\n`,
        FROZEN,
      ),
      CLEAN,
    ],
    [
      "a mise action with no install arguments",
      workflow(`      - uses: jdx/mise-action@${MISE_ACTION_SHA}`, FROZEN),
      PROVISIONS,
    ],
    [
      "a mise action with a number for arguments",
      workflow(
        `      - uses: jdx/mise-action@${MISE_ACTION_SHA}\n        with:\n          install_args: 5`,
        FROZEN,
      ),
      PROVISIONS,
    ],
    [
      "a mise exec after the retirement",
      workflow(MISE_NODE, RETIRE, FROZEN, "      - run: mise exec -- node -v"),
      CLEAN,
    ],
    [
      "a mise exec with no retirement after it",
      workflow("      - run: mise exec node -- node -v", FROZEN),
      PROVISIONS,
    ],
    [
      "a mise exec of a tool list that is not node",
      workflow("      - run: mise exec pnpm -- pnpm -v"),
      CLEAN,
    ],
    [
      "a mise bootstrap of node",
      workflow("      - run: mise bootstrap node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install-into of node",
      workflow("      - run: mise install-into node /opt/x", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise upgrade that lists no tool",
      workflow("      - run: mise upgrade", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install that only dry-runs",
      workflow("      - run: mise install --dry-run node", FROZEN),
      CLEAN,
    ],
    [
      "a mise install that only prints",
      workflow("      - run: mise install -n node", FROZEN),
      CLEAN,
    ],
    [
      "a mise install of pnpm alone",
      workflow("      - run: mise install pnpm", FROZEN),
      CLEAN,
    ],
    [
      "a mise install that names a versioned node",
      workflow("      - run: mise install node@24.24.0", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install that names a path-qualified node",
      workflow("      - run: mise install core:node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install with a value option",
      workflow("      - run: mise --cd /tmp install node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install with an attached value",
      workflow("      - run: mise -C/tmp install node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install with a flag group",
      workflow("      - run: mise -qv install node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install with a long flag",
      workflow("      - run: mise --quiet install node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install with an unknown flag",
      workflow("      - run: mise --bogus install node", FROZEN),
      PROVISIONS,
    ],
    [
      "a mise with only options",
      workflow("      - run: mise -q", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise install with a yes flag",
      workflow("      - run: mise install -y node", RETIRE, FROZEN),
      CLEAN,
    ],
    [
      "a mise run with a substituted name",
      workflow("      - run: mise install $(echo node)", RETIRE, FROZEN),
      CLEAN,
    ],
  ]);
});

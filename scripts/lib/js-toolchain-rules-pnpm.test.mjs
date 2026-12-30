import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkWith,
  workflowRunning,
  WORKFLOW,
} from "./js-toolchain-fixtures.mjs";

const CLEAN = null;
const UNFROZEN = "installs without --frozen-lockfile";
const FORM = "in a form other than one simple command";
const NPM = "runs npm or yarn";

/**
 * Runs every case and reports all the mismatches together.
 * @param {Array<[string, string | null]>} cases
 */
function assertAll(cases) {
  const problems = [];
  for (const [command, expected] of cases) {
    const run = checkWith({ [WORKFLOW]: workflowRunning(command) });
    const ok =
      expected === null
        ? run.status === 0
        : run.status === 1 && run.stderr.includes(expected);
    if (!ok) {
      problems.push(
        `${JSON.stringify(command)} expected ${String(expected)} got ${JSON.stringify(run.status === 0 ? null : run.stderr)}`,
      );
    }
  }
  assert.deepEqual(problems, []);
}

await test("pnpm frozen-lockfile flags: the last setting wins, and --fix-lockfile undoes the freeze", () => {
  assertAll([
    ["pnpm install --frozen-lockfile", CLEAN],
    ["pnpm install --frozen-lockfile=true", CLEAN],
    ["pnpm install --frozen-lockfile=false", UNFROZEN],
    ["pnpm install --no-frozen-lockfile", UNFROZEN],
    ["pnpm install --frozen-lockfile --no-frozen-lockfile", UNFROZEN],
    ["pnpm install --frozen-lockfile --fix-lockfile", UNFROZEN],
    ["pnpm install --frozen-lockfile --no-fix-lockfile", CLEAN],
    ["pnpm install --config.frozen-lockfile=true", CLEAN],
    ["pnpm install --config.frozenLockfile=true", CLEAN],
    ["pnpm install --config.frozen-lockfile", UNFROZEN],
    ["pnpm install --frozen-lockfile --unknown-flag", CLEAN],
    ["pnpm install -- --frozen-lockfile", UNFROZEN],
    ["pnpm install --registry", UNFROZEN],
    ["pnpm install --frozen-lockfile -- --frozen", CLEAN],
  ]);
});

await test("pnpm install-test and its prefixes are read the same way as install", () => {
  assertAll([
    ["pnpm it --frozen-lockfile --unknown", CLEAN],
    ["pnpm it --unknown --frozen-lockfile", UNFROZEN],
    ["pnpm install-test --frozen-lockfile", CLEAN],
    ["pnpm it --cpu x64 --frozen-lockfile", CLEAN],
    ["pnpm it --node-linker=bogus --frozen-lockfile", CLEAN],
    ["pnpm recursive install --frozen-lockfile", CLEAN],
    ["pnpm -r install --frozen-lockfile", CLEAN],
    ["pnpm multi install --frozen-lockfile", CLEAN],
    ["pnpm m install --frozen-lockfile", CLEAN],
    ["pnpm with current install --frozen-lockfile", CLEAN],
    ["pnpm with other install --frozen-lockfile", CLEAN],
    ["pnpm recursive recursive install --frozen-lockfile", CLEAN],
    ["pnpm pm install --frozen-lockfile", CLEAN],
    ["pnpm -rw install --frozen-lockfile", CLEAN],
    ["pnpm -F app install --frozen-lockfile", CLEAN],
    ["pnpm --filter app install --frozen-lockfile", CLEAN],
    ["pnpm --filter", CLEAN],
    ["pnpm -C dir install", UNFROZEN],
    ["pnpm -Cdir install", UNFROZEN],
    ["pnpm --dir x install --frozen-lockfile", CLEAN],
    ["pnpm --filter=x install --frozen-lockfile", CLEAN],
    ["pnpm install --store-dir=/s --frozen-lockfile", CLEAN],
  ]);
});

await test("pnpm informational flags and silent flags do not decide the install", () => {
  assertAll([
    ["pnpm -h install", CLEAN],
    ["pnpm install --help", CLEAN],
    ["pnpm install -v", UNFROZEN],
    ["pnpm -v install", CLEAN],
    ["pnpm --version install", CLEAN],
    ["pnpm -s install", UNFROZEN],
    ["pnpm --silent install", UNFROZEN],
    ["pnpm install --frozen-lockfile --silent", CLEAN],
  ]);
});

await test("pnpm settings with values are consumed by their own rules, and the install still counts", () => {
  assertAll([
    ["pnpm install --node-linker hoisted --frozen-lockfile", CLEAN],
    ["pnpm install --node-linker=bogus --frozen-lockfile", CLEAN],
    [
      "pnpm install --child-concurrency=99999999999999 --frozen-lockfile",
      CLEAN,
    ],
    ["pnpm install --child-concurrency 5 --frozen-lockfile", CLEAN],
    ["pnpm install --child-concurrency=-5 --frozen-lockfile", CLEAN],
    ["pnpm install --minimum-release-age 5 --frozen-lockfile", CLEAN],
    ["pnpm install --minimum-release-age=-1 --frozen-lockfile", CLEAN],
    ["pnpm install --trust-policy=no-downgrade --frozen-lockfile", CLEAN],
    ["pnpm install --trust-policy=bogus --frozen-lockfile", CLEAN],
    ["pnpm install --link-workspace-packages=deep --frozen-lockfile", CLEAN],
    ["pnpm install --link-workspace-packages=maybe --frozen-lockfile", CLEAN],
    ["pnpm install --save-workspace-protocol=rolling --frozen-lockfile", CLEAN],
    [
      "pnpm install --save-workspace-protocol=sometimes --frozen-lockfile",
      CLEAN,
    ],
    ["pnpm install --no-link-workspace-packages --frozen-lockfile", CLEAN],
    ["pnpm install --link-workspace-packages true --frozen-lockfile", CLEAN],
    ["pnpm install --no-color --frozen-lockfile", CLEAN],
    ["pnpm install --production --frozen-lockfile", CLEAN],
    ["pnpm install --no-runtime --frozen-lockfile", CLEAN],
    ["pnpm install --unknown=1 --frozen-lockfile", CLEAN],
    ["pnpm install --cpu x64 --os linux --frozen-lockfile", CLEAN],
    ["pnpm install --package-import-method copy --frozen-lockfile", CLEAN],
    ["pnpm install --pm-on-fail=bogus --frozen-lockfile", CLEAN],
    ["pnpm install --config.node-linker=hoisted --frozen-lockfile", CLEAN],
    ["pnpm install --filter app", UNFROZEN],
  ]);
});

await test("the non-pnpm installers and the other pnpm verbs are judged as their own kind", () => {
  assertAll([
    ["npm install", NPM],
    ["npm ci", NPM],
    ["npm run build", CLEAN],
    ["yarn install", NPM],
    ["yarnpkg add x", NPM],
    ["pnpm", CLEAN],
    ["pnpm exec x", CLEAN],
    ["pnpm dlx x", CLEAN],
    ["pnpm@9 install", UNFROZEN],
    ["corepack pnpm install", UNFROZEN],
    ["corepack pnpm install --frozen-lockfile", CLEAN],
    ["/usr/bin/pnpm install", UNFROZEN],
    ["pnpm $(echo install) --frozen-lockfile", CLEAN],
    ["pnpm install --frozen-lockfile && npm ci", FORM],
  ]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import {
  checkParity,
  entriesFromListing,
  runParityCheck,
} from "./gate-parity.mjs";

const EXECUTABLE_MODE = 0o755;
const EXPECTED_ERROR_LINES = 2;
const root = new URL("../..", import.meta.url);
const workflow = readFileSync(
  new URL("../../.github/workflows/pr-quality-gate.yml", import.meta.url),
  "utf8",
);
const listing = execFileSync("./rhino", ["gate", "list"], {
  cwd: root,
  encoding: "utf8",
});
const listedEntries = entriesFromListing(listing);
assert.ok(listedEntries, "RHINO did not list pull-request gates");
const entries = listedEntries;

await test("hosted jobs run every pull-request registry entry exactly once", () => {
  assert.deepEqual(checkParity(entries, workflow), []);
});

await test("omitted and duplicate hosted entries fail parity", () => {
  const [entry] = entries;
  assert.ok(entry);
  assert.notDeepEqual(
    checkParity(entries, workflow.replace(`--entry ${entry}`, "")),
    [],
  );
  assert.notDeepEqual(
    checkParity(
      entries,
      workflow.replace(`--entry ${entry}`, `--entry ${entry} --entry ${entry}`),
    ),
    [],
  );
});

await test("a disabled hosted step does not count its gates", () => {
  const disabled = workflow.replace(
    "      - name: Run the unit tests and coverage",
    `      - if: \${{ false }}\n        name: Run the unit tests and coverage`,
  );
  assert.notEqual(disabled, workflow);
  assert.notDeepEqual(checkParity(entries, disabled), []);
});

/**
 * @param {string} mutated
 * @returns {void}
 */
function assertUnitGateRejected(mutated) {
  assert.notEqual(mutated, workflow);
  const errors = checkParity(entries, mutated);
  assert.ok(errors.includes("tests: selected 0 times"), errors.join("\n"));
  assert.ok(errors.includes("coverage: selected 0 times"), errors.join("\n"));
}

await test("an unreachable hosted gate command does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      "          set -eu\n          ./rhino gate run --surface pull-request",
      "          set -eu\n          exit 0\n          ./rhino gate run --surface pull-request",
    ),
  );
});

await test("a hosted step that tolerates failure does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      "      - name: Run the unit tests and coverage",
      "      - name: Run the unit tests and coverage\n        continue-on-error: true",
    ),
  );
});

await test("a hosted job that tolerates failure does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      "  unit-tests:\n",
      "  unit-tests:\n    continue-on-error: true\n",
    ),
  );
});

await test("a hosted command in a heredoc does not count its gates", () => {
  const heredoc = workflow
    .replace(
      "          set -eu\n          ./rhino gate run --surface pull-request",
      "          set -eu\n          cat <<'RHINO_GATE'\n          ./rhino gate run --surface pull-request",
    )
    .replace(
      `            --base "\${BASE_SHA}" --head "\${HEAD_SHA}"`,
      `            --base "\${BASE_SHA}" --head "\${HEAD_SHA}"\n          RHINO_GATE`,
    );
  assertUnitGateRejected(heredoc);
});

await test("a hosted gate command that ignores failure does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      `            --base "\${BASE_SHA}" --head "\${HEAD_SHA}"`,
      `            --base "\${BASE_SHA}" --head "\${HEAD_SHA}" || true`,
    ),
  );
});

await test("a hosted gate step with an unsupported shell does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      "      - name: Run the unit tests and coverage",
      "      - name: Run the unit tests and coverage\n        shell: echo {0}",
    ),
  );
});

await test("a hosted job with an unsupported default shell does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      "  unit-tests:\n",
      "  unit-tests:\n    defaults:\n      run:\n        shell: echo {0}\n",
    ),
  );
});

await test("a hosted gate step with an unsupported argument does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      "--entry tests --entry coverage",
      "--entry tests --entry coverage --unknown",
    ),
  );
});

await test("a hosted gate step without the pull-request base does not count its gates", () => {
  assertUnitGateRejected(
    workflow.replace(
      `          BASE_SHA: \${{ github.event.pull_request.base.sha }}`,
      `          BASE_SHA: \${{ github.event.pull_request.head.sha }}`,
    ),
  );
});

await test("explicitly blocking hosted failures retains parity", () => {
  const blocking = workflow
    .replace("  unit-tests:\n", "  unit-tests:\n    continue-on-error: false\n")
    .replace(
      "      - name: Run the unit tests and coverage",
      "      - name: Run the unit tests and coverage\n        continue-on-error: false",
    );
  assert.notEqual(blocking, workflow);
  assert.deepEqual(checkParity(entries, blocking), []);
});

/**
 * Collects the messages a parity run writes.
 * @returns {{ io: { out: (text: string) => void, err: (text: string) => void }, out: string[], err: string[] }}
 */
function collector() {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  return {
    err,
    io: { err: (text) => err.push(text), out: (text) => out.push(text) },
    out,
  };
}

await test("a workflow that is not a mapping of jobs is reported, and jobs that are not steps are skipped", () => {
  assert.deepEqual(checkParity(["a"], "- not a mapping\n"), [
    "workflow jobs are missing",
  ]);
  assert.deepEqual(
    checkParity([], "jobs:\n  a: 5\n  b:\n    steps: nope\n"),
    [],
  );
});

await test("the listing parser reads the pull-request gate ids, and a listing without them yields none", () => {
  assert.deepEqual(entriesFromListing("[gate] pull-request: a, b\n"), [
    "a",
    "b",
  ]);
  assert.equal(entriesFromListing("[gate] main: a\n"), undefined);
});

await test("the parity run passes over this checkout and writes its pass line", () => {
  const collected = collector();
  assert.equal(
    runParityCheck({
      io: collected.io,
      root: new URL("../..", import.meta.url).pathname,
    }),
    0,
    collected.err.join(""),
  );
  assert.deepEqual(collected.out, [
    "gate-parity: every pull-request gate runs exactly once in the hosted jobs\n",
  ]);
});

await test("a checkout whose RHINO lists no pull-request gates fails the parity run", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gate-parity-test-"));
  try {
    writeFileSync(path.join(dir, "rhino"), "#!/bin/sh\necho 'nothing here'\n");
    chmodSync(path.join(dir, "rhino"), EXECUTABLE_MODE);
    const collected = collector();
    assert.equal(runParityCheck({ io: collected.io, root: dir }), 1);
    assert.deepEqual(collected.err, [
      "gate-parity: RHINO did not list pull-request gates\n",
    ]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("a hosted workflow that misses a listed gate fails the parity run with each finding", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gate-parity-test-"));
  try {
    writeFileSync(
      path.join(dir, "rhino"),
      "#!/bin/sh\necho '[gate] pull-request: alpha, beta'\n",
    );
    chmodSync(path.join(dir, "rhino"), EXECUTABLE_MODE);
    mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
    writeFileSync(
      path.join(dir, ".github/workflows/pr-quality-gate.yml"),
      "name: none\njobs: {}\n",
    );
    const collected = collector();
    assert.equal(runParityCheck({ io: collected.io, root: dir }), 1);
    assert.equal(collected.err.length, EXPECTED_ERROR_LINES);
    assert.match(collected.err[0] ?? "", /alpha: selected 0 times/u);
    assert.deepEqual(collected.out, []);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("the entry runs the parity check over this checkout, from its own process", () => {
  const run = spawnSync(process.execPath, ["scripts/check-gate-parity.mjs"], {
    cwd: new URL("../..", import.meta.url).pathname,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /gate-parity: every pull-request gate/u);
});

await test("the parity run writes to the process streams when no collector is given", () => {
  assert.equal(
    runParityCheck({ root: new URL("../..", import.meta.url).pathname }),
    0,
  );
});

await test("a checkout whose RHINO lists no gates writes its finding to the process error stream by default", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gate-parity-test-"));
  try {
    writeFileSync(path.join(dir, "rhino"), "#!/bin/sh\necho 'nothing here'\n");
    chmodSync(path.join(dir, "rhino"), EXECUTABLE_MODE);
    assert.equal(runParityCheck({ root: dir }), 1);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

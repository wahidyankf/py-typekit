import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { checkParity } from "./check-gate-parity.mjs";

const root = new URL("..", import.meta.url);
const workflow = readFileSync(
  new URL("../.github/workflows/pr-quality-gate.yml", import.meta.url),
  "utf8",
);
const listing = execFileSync("./rhino", ["gate", "list"], {
  cwd: root,
  encoding: "utf8",
});
const match = /^\[gate\] pull-request: (?<entries>.+)$/mu.exec(listing);
assert.ok(match?.groups?.entries, "RHINO did not list pull-request gates");
const entries = match.groups.entries.split(", ");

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

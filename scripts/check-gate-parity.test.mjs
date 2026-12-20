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

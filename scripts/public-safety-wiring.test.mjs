// The public-safety gates run the ported node entries. Each gate id is unchanged; only its command changed. These tests
// prove each command selects the port's test files and that the three screening gates run the node gate entry.
import assert from "node:assert/strict";
import { globSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { test } from "node:test";
import { load } from "js-yaml";
import { groupsOf } from "./lib/script-coverage.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {unknown[]}
 */
function listOf(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * The executable and literal arguments of a gate's command, as the registry declares them.
 * @param {string} id
 * @returns {{ args: unknown[], executable: unknown }}
 */
function commandOf(id) {
  const config = load(
    readFileSync(path.join(rootDir, "repo-config.yml"), "utf8"),
  );
  const gates = isRecord(config) ? config.gates : undefined;
  const entries = listOf(isRecord(gates) ? gates.entries : undefined);
  const entry = entries.find(
    (candidate) => isRecord(candidate) && candidate.id === id,
  );
  assert.ok(isRecord(entry), `the registry holds a gate named ${id}`);
  const command = isRecord(entry.command) ? entry.command : {};
  const args = listOf(command.args);
  return {
    args: args.map((arg) => (isRecord(arg) ? arg.literal : undefined)),
    executable: command.executable,
  };
}

await test("the public-safety-tests gate runs the coverage runner over the public-safety group", () => {
  const { args, executable } = commandOf("public-safety-tests");
  assert.equal(executable, "node");
  assert.deepEqual(args, [
    "scripts/check-script-coverage.mjs",
    "--group",
    "public-safety",
  ]);
  assert.ok(
    !args.some((arg) => typeof arg === "string" && arg.includes("run.sh")),
  );
});

await test("the public-safety group selects every test file of the public-safety port", () => {
  const selected = new Set(
    groupsOf(globSync("scripts/**/*.mjs", { cwd: rootDir }))["public-safety"]
      .tests,
  );
  const port = readdirSync(path.join(rootDir, "scripts/lib/public-safety"))
    .filter((name) => name.endsWith(".test.mjs"))
    .map((name) => path.posix.join("scripts/lib/public-safety", name));
  port.push(
    "scripts/check-public-safety.test.mjs",
    ...globSync("scripts/outbound-preflight*.test.mjs", { cwd: rootDir }),
  );
  assert.ok(port.length > 0, "the port has test files");
  for (const file of port) {
    assert.ok(selected.has(file), `the gate selects ${file}`);
  }
});

await test("the three public-safety gates run the node gate entry", () => {
  for (const id of [
    "public-safety",
    "public-safety-message",
    "public-safety-range",
  ]) {
    const { args, executable } = commandOf(id);
    assert.equal(executable, "node", id);
    assert.deepEqual(args, ["scripts/check-public-safety.mjs"], id);
  }
});

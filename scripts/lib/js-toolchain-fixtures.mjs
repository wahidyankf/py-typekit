import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { captureSync, envWithout } from "./process.mjs";

export const root = path.resolve(import.meta.dirname, "..", "..");
export const CHECKER = "scripts/check-js-toolchain.mjs";
export const LIBRARY = "scripts/lib/js-toolchain.mjs";
export const WORKFLOW = ".github/workflows/case.yml";
const CHECKER_LINKS = [CHECKER, LIBRARY];
const NESTED_RUN_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "NODE_TEST_CONTEXT",
  "NODE_V8_COVERAGE",
];
const BASELINE = captureSync("git", ["-C", root, "ls-files", "-z"], {})
  .stdout.split("\0")
  .filter((name) => name !== "" && !CHECKER_LINKS.includes(name));
const GIT_ENV = {
  ...envWithout(process.env, NESTED_RUN_VARIABLES),
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
};

/**
 * Builds a fixture repository from this checkout's tracked files with the changes applied, and runs the toolchain
 * checker over it. The checker files are links to this checkout's own files, so coverage counts toward them.
 * @param {Record<string, string | null>} changes - the text to write at each path, or null to remove the path
 * @returns {{ status: number | null, stderr: string }}
 */
export function checkWith(changes) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "toolchain-rules-"));
  try {
    for (const name of BASELINE) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      copyFileSync(path.join(root, name), path.join(dir, name));
    }
    for (const name of CHECKER_LINKS) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      rmSync(path.join(dir, name), { force: true });
      symlinkSync(realpathSync(path.join(root, name)), path.join(dir, name));
    }
    mkdirSync(path.join(dir, "node_modules"), { recursive: true });
    symlinkSync(
      realpathSync(path.join(root, "node_modules/js-yaml")),
      path.join(dir, "node_modules/js-yaml"),
    );
    for (const [name, text] of Object.entries(changes)) {
      rmSync(path.join(dir, name), { force: true });
      if (text !== null) {
        mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        writeFileSync(path.join(dir, name), text);
      }
    }
    const env = { ...GIT_ENV, GIT_CEILING_DIRECTORIES: path.dirname(dir) };
    captureSync("git", ["init", "-q", dir], { env });
    captureSync("git", ["-C", dir, "add", "-A"], { env });
    const run = spawnSync(process.execPath, [CHECKER], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    return { status: run.status, stderr: run.stderr };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/**
 * A hosted workflow with one job whose steps are the given YAML lines.
 * @param {...string} steps
 * @returns {string}
 */
export function workflowWithSteps(...steps) {
  return `${[
    "name: Case",
    "on: push",
    "jobs:",
    "  case:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    ...steps,
  ].join("\n")}\n`;
}

/**
 * A hosted workflow whose one step runs the command.
 * @param {string} command
 * @returns {string}
 */
export function workflowRunning(command) {
  return workflowWithSteps(`      - run: ${JSON.stringify(command)}`);
}

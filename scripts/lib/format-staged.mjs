import { lstatSync } from "node:fs";
import path from "node:path";
import { inheritSync } from "./process.mjs";

// Files whose type oxfmt formats. Other paths are left to the gate that owns them.
const OXFMT_EXTENSIONS = [
  ".md",
  ".json",
  ".yml",
  ".yaml",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
];
const PYTHON_EXTENSION = ".py";
// The pnpm lockfile is written by pnpm, and oxfmt ignores it by default, so it is left as pnpm wrote it.
const SKIPPED_LOCKFILE = "pnpm-lock.yaml";
const CACHE_SUBDIRECTORY = path.join("py-typekit", "format-staged-venv");

/**
 * The uv project environment a formatter run uses. uv would otherwise create one at .venv inside the checkout, and a
 * local apply refuses any file the formatter creates there. A caller that already sets UV_PROJECT_ENVIRONMENT keeps
 * its value; an empty value counts as unset.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
export function projectEnvironment(env) {
  if (env.UV_PROJECT_ENVIRONMENT) {
    return env.UV_PROJECT_ENVIRONMENT;
  }
  if (env.XDG_CACHE_HOME) {
    return path.join(env.XDG_CACHE_HOME, CACHE_SUBDIRECTORY);
  }
  if (env.HOME) {
    return path.join(env.HOME, ".cache", CACHE_SUBDIRECTORY);
  }
  throw new Error("format-staged: HOME or XDG_CACHE_HOME is required");
}

/**
 * Formats the selected paths the gate named. A path that was deleted has no bytes to format, so it is skipped rather
 * than turned into a false failure. A symbolic link counts as present even when its target is missing. The first
 * formatter failure stops the run with its status.
 * @param {{ files: readonly string[], env?: NodeJS.ProcessEnv, run?: typeof inheritSync }} options
 * @returns {number}
 */
export function runFormatStaged({
  files,
  env = process.env,
  run = inheritSync,
}) {
  const childEnv = { ...env, UV_PROJECT_ENVIRONMENT: projectEnvironment(env) };
  for (const file of files) {
    if (
      lstatSync(file, { throwIfNoEntry: false }) === undefined ||
      file === SKIPPED_LOCKFILE
    ) {
      continue;
    }
    let status;
    if (OXFMT_EXTENSIONS.some((extension) => file.endsWith(extension))) {
      // Oxfmt comes from the locked node_modules, which RHINO puts first on PATH. A package runner is not used: it
      // resolves from the working directory and can fetch an unlocked version.
      status = run(
        "oxfmt",
        ["--no-error-on-unmatched-pattern", "--write", file],
        { env: childEnv },
      );
    } else if (file.endsWith(PYTHON_EXTENSION)) {
      // Ruff comes from the locked uv environment (uv.lock).
      status = run(
        "uv",
        ["run", "--locked", "ruff", "format", "--no-cache", file],
        { env: childEnv },
      );
    } else {
      continue;
    }
    if (status !== 0) {
      return status;
    }
  }
  return 0;
}

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hermeticEnv, runEntry, withScratch } from "./entry-run.mjs";
import { projectEnvironment, runFormatStaged } from "./format-staged.mjs";

const OXFMT_FLAGS = ["--no-error-on-unmatched-pattern", "--write"];
const OXFMT_FILES = [
  "README.md",
  "data.json",
  "config.yml",
  "config.yaml",
  "entry.js",
  "entry.mjs",
  "entry.cjs",
  "entry.ts",
  "entry.tsx",
  "entry.jsx",
];
const CACHE_DIRECTORY = "/cache/home";
const FORMATTER_FAILURE = 7;
const DEFAULT_ENVIRONMENT = path.join(
  CACHE_DIRECTORY,
  "py-typekit",
  "format-staged-venv",
);
const HOME_ENVIRONMENT = path.join(
  "/h",
  ".cache",
  "py-typekit",
  "format-staged-venv",
);

/**
 * Builds a fake formatter runner that records each call and answers with a status from a queue.
 * @param {number[]} [statuses]
 * @returns {{ calls: Array<{ command: string, args: readonly string[], env?: NodeJS.ProcessEnv }>, run: (command: string, args: readonly string[], options?: { cwd?: string, env?: NodeJS.ProcessEnv }) => number }}
 */
function fakeRunner(statuses = []) {
  /** @type {Array<{ command: string, args: readonly string[], env?: NodeJS.ProcessEnv }>} */
  const calls = [];
  return {
    calls,
    run: (command, args, options) => {
      calls.push({ args, command, env: options?.env });
      return statuses.shift() ?? 0;
    },
  };
}

await test("a path that does not exist is skipped without a formatter", () => {
  const runner = fakeRunner();
  assert.equal(
    runFormatStaged({
      env: { HOME: "/h" },
      files: ["/no/such/file.md"],
      run: runner.run,
    }),
    0,
  );
  assert.deepEqual(runner.calls, []);
});

await test("a dangling symbolic link counts as present and goes to its formatter", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "format-staged-test-"));
  try {
    const link = path.join(dir, "dangling.md");
    symlinkSync(path.join(dir, "missing-target.md"), link);
    const runner = fakeRunner();
    assert.equal(
      runFormatStaged({ env: { HOME: "/h" }, files: [link], run: runner.run }),
      0,
    );
    assert.deepEqual(
      runner.calls.map((call) => call.args.at(-1)),
      [link],
    );
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("markup, data, and script files go to the locked oxfmt with the unmatched-pattern flag", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "format-staged-test-"));
  try {
    const files = OXFMT_FILES.map((name) => path.join(dir, name));
    for (const file of files) {
      symlinkSync("/nonexistent", file);
    }
    const runner = fakeRunner();
    assert.equal(
      runFormatStaged({ env: { HOME: "/h" }, files, run: runner.run }),
      0,
    );
    assert.deepEqual(
      runner.calls.map((call) => [call.command, call.args]),
      files.map((file) => ["oxfmt", [...OXFMT_FLAGS, file]]),
    );
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("a Python file goes to the locked ruff formatter with no cache", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "format-staged-test-"));
  try {
    const file = path.join(dir, "module.py");
    symlinkSync("/nonexistent", file);
    const runner = fakeRunner();
    assert.equal(
      runFormatStaged({ env: { HOME: "/h" }, files: [file], run: runner.run }),
      0,
    );
    assert.deepEqual(runner.calls, [
      {
        args: ["run", "--locked", "ruff", "format", "--no-cache", file],
        command: "uv",
        env: { HOME: "/h", UV_PROJECT_ENVIRONMENT: HOME_ENVIRONMENT },
      },
    ]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("other files, and the pnpm lockfile exactly as named, are left as they are", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "format-staged-test-"));
  try {
    const files = [path.join(dir, "image.png"), path.join(dir, "notes.txt")];
    for (const file of files) {
      symlinkSync("/nonexistent", file);
    }
    const runner = fakeRunner();
    assert.equal(
      runFormatStaged({
        env: { HOME: "/h" },
        files: [...files, "pnpm-lock.yaml"],
        run: runner.run,
      }),
      0,
    );
    assert.deepEqual(runner.calls, []);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("the first formatter failure stops the run with its status", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "format-staged-test-"));
  try {
    const files = [path.join(dir, "a.md"), path.join(dir, "b.md")];
    for (const file of files) {
      symlinkSync("/nonexistent", file);
    }
    const runner = fakeRunner([FORMATTER_FAILURE]);
    assert.equal(
      runFormatStaged({ env: { HOME: "/h" }, files, run: runner.run }),
      FORMATTER_FAILURE,
    );
    assert.equal(runner.calls.length, 1);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

await test("a caller's UV_PROJECT_ENVIRONMENT is kept, and an empty one counts as unset", () => {
  assert.equal(
    projectEnvironment({ HOME: "/h", UV_PROJECT_ENVIRONMENT: "/custom/venv" }),
    "/custom/venv",
  );
  assert.equal(
    projectEnvironment({ HOME: "/h", UV_PROJECT_ENVIRONMENT: "" }),
    HOME_ENVIRONMENT,
  );
});

await test("the default environment lives under XDG_CACHE_HOME, or under HOME's cache when XDG is empty", () => {
  assert.equal(
    projectEnvironment({ HOME: "/h", XDG_CACHE_HOME: CACHE_DIRECTORY }),
    DEFAULT_ENVIRONMENT,
  );
  assert.equal(
    projectEnvironment({ HOME: "/h", XDG_CACHE_HOME: "" }),
    HOME_ENVIRONMENT,
  );
});

await test("a run with neither HOME nor XDG_CACHE_HOME is refused before any formatter", () => {
  assert.throws(
    () => projectEnvironment({}),
    /HOME or XDG_CACHE_HOME is required/u,
  );
});

await test("the entry formats no path and passes when the gate selects none", () => {
  withScratch((scratch) => {
    const run = runEntry("scripts/format-staged.mjs", {
      args: [],
      env: hermeticEnv(scratch),
    });
    assert.equal(run.status, 0, run.stderr);
  });
});

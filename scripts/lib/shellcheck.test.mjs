import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runEntry, withScratch, hermeticEnv } from "./entry-run.mjs";
import { isShellFile, runShellcheck } from "./shellcheck.mjs";

const PINNED = "0.11.0";
const EXIT_UNUSABLE = 1;

/**
 * Builds a fake command set. Each reply answers one command; a command with no reply succeeds with no output.
 * @param {{ version?: { status: number, stdout: string, stderr: string }, listing?: { status: number, stdout: string, stderr: string }, lint?: number }} replies
 * @returns {{ captured: string[][], linted: string[][], commands: { captureSync: (command: string, args: readonly string[]) => import("./process.mjs").Captured, inheritSync: (command: string, args: readonly string[]) => number } }}
 */
function fakeCommands({ version, listing, lint = 0 } = {}) {
  /** @type {string[][]} */
  const captured = [];
  /** @type {string[][]} */
  const linted = [];
  const ok = { status: 0, stderr: "", stdout: "" };
  return {
    captured,
    commands: {
      captureSync: (command, args) => {
        captured.push([command, ...args]);
        if (command === "shellcheck") {
          return version ?? ok;
        }
        return listing ?? ok;
      },
      inheritSync: (command, args) => {
        linted.push([command, ...args]);
        return lint;
      },
    },
    linted,
  };
}

/**
 * Runs the check over a scratch tree with the given files, and collects the messages it writes.
 * @param {{ files: Record<string, string>, commands: ReturnType<typeof fakeCommands>["commands"] }} options
 * @returns {{ status: number, out: string[], err: string[] }}
 */
function runWith({ files, commands }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "shellcheck-test-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    }
    /** @type {string[]} */
    const out = [];
    /** @type {string[]} */
    const err = [];
    const status = runShellcheck({
      commands,
      env: {},
      io: { err: (text) => err.push(text), out: (text) => out.push(text) },
      root,
    });
    return { err, out, status };
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const LISTED_SHELL =
  "scripts/tool.sh\0.husky/pre-push\0rhino\0scripts/env-bin\0notes.md\0";

const COMMAND_NOT_FOUND = 127;
const LINT_FINDINGS = 3;

await test("a shell file is one that ends in .sh, or whose first line is a POSIX or Bourne-family shebang", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "shellcheck-test-"));
  try {
    const files = {
      "args-bash": "#!/usr/bin/env bash -e\n",
      "bare-sh": "#!/bin/sh\n",
      bashful: "#!/usr/bin/bashful\n",
      "dash-file": "#!/usr/bin/dash\n",
      empty: "",
      "ksh-file": "#!/usr/bin/ksh\n",
      "no-shebang": "echo hi\n",
      "python-file": "#!/usr/bin/env python3\n",
      "tab-shebang": "#!/bin/\tbash\n",
      "zsh-file": "#!/usr/bin/zsh\n",
    };
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(path.join(root, name), text);
    }
    mkdirSync(path.join(root, "a-directory"));
    symlinkSync(path.join(root, "bare-sh"), path.join(root, "link-to-shell"));
    const expected = {
      "args-bash": true,
      "bare-sh": true,
      bashful: false,
      "dash-file": true,
      empty: false,
      "ksh-file": true,
      "no-shebang": false,
      "python-file": false,
      "tab-shebang": true,
      "zsh-file": true,
    };
    for (const [name, want] of Object.entries(expected)) {
      assert.equal(isShellFile(root, name), want, name);
    }
    assert.equal(
      isShellFile(root, "tool.sh"),
      false,
      "a missing .sh name is not a regular file",
    );
    assert.equal(isShellFile(root, "a-directory"), false);
    assert.equal(isShellFile(root, "link-to-shell"), true);
    assert.equal(isShellFile(root, "missing-file"), false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("a ShellCheck other than the pinned release is refused, and nothing is linted", () => {
  const fake = fakeCommands({
    version: { status: 0, stderr: "", stdout: "version: 0.10.0\n" },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "a.sh": "#!/bin/sh\n" },
  });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(
    run.err
      .join("")
      .includes(`found ShellCheck 0.10.0; the gate pins ${PINNED}`),
    run.err.join(""),
  );
  assert.deepEqual(fake.linted, []);
});

await test("a ShellCheck that does not print a version line is refused as none found", () => {
  const fake = fakeCommands({
    version: { status: 0, stderr: "", stdout: "no version here\n" },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "a.sh": "#!/bin/sh\n" },
  });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(
    run.err.join("").includes("found ShellCheck none"),
    run.err.join(""),
  );
});

await test("a failing ShellCheck version query returns its status with its stderr", () => {
  const fake = fakeCommands({
    version: {
      status: COMMAND_NOT_FOUND,
      stderr: "shellcheck: command not found\n",
      stdout: "",
    },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "a.sh": "#!/bin/sh\n" },
  });
  assert.equal(run.status, COMMAND_NOT_FOUND);
  assert.ok(run.err.join("").includes("command not found"));
});

await test("a failing git listing leaves no shell file to lint, so the check fails closed", () => {
  const fake = fakeCommands({
    listing: {
      status: 128,
      stderr: "fatal: not a git repository\n",
      stdout: "",
    },
    version: { status: 0, stderr: "", stdout: `version: ${PINNED}\n` },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "a.sh": "#!/bin/sh\n" },
  });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.ok(
    run.err.join("").includes("no tracked shell file was found"),
    run.err.join(""),
  );
  assert.ok(run.err.join("").includes("fatal: not a git repository"));
});

await test("a tree with no tracked shell file fails closed", () => {
  const fake = fakeCommands({
    listing: { status: 0, stderr: "", stdout: "README.md\0" },
    version: { status: 0, stderr: "", stdout: `version: ${PINNED}\n` },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "README.md": "# Title\n" },
  });
  assert.equal(run.status, EXIT_UNUSABLE);
  assert.deepEqual(fake.linted, []);
});

await test("every tracked shell file goes to one ShellCheck run with every check enabled", () => {
  const fake = fakeCommands({
    lint: 0,
    listing: { status: 0, stderr: "", stdout: LISTED_SHELL },
    version: { status: 0, stderr: "", stdout: `version: ${PINNED}\n` },
  });
  const run = runWith({
    commands: fake.commands,
    files: {
      ".husky/pre-push": "#!/usr/bin/env sh\n",
      "notes.md": "# Notes\n",
      rhino: "#!/usr/bin/env bash\n",
      "scripts/env-bin": "#!/bin/sh\n",
      "scripts/tool.sh": "#!/bin/bash\n",
    },
  });
  assert.equal(run.status, 0, run.err.join(""));
  assert.deepEqual(fake.linted, [
    [
      "shellcheck",
      "--enable=all",
      "--external-sources",
      "--source-path=SCRIPTDIR",
      "scripts/tool.sh",
      ".husky/pre-push",
      "rhino",
      "scripts/env-bin",
    ],
  ]);
  assert.deepEqual(run.out, [
    `check-shellcheck: 4 shell files pass ShellCheck ${PINNED} with every check enabled\n`,
  ]);
});

await test("a ShellCheck finding returns its status and no pass line is written", () => {
  const fake = fakeCommands({
    lint: LINT_FINDINGS,
    listing: { status: 0, stderr: "", stdout: "a.sh\0" },
    version: { status: 0, stderr: "", stdout: `version: ${PINNED}\n` },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "a.sh": "#!/bin/sh\n" },
  });
  assert.equal(run.status, LINT_FINDINGS);
  assert.deepEqual(run.out, []);
});

await test("an empty name in the listing is ignored", () => {
  const fake = fakeCommands({
    listing: { status: 0, stderr: "", stdout: "\0a.sh\0" },
    version: { status: 0, stderr: "", stdout: `version: ${PINNED}\n` },
  });
  const run = runWith({
    commands: fake.commands,
    files: { "a.sh": "#!/bin/sh\n" },
  });
  assert.equal(run.status, 0);
  assert.deepEqual(fake.linted[0]?.slice(-1), ["a.sh"]);
});

await test("the entry lints every tracked shell file of this checkout with the pinned ShellCheck", () => {
  withScratch((scratch) => {
    const run = runEntry("scripts/check-shellcheck.mjs", {
      env: hermeticEnv(scratch),
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(
      run.stdout,
      /shell files pass ShellCheck 0\.11\.0 with every check enabled/u,
    );
  });
});

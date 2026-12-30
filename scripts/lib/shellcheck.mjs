import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { captureSync, inheritSync, stdio } from "./process.mjs";

// The ShellCheck release the gate pins. A newer release can add a finding an older one never reported.
const PINNED_SHELLCHECK = "0.11.0";
const EXIT_UNUSABLE = 1;
// A tracked file is shell when its name ends in .sh, or when its first line is a shell shebang (the Git hooks).
const SHELL_SHEBANG = /^#!.*[ \t\r\f\v/](?:ba|da|z|k)?sh(?:[ \t\r\f\v]|$)/u;
const SHELL_SUFFIX = ".sh";

/**
 * The commands a run uses. A test replaces them to reach the failure paths a healthy toolchain never hits.
 * @typedef {{ captureSync: typeof captureSync, inheritSync: typeof inheritSync }} Commands
 */

/** @type {Commands} */
const DEFAULT_COMMANDS = { captureSync, inheritSync };

/**
 * The first line of a text, without its newline.
 * @param {string} text
 * @returns {string}
 */
function firstLine(text) {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(0, newline);
}

/**
 * Tells whether a tracked path is a shell file the check lints: a regular file, or a link to one, whose name ends in
 * .sh or whose first line is a shell shebang.
 * @param {string} root
 * @param {string} name
 * @returns {boolean}
 */
export function isShellFile(root, name) {
  let stats;
  try {
    stats = statSync(path.join(root, name));
  } catch {
    return false;
  }
  if (!stats.isFile()) {
    return false;
  }
  if (name.endsWith(SHELL_SUFFIX)) {
    return true;
  }
  return SHELL_SHEBANG.test(
    firstLine(readFileSync(path.join(root, name), "utf8")),
  );
}

/**
 * The version this check found on PATH: the lines that begin with the version label, joined.
 * @param {string} text
 * @returns {string}
 */
function versionOf(text) {
  return text
    .split("\n")
    .filter((line) => line.startsWith("version: "))
    .map((line) => line.slice("version: ".length))
    .join("\n");
}

/**
 * Lints every tracked shell file with the pinned ShellCheck, with every optional check enabled. A missing or other
 * version of the tool, or an empty file list, fails closed.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, io?: typeof stdio, commands?: Commands }} options
 * @returns {number}
 */
export function runShellcheck({
  root,
  env = process.env,
  io = stdio,
  commands = DEFAULT_COMMANDS,
}) {
  const version = commands.captureSync("shellcheck", ["--version"], {
    cwd: root,
    env,
  });
  io.err(version.stderr);
  if (version.status !== 0) {
    return version.status;
  }
  const installed = versionOf(version.stdout);
  if (installed !== PINNED_SHELLCHECK) {
    io.err(
      `check-shellcheck: found ShellCheck ${installed || "none"}; the gate pins ${PINNED_SHELLCHECK}\n`,
    );
    return EXIT_UNUSABLE;
  }

  // A failed listing yields no files, and the empty check after it fails closed.
  const listing = commands.captureSync("git", ["ls-files", "-z"], {
    cwd: root,
    env,
  });
  io.err(listing.stderr);
  const listed = listing.status === 0 ? listing.stdout.split("\0") : [];
  const files = listed.filter((name) => name !== "" && isShellFile(root, name));
  if (files.length === 0) {
    io.err("check-shellcheck: no tracked shell file was found\n");
    return EXIT_UNUSABLE;
  }

  const lint = commands.inheritSync(
    "shellcheck",
    ["--enable=all", "--external-sources", "--source-path=SCRIPTDIR", ...files],
    { cwd: root, env },
  );
  if (lint !== 0) {
    return lint;
  }
  io.out(
    `check-shellcheck: ${files.length} shell files pass ShellCheck ${PINNED_SHELLCHECK} with every check enabled\n`,
  );
  return 0;
}

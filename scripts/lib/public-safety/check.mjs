// The gate: decides what is outbound at each surface, collects it from Git, and hands it to the leaf. The leaf decides
// whether any of it is prohibited.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { addRangeHistory, nulList, SCREENED_CHANGES } from "./history.mjs";
import { runPreflight } from "./preflight.mjs";
import {
  assertCount,
  eachInTurn,
  newScope,
  readAll,
  run,
  scanError,
  ScanError,
  SCAN_PREFIX,
  utf8NameOf,
  withInterruptWatch,
} from "./scan.mjs";
import {
  byteString,
  bytesOf,
  isCommitId,
  splitNul,
  stripNewlines,
  utf8ByteString,
} from "./text.mjs";

/** The surfaces the gate accepts. A surface outside this set is refused rather than silently scanned. */
export const SURFACES = new Set([
  "commit-msg",
  "pre-commit",
  "pre-push",
  "pull-request",
  "main",
]);
const LEAF_NAME = "outbound-preflight.mjs";
const TERM_SET_DIR = "public-safety";
const TERM_SET_NAME = "shape-terms.txt";
const DEFAULT_TEMPORARY_DIRECTORY = "/tmp";
const NEWLINE = "\n";
const EXIT_SCAN_ERROR = 2;
// An index entry of a symbolic link starts with this mode.
const LINK_MODE_PREFIX = "120000 ";

/**
 * Leaf arguments that name files by their paths under a staging directory, so each finding names its own path.
 * @typedef {{ args: string[], dir: string }} Staging
 */

/**
 * The state of one gate run.
 * @typedef {{
 *   args: (string | Buffer)[],
 *   defaultTerms: string,
 *   listCount: number,
 *   lists: string,
 *   scope: import("./scan.mjs").Scope,
 * }} Gate
 */

/**
 * Runs Git in the repository root and returns its status and bytes.
 * @param {Gate} gate
 * @param {readonly string[]} args
 * @returns {Promise<import("./scan.mjs").Reply>}
 */
function git(gate, args) {
  return run(gate.scope, "git", args);
}

/**
 * The bytes of a listed path under the checkout. A name that is not UTF-8 keeps its bytes, which Node's file calls accept.
 * @param {string} root
 * @param {string} record - a byte string
 * @returns {Buffer}
 */
function pathUnder(root, record) {
  return Buffer.concat([Buffer.from(`${root}/`), bytesOf(record)]);
}

/**
 * Tells whether a listed path names a regular file, as `[[ -f ]]` does. A path that is gone is not a file. Any other
 * failure to read it refuses the scan, because a path that cannot be read cannot be screened.
 * @param {string} root
 * @param {string} record
 * @returns {boolean}
 */
function isRegularFile(root, record) {
  try {
    return statSync(pathUnder(root, record)).isFile();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    return scanError("cannot read a listed path's type");
  }
}

/**
 * Runs the leaf over the arguments gathered so far, then clears them. No arguments is a clean run with nothing to screen.
 * @param {Gate} gate
 * @param {string} surface
 * @returns {Promise<number>}
 */
async function leaf(gate, surface) {
  const { args } = gate;
  gate.args = [];
  if (args.length === 0) {
    return 0;
  }
  return runPreflight(["--surface", surface, ...args], {
    defaultTerms: gate.defaultTerms,
    scope: gate.scope,
  });
}

/**
 * Runs the leaf from inside a staging directory: the range history, or the targets of listed links.
 * @param {Gate} gate
 * @param {string} surface
 * @param {Staging} staging
 * @returns {Promise<number>}
 */
async function stagedLeaf(gate, surface, { args, dir }) {
  if (args.length === 0) {
    return 0;
  }
  const scope = { ...gate.scope, cwd: dir };
  return runPreflight(["--surface", surface, ...args], {
    defaultTerms: gate.defaultTerms,
    scope,
  });
}

/**
 * Stages the target of each listed symbolic link, as the index records it: that text is what Git publishes for a link,
 * wherever the link points. Every listed path must be in the index, so an index read that ends early refuses the scan.
 * @param {Gate} gate
 * @param {readonly string[]} listed - byte strings
 * @param {number} ordinal - the number this listing's files carry
 * @returns {Promise<Staging>}
 */
async function stageLinks(gate, listed, ordinal) {
  const indexed = await git(gate, ["ls-files", "-s", "-z"]);
  if (indexed.status !== 0) {
    scanError("cannot read the index");
  }
  const { records, tail } = splitNul(byteString(indexed.stdout));
  if (tail !== "") {
    scanError("the index listing ends before its last entry");
  }
  const unseen = new Set(listed);
  const wanted = new Set(listed);
  /** @type {{ name: string, object: string }[]} */
  const links = [];
  for (const record of records) {
    // An entry is "<mode> <object> <stage>", a tab, and the path.
    const tab = record.indexOf("\t");
    const name = record.slice(tab + 1);
    unseen.delete(name);
    if (record.startsWith(LINK_MODE_PREFIX) && wanted.has(name)) {
      const [, object = ""] = record.slice(0, tab).split(" ");
      links.push({ name, object });
    }
  }
  if (unseen.size > 0) {
    scanError("a listed path is missing from the index");
  }
  const dir = path.join(gate.lists, `links-${ordinal}`);
  await eachInTurn(links, async ({ name, object }) => {
    const blob = await git(gate, ["cat-file", "blob", object]);
    if (blob.status !== 0) {
      scanError("cannot read a link's target");
    }
    const parent = name.slice(0, name.lastIndexOf("/") + 1);
    mkdirSync(pathUnder(dir, parent), { recursive: true });
    // An unmerged path holds one entry per stage, so each target is added on its own line.
    appendFileSync(
      pathUnder(dir, name),
      Buffer.concat([blob.stdout, Buffer.from(NEWLINE)]),
    );
  });
  if (links.length === 0) {
    return { args: [], dir };
  }
  const linksFile = path.join(gate.lists, `link-files-${ordinal}`);
  writeFileSync(
    linksFile,
    nulList([...new Set(links.map(({ name }) => name))]),
  );
  return { args: ["--file-list", linksFile], dir };
}

/**
 * Lists the tracked tree, or the staged additions, and hands the paths to the leaf. A path is outbound as content and
 * as a name, and a listing that fails or ends early refuses the scan. Returns the staged targets of the listed links.
 * @param {Gate} gate
 * @param {readonly string[]} args
 * @returns {Promise<Staging>}
 */
async function addPaths(gate, args) {
  gate.listCount += 1;
  const { listCount: ordinal } = gate;
  const listed = await git(gate, args);
  if (listed.status !== 0) {
    scanError("cannot list the paths to scan");
  }
  const { records, tail } = splitNul(byteString(listed.stdout));
  if (tail !== "") {
    scanError("the path listing ends before its last path");
  }
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const names = [];
  let seen = 0;
  for (const record of readAll(gate.scope, "paths", records)) {
    seen += 1;
    names.push(record);
    if (isRegularFile(gate.scope.cwd, record)) {
      files.push(record);
    }
  }
  assertCount(
    seen,
    records.length,
    "the path listing ends before its last path",
  );
  const filesFile = path.join(gate.lists, `files-${ordinal}`);
  const namesFile = path.join(gate.lists, `names-${ordinal}`);
  writeFileSync(filesFile, nulList(files));
  writeFileSync(namesFile, nulList(names));
  if (files.length > 0) {
    gate.args.push("--file-list", filesFile);
  }
  if (names.length > 0) {
    gate.args.push("--names-list", namesFile);
  }
  return stageLinks(gate, records, ordinal);
}

/**
 * Screens one listing of paths: its files and names, then the targets of its links.
 * @param {Gate} gate
 * @param {readonly string[]} listing - the Git arguments that list the paths
 * @param {string} surface
 * @returns {Promise<number>}
 */
async function screenPaths(gate, listing, surface) {
  const links = await addPaths(gate, listing);
  const status = await leaf(gate, surface);
  return status === 0 ? stagedLeaf(gate, surface, links) : status;
}

/**
 * The ref name the run is on: the branch, or the short commit when HEAD is detached.
 * @param {Gate} gate
 * @returns {Promise<string | undefined>}
 */
async function currentRef(gate) {
  const symbolic = await git(gate, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "HEAD",
  ]);
  if (symbolic.status === 0) {
    return stripNewlines(byteString(symbolic.stdout));
  }
  const revision = await git(gate, ["rev-parse", "--short", "HEAD"]);
  return revision.status === 0
    ? stripNewlines(byteString(revision.stdout))
    : undefined;
}

/**
 * Adds the ref name and the head commit message as text inputs.
 * @param {Gate} gate
 */
async function headInputs(gate) {
  const ref = await currentRef(gate);
  if (ref === undefined) {
    scanError("cannot read the ref name");
  }
  const message = await git(gate, ["log", "-1", "--format=%B", "HEAD"]);
  if (message.status !== 0) {
    scanError("cannot read the head commit message");
  }
  gate.args.push(
    "--text",
    bytesOf(ref),
    "--text",
    bytesOf(stripNewlines(byteString(message.stdout))),
  );
}

/**
 * Adds the messages of a range as one text input. An invalid range prints its own refusal first, as the shell did.
 * @param {Gate} gate
 * @param {string} base
 * @param {string} head
 */
async function rangeText(gate, base, head) {
  if (!isCommitId(base) || !isCommitId(head)) {
    gate.scope.sinks.err(
      `${SCAN_PREFIX} blocked scan-error range input is not a commit ID${NEWLINE}`,
    );
    scanError("cannot read the range's messages");
  }
  const messages = await git(gate, ["log", "--format=%B", `${base}..${head}`]);
  if (messages.status !== 0) {
    scanError("cannot read the range's messages");
  }
  gate.args.push("--text", bytesOf(stripNewlines(byteString(messages.stdout))));
}

/**
 * Screens a range commit by commit: its ref, its messages, its tree of additions, and the history staged from it.
 * @param {Gate} gate
 * @param {string} base
 * @param {string} head
 * @returns {Promise<number>}
 */
async function screenRange(gate, base, head) {
  gate.args.push("--text", base, "--text", head);
  const ref = await leaf(gate, "ref");
  if (ref !== 0) {
    return ref;
  }
  await rangeText(gate, base, head);
  const commits = await leaf(gate, "commit");
  if (commits !== 0) {
    return commits;
  }
  gate.listCount += 1;
  const history = await addRangeHistory(
    gate.scope,
    gate.lists,
    base,
    head,
    gate.listCount,
  );
  if (history.names !== undefined) {
    gate.args.push("--names-list", history.names);
  }
  const diff = await leaf(gate, "diff");
  if (diff !== 0) {
    return diff;
  }
  return stagedLeaf(gate, "diff", {
    args: history.files === undefined ? [] : ["--file-list", history.files],
    dir: history.history,
  });
}

/**
 * The pull-request surface: a message, a declared range, or the head of the checked-out tree.
 * @param {Gate} gate
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function pullRequest(gate, env) {
  const message = env.PUBLIC_SAFETY_MESSAGE;
  const base = env.PUBLIC_SAFETY_BASE ?? "";
  const head = env.PUBLIC_SAFETY_HEAD ?? "";
  if (message !== undefined) {
    gate.args.push("--text", utf8ByteString(message));
    return leaf(gate, "commit");
  }
  if (base !== "" || head !== "") {
    if (base === "" || head === "") {
      scanError("pull-request range is incomplete");
    }
    return screenRange(gate, base, head);
  }
  await headInputs(gate);
  const ref = await leaf(gate, "ref");
  if (ref !== 0) {
    return ref;
  }
  return screenPaths(gate, ["ls-files", "-z"], "baseline");
}

/**
 * The commit-msg surface: the declared message and the ref name.
 * @param {Gate} gate
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function commitMessage(gate, env) {
  const message = env.PUBLIC_SAFETY_MESSAGE;
  if (message === undefined) {
    scanError("commit-msg received no declared message");
  }
  const ref = await currentRef(gate);
  if (ref === undefined) {
    scanError("cannot read the ref name");
  }
  gate.args.push("--text", utf8ByteString(message), "--text", bytesOf(ref));
  return leaf(gate, "commit");
}

/**
 * Runs the surface's stages in the shell's order. A nonzero status ends the run with that status.
 * @param {Gate} gate
 * @param {string} surface
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function dispatch(gate, surface, env) {
  if (surface === "commit-msg") {
    return commitMessage(gate, env);
  }
  if (surface === "pre-commit") {
    const tracked = await screenPaths(gate, ["ls-files", "-z"], "baseline");
    if (tracked !== 0) {
      return tracked;
    }
    const staged = ["diff", "--cached", "--name-only", "-z", SCREENED_CHANGES];
    return screenPaths(gate, staged, "diff");
  }
  if (surface === "pre-push") {
    const base = env.PUBLIC_SAFETY_BASE ?? "";
    const head = env.PUBLIC_SAFETY_HEAD ?? "";
    if (base === "" || head === "") {
      scanError("pre-push received no declared range");
    }
    return screenRange(gate, base, head);
  }
  if (surface === "pull-request") {
    return pullRequest(gate, env);
  }
  await headInputs(gate);
  const ref = await leaf(gate, "ref");
  if (ref !== 0) {
    return ref;
  }
  return screenPaths(gate, ["ls-files", "-z"], "baseline");
}

/**
 * The gate's steps in order: the repository, the leaf, the surface, the working directory, and the dispatch.
 * @param {import("./scan.mjs").Scope} base
 * @param {string} here
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function gateRun(base, here, env) {
  const top = await run(base, "git", [
    "-C",
    here,
    "rev-parse",
    "--show-toplevel",
  ]);
  if (top.status !== 0) {
    scanError("not inside a Git repository");
  }
  const root =
    utf8NameOf(stripNewlines(byteString(top.stdout))) ??
    scanError("the checkout path is not valid UTF-8");
  if (!existsSync(path.join(here, LEAF_NAME))) {
    scanError("the leaf wrapper is missing or not executable");
  }
  const surface = env.RHINO_GATE_SURFACE ?? "";
  if (surface === "") {
    scanError("RHINO_GATE_SURFACE is unset");
  }
  if (!SURFACES.has(surface)) {
    scanError("RHINO_GATE_SURFACE is not a known surface");
  }
  const scope = { ...base, cwd: root };
  const temporary =
    env.TMPDIR === undefined || env.TMPDIR === ""
      ? DEFAULT_TEMPORARY_DIRECTORY
      : env.TMPDIR;
  let lists;
  try {
    lists = mkdtempSync(path.join(temporary, "public-safety-lists."));
  } catch {
    scanError("cannot create a working directory");
  }
  try {
    /** @type {Gate} */
    const gate = {
      args: [],
      defaultTerms: path.join(here, TERM_SET_DIR, TERM_SET_NAME),
      listCount: 0,
      lists,
      scope,
    };
    const status = await dispatch(gate, surface, env);
    if (status !== 0) {
      return status;
    }
    scope.sinks.out(Buffer.from(`${SCAN_PREFIX} ${surface}: clean${NEWLINE}`));
    return 0;
  } finally {
    rmSync(lists, { force: true, recursive: true });
  }
}

/**
 * Runs the gate for one surface. A refusal is written as a scan error, and the working directory is removed. A caller
 * that passes sinks receives the output in place of the process streams.
 * @param {{ env: NodeJS.ProcessEnv, here: string, sinks?: import("./scan.mjs").Sinks }} input
 * @returns {Promise<number>}
 */
export async function runCheck(input) {
  const { env, here, sinks } = input;
  const base = newScope({ cwd: here, env, sinks });
  return withInterruptWatch(base, async () => {
    try {
      return await gateRun(base, here, env);
    } catch (error) {
      const message =
        error instanceof ScanError
          ? error.message
          : "the gate failed unexpectedly";
      base.sinks.err(`${SCAN_PREFIX} blocked scan-error ${message}${NEWLINE}`);
      return EXIT_SCAN_ERROR;
    }
  });
}

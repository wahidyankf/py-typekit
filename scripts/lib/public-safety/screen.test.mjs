// Term screening of paths: a path that holds a term is named as a blocked path, and a non-ASCII path with the term is
// still screened and blocked.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runPreflight } from "./preflight.mjs";
import { newScope } from "./scan.mjs";
import {
  isolatedEnv,
  pathWith,
  stubScannerCache,
  tempDir,
  writeStandIn,
} from "./test-harness.mjs";

const EXIT_BLOCKED = 1;
const EXIT_SCAN_ERROR = 2;
const TERM = "zz-screen-private-term";

/**
 * A leaf run over a directory the test owns, with the captured ledger output.
 * @param {string} dir
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [extra] - Environment values to add to the run.
 * @returns {Promise<{ err: string, out: string, status: number }>}
 */
async function screenRun(dir, argv, extra = {}) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  const scope = newScope({
    cwd: dir,
    env: isolatedEnv({
      PUBLIC_SAFETY_CACHE: path.join(dir, "cache"),
      TMPDIR: path.join(dir, "tmp"),
      ...extra,
    }),
    sinks: {
      err: (text) => {
        err.push(text);
      },
      out: (bytes) => {
        out.push(bytes.toString("latin1"));
      },
    },
  });
  const status = await runPreflight(argv, {
    defaultTerms: path.join(dir, "terms.txt"),
    scope,
  });
  return { err: err.join(""), out: out.join(""), status };
}

/**
 * A directory with a term set, a cache, a temporary directory, and the given files.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, string>} files
 * @returns {string}
 */
function screenFixture(t, files) {
  const dir = tempDir(t);
  mkdirSync(path.join(dir, "tmp"));
  stubScannerCache(path.join(dir, "cache"));
  writeFileSync(
    path.join(dir, "terms.txt"),
    `maintainer-path\tliteral\t${TERM}\n`,
  );
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

/**
 * Encodes a text as the byte string the run reports, one character per byte.
 * @param {string} text
 * @returns {string}
 */
const latin1 = (text) => Buffer.from(text, "utf8").toString("latin1");

await test("a path that holds the term is named as a blocked path, and its own name is never printed", async (t) => {
  const name = `${TERM}.md`;
  const dir = screenFixture(t, { [name]: `content with ${TERM}\n` });
  const run = await screenRun(dir, [
    "--surface",
    "baseline",
    "--terms",
    path.join(dir, "terms.txt"),
    "--file",
    name,
  ]);
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.out, /finding maintainer-path <blocked-path>:1/u);
  assert.ok(!run.out.includes(TERM));
});

await test("a non-ASCII path that holds the term is still screened and blocked", async (t) => {
  const name = "café-notes.md";
  const dir = screenFixture(t, { [name]: `content with ${TERM}\n` });
  const run = await screenRun(dir, [
    "--surface",
    "baseline",
    "--terms",
    path.join(dir, "terms.txt"),
    "--file",
    name,
  ]);
  assert.equal(run.status, EXIT_BLOCKED);
  assert.match(run.out, /finding maintainer-path/u);
});

await test("a matched non-ASCII path is named by its masked path and its exact line", async (t) => {
  const term = "Jöhn-private";
  const dir = screenFixture(t, {
    "Jöhn-private-notes.md": "line one\nline two Jöhn-private\n",
    "ö-notes.md": "first\nsecond Jöhn-private\n",
  });
  writeFileSync(
    path.join(dir, "terms.txt"),
    `maintainer-path\tliteral\t${term}\n`,
  );
  const run = await screenRun(dir, [
    "--surface",
    "baseline",
    "--terms",
    path.join(dir, "terms.txt"),
    "--file",
    "Jöhn-private-notes.md",
    "--file",
    "ö-notes.md",
  ]);
  assert.equal(run.status, EXIT_BLOCKED);
  assert.deepEqual(
    run.out
      .split("\n")
      .filter((line) => line !== "")
      .toSorted(),
    [
      "[public-safety] finding maintainer-path <blocked-path>:2",
      `[public-safety] finding maintainer-path ${latin1("ö-notes.md")}:2`,
    ].toSorted(),
  );
  assert.ok(!run.out.includes(latin1(term)));
});

await test("a term screen whose grep cannot run refuses the scan rather than reading the path as clean", async (t) => {
  const dir = screenFixture(t, { "notes.md": "zz-regex-abc\n" });
  writeFileSync(
    path.join(dir, "terms.txt"),
    "maintainer-path\tregex\tzz-regex-[a-z]+\n",
  );
  const bin = path.join(dir, "bin");
  writeStandIn(bin, "grep", [
    String.raw`case "$*" in -qE\ -f*) exit 2 ;; esac`,
  ]);
  const run = await screenRun(
    dir,
    [
      "--surface",
      "baseline",
      "--terms",
      path.join(dir, "terms.txt"),
      "--file",
      "notes.md",
    ],
    { PATH: pathWith(bin) },
  );
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.out, "");
});

await test("a name grep reports that no input named refuses the scan, rather than being screened without a label", async (t) => {
  const dir = screenFixture(t, { "notes.md": "clean\n" });
  const bin = path.join(dir, "bin");
  writeStandIn(bin, "grep", [
    String.raw`case "$*" in *--null*) printf 'ghost.txt\0'; exit 0 ;; esac`,
  ]);
  const run = await screenRun(
    dir,
    [
      "--surface",
      "baseline",
      "--terms",
      path.join(dir, "terms.txt"),
      "--file",
      "notes.md",
    ],
    { PATH: pathWith(bin) },
  );
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.match(run.err, /an input name has no label/u);
  assert.equal(run.out, "");
});

await test("a line-number read whose grep cannot run refuses the scan rather than reporting line zero", async (t) => {
  const dir = screenFixture(t, { "notes.md": `content with ${TERM}\n` });
  const bin = path.join(dir, "bin");
  writeStandIn(bin, "grep", [
    String.raw`case "$*" in -n[EF]\ -f*) exit 2 ;; esac`,
  ]);
  const run = await screenRun(
    dir,
    [
      "--surface",
      "baseline",
      "--terms",
      path.join(dir, "terms.txt"),
      "--file",
      "notes.md",
    ],
    { PATH: pathWith(bin) },
  );
  assert.equal(run.status, EXIT_SCAN_ERROR);
  assert.equal(run.out, "");
});

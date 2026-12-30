import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { captureSync } from "./process.mjs";
import {
  evaluateCoverage,
  groupsOf,
  parseCoveragePy,
  parseLcov,
  runScriptCoverage,
  FLOOR,
} from "./script-coverage.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const LCOV_FILE =
  "SF:/repo/scripts/a.mjs\nFNF:2\nFNH:2\nLF:4\nLH:4\nBRF:2\nBRH:2\nend_of_record\n";

/**
 * Builds a tiny Git repository from files, so the runner lists exactly those files as tracked.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, string>} files
 * @returns {string} the repository root
 */
function fixtureRepo(t, files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "script-coverage-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  /**
   * @param {string[]} args
   * @returns {ReturnType<typeof captureSync>}
   */
  const git = (args) =>
    captureSync("git", ["-C", dir, ...args], {
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: os.devNull,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });
  git(["init", "-q"]);
  git(["add", "-A"]);
  return dir;
}

/**
 * Collects the messages a run writes.
 * @returns {{ io: { out: (text: string) => void, err: (text: string) => void }, out: string[], err: string[] }}
 */
function collector() {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  return {
    err,
    io: { err: (text) => err.push(text), out: (text) => out.push(text) },
    out,
  };
}

const EXPECTED_FLOOR = 99;
const LCOV_RECORDS = 2;
const FINDING_COUNT = 2;
const EXIT_USAGE = 2;
const TESTS_STATUS = 3;
const JSON_STATUS = 4;

await test("the floor is 99 percent, the same for lines, branches, and functions", () => {
  assert.equal(FLOOR, EXPECTED_FLOOR);
});

await test("an LCOV report reads the found and hit counts of each file", () => {
  const records = parseLcov(
    `${LCOV_FILE}SF:/repo/scripts/b.mjs\nLF:0\nLH:0\nend_of_record\n`,
  );
  assert.deepEqual(records.get("/repo/scripts/a.mjs"), {
    branches: { found: 2, hit: 2 },
    functions: { found: 2, hit: 2 },
    lines: { found: 4, hit: 4 },
  });
  assert.equal(records.size, LCOV_RECORDS);
});

await test("an LCOV record without its function or branch counts reads them as empty", () => {
  const records = parseLcov("SF:/repo/x.mjs\nLF:2\nLH:2\nend_of_record\n");
  assert.deepEqual(records.get("/repo/x.mjs"), {
    branches: { found: 0, hit: 0 },
    functions: { found: 0, hit: 0 },
    lines: { found: 2, hit: 2 },
  });
});

await test("a Python coverage report reads lines and branches, and has no functions", () => {
  const json = JSON.stringify({
    files: {
      "scripts/lib/x.py": {
        summary: {
          covered_branches: 4,
          covered_lines: 9,
          num_branches: 4,
          num_statements: 10,
        },
      },
    },
  });
  assert.deepEqual(parseCoveragePy(json).get("scripts/lib/x.py"), {
    branches: { found: 4, hit: 4 },
    functions: null,
    lines: { found: 10, hit: 9 },
  });
});

await test("a coverage.py report that is not JSON, or lacks a file's summary counts, is refused as malformed", () => {
  const malformed = [
    "{",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ files: { "scripts/lib/x.py": {} } }),
    JSON.stringify({
      files: {
        "scripts/lib/x.py": {
          summary: {
            covered_branches: "4",
            covered_lines: 9,
            num_branches: 4,
            num_statements: 10,
          },
        },
      },
    }),
  ];
  for (const text of malformed) {
    assert.throws(
      () => parseCoveragePy(text),
      /coverage\.py report is malformed/u,
      text,
    );
  }
});

await test("a file exactly at the floor passes, and one hit short of it fails", () => {
  const atFloor = new Map([
    [
      "scripts/a.mjs",
      {
        branches: { found: 100, hit: 99 },
        functions: { found: 100, hit: 100 },
        lines: { found: 1000, hit: 990 },
      },
    ],
  ]);
  assert.deepEqual(evaluateCoverage(["scripts/a.mjs"], atFloor), []);
  const below = new Map([
    [
      "scripts/a.mjs",
      {
        branches: { found: 1000, hit: 989 },
        functions: { found: 1, hit: 1 },
        lines: { found: 1, hit: 1 },
      },
    ],
  ]);
  const findings = evaluateCoverage(["scripts/a.mjs"], below);
  assert.equal(findings.length, 1);
  assert.match(
    findings[0] ?? "",
    /scripts\/a\.mjs: branches 98\.9% is below 99%/u,
  );
});

await test("each measure below the floor is its own finding, and a measure with no count is whole", () => {
  const records = new Map([
    [
      "scripts/a.mjs",
      {
        branches: { found: 0, hit: 0 },
        functions: { found: 2, hit: 1 },
        lines: { found: 10, hit: 9 },
      },
    ],
  ]);
  const findings = evaluateCoverage(["scripts/a.mjs"], records);
  assert.equal(findings.length, FINDING_COUNT);
  assert.match(findings[0] ?? "", /lines 90\.0%/u);
  assert.match(findings[1] ?? "", /functions 50\.0%/u);
});

await test("a production file absent from the report is a finding, so an unloaded file cannot pass", () => {
  const findings = evaluateCoverage(["scripts/never-loaded.mjs"], new Map());
  assert.deepEqual(findings, [
    "scripts/never-loaded.mjs: not in the coverage report (no test loaded it)",
  ]);
});

await test("the tracked files of this checkout each belong to exactly one coverage group", () => {
  const tracked = captureSync("git", ["-C", root, "ls-files"], {})
    .stdout.split("\n")
    .filter((name) => name !== "");
  /** @type {Map<string, string>} */
  const owners = new Map();
  for (const [group, names] of Object.entries(groupsOf(tracked))) {
    for (const name of names.production) {
      assert.equal(owners.has(name), false, `${name} is in two groups`);
      owners.set(name, group);
    }
  }
  const expectedProduction = tracked.filter(
    (name) =>
      name.startsWith("scripts/") &&
      /\.(?:mjs|py)$/u.test(name) &&
      !/(?:\.test\.mjs|\/test-[^/]*\.py|^scripts\/semgrep\/)/u.test(name) &&
      !name.endsWith("test-harness.mjs") &&
      name !== "scripts/lib/entry-run.mjs" &&
      name !== "scripts/lib/js-toolchain-fixtures.mjs",
  );
  assert.deepEqual(
    [...owners.keys()].toSorted((a, b) => a.localeCompare(b)),
    expectedProduction.toSorted((a, b) => a.localeCompare(b)),
  );
});

await test("arguments that name no group, or an unknown one, are refused with status 2", () => {
  const none = collector();
  assert.equal(runScriptCoverage({ argv: [], io: none.io, root }), EXIT_USAGE);
  assert.match(none.err.join(""), /--group/u);
  const unknown = collector();
  assert.equal(
    runScriptCoverage({ argv: ["--group", "nope"], io: unknown.io, root }),
    EXIT_USAGE,
  );
  assert.match(unknown.err.join(""), /unknown group nope/u);
});

await test("a group runs its tests with the floor and checks the report, and its status passes through", (t) => {
  const fixture = fixtureRepo(t, {
    "scripts/a.mjs": "export const a = 1;\n",
    "scripts/a.test.mjs":
      'import { a } from "./a.mjs";\nif (a !== 1) throw new Error("bad");\n',
  });
  const done = collector();
  const status = runScriptCoverage({
    argv: ["--group", "scripts"],
    io: done.io,
    root: fixture,
  });
  assert.equal(status, 0, done.err.join("") + done.out.join(""));
});

await test("a production file no test loads fails the run, even though its test passes", (t) => {
  const fixture = fixtureRepo(t, {
    "scripts/a.mjs": "export const a = 1;\n",
    "scripts/a.test.mjs":
      'import { a } from "./a.mjs";\nif (a !== 1) throw new Error("bad");\n',
    "scripts/b.mjs": "export const b = 2;\n",
  });
  const done = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "scripts"],
      io: done.io,
      root: fixture,
    }),
    1,
  );
  assert.ok(
    done.err.join("").includes("scripts/b.mjs: not in the coverage report"),
    done.err.join(""),
  );
});

await test("a production file below the floor fails the run", (t) => {
  const fixture = fixtureRepo(t, {
    "scripts/c.mjs":
      "export function c(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\n",
    "scripts/c.test.mjs":
      'import { c } from "./c.mjs";\nif (c(true) !== 1) throw new Error("bad");\n',
  });
  const done = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "scripts"],
      io: done.io,
      root: fixture,
    }),
    1,
  );
  assert.ok(
    done.err.join("").includes("scripts/c.mjs: branches"),
    done.err.join(""),
  );
});

await test("the entry is wired to the runner, so a run with no group is refused with status 2", () => {
  const run = captureSync("node", ["scripts/check-script-coverage.mjs"], {
    cwd: root,
  });
  assert.equal(run.status, EXIT_USAGE, run.stderr);
  assert.match(run.stderr, /--group/u);
});

await test("a measure a report does not count, such as functions in Python, is not judged", () => {
  const records = new Map([
    [
      "scripts/x.py",
      {
        branches: { found: 1, hit: 1 },
        functions: null,
        lines: { found: 1, hit: 1 },
      },
    ],
  ]);
  assert.deepEqual(evaluateCoverage(["scripts/x.py"], records), []);
});

/**
 * A fake for the Python run: pytest answers with testsStatus, and coverage json writes the report it is given.
 * @param {{ testsStatus?: number, jsonStatus?: number, hit: number }} options
 * @returns {{ run: (command: string, args: readonly string[]) => number, commands: string[][] }}
 */
function fakePython({ testsStatus = 0, jsonStatus = 0, hit }) {
  /** @type {string[][]} */
  const commands = [];
  const files = Object.fromEntries(
    groupsOf(
      captureSync("git", ["-C", root, "ls-files"], {})
        .stdout.split("\n")
        .filter((name) => name !== ""),
    ).python.production.map((name) => [
      name,
      {
        summary: {
          covered_branches: hit,
          covered_lines: hit,
          num_branches: 1,
          num_statements: 1,
        },
      },
    ]),
  );
  return {
    commands,
    run: (command, args) => {
      commands.push([command, ...args]);
      if (args.includes("pytest")) {
        return testsStatus;
      }
      if (args.includes("json")) {
        if (jsonStatus === 0) {
          writeFileSync(
            args[args.indexOf("-o") + 1] ?? "",
            JSON.stringify({ files }),
          );
        }
        return jsonStatus;
      }
      return 0;
    },
  };
}

await test("the Python group runs its tests under branch coverage, then judges the JSON report", () => {
  const fake = fakePython({ hit: 1 });
  const collected = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "python"],
      io: collected.io,
      root,
      run: fake.run,
    }),
    0,
    collected.err.join(""),
  );
  assert.ok(
    fake.commands.some(
      (args) => args.includes("--branch") && args.includes("pytest"),
    ),
  );
  assert.ok(
    fake.commands.some((args) => args.includes(`--fail-under=${FLOOR}`)),
  );
  assert.match(collected.out.join(""), /group python/u);
});

await test("the Python group keeps a failing test run's status, and refuses a report that is not written", () => {
  const failingTests = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "python"],
      io: failingTests.io,
      root,
      run: fakePython({ hit: 1, testsStatus: TESTS_STATUS }).run,
    }),
    TESTS_STATUS,
  );
  const failingJson = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "python"],
      io: failingJson.io,
      root,
      run: fakePython({ hit: 1, jsonStatus: JSON_STATUS }).run,
    }),
    JSON_STATUS,
  );
});

await test("a Python production file below the floor fails the Python group", () => {
  const collected = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "python"],
      io: collected.io,
      root,
      run: fakePython({ hit: 0 }).run,
    }),
    1,
  );
  assert.match(collected.err.join(""), /branches 0\.0% is below 99%/u);
});

await test("a Python run that writes a malformed report fails its group with a finding, and prints no pass line", () => {
  const collected = collector();
  const status = runScriptCoverage({
    argv: ["--group", "python"],
    io: collected.io,
    root,
    run: (command, args) => {
      if (args.includes("json")) {
        writeFileSync(String(args[args.indexOf("-o") + 1]), "{");
      }
      return 0;
    },
  });
  assert.equal(status, 1);
  assert.match(
    collected.err.join(""),
    /script-coverage: the coverage\.py report is malformed/u,
  );
  assert.equal(collected.out.join(""), "");
});

/**
 * A fake for a Node run: it records each command, and writes the LCOV text it is given, or none when text is absent.
 * @param {string} [lcovText]
 * @returns {{ run: (command: string, args: readonly string[]) => number, commands: string[][] }}
 */
function fakeNode(lcovText) {
  /** @type {string[][]} */
  const commands = [];
  return {
    commands,
    run: (command, args) => {
      commands.push([command, ...args]);
      const destination = args.find(
        (arg) =>
          arg.startsWith("--test-reporter-destination=") &&
          !arg.endsWith("=stdout"),
      );
      if (destination !== undefined && lcovText !== undefined) {
        writeFileSync(
          destination.slice("--test-reporter-destination=".length),
          lcovText,
        );
      }
      return 0;
    },
  };
}

await test("the public-safety group runs one test at a time, and the other Node groups run at the default", () => {
  const publicSafety = fakeNode();
  runScriptCoverage({
    argv: ["--group", "public-safety"],
    io: collector().io,
    root,
    run: publicSafety.run,
  });
  assert.ok(publicSafety.commands[0]?.includes("--test-concurrency=1"));
  const scripts = fakeNode();
  runScriptCoverage({
    argv: ["--group", "scripts"],
    io: collector().io,
    root,
    run: scripts.run,
  });
  assert.equal(
    scripts.commands[0]?.some((arg) => arg.startsWith("--test-concurrency")),
    false,
  );
});

await test("a Node run that writes no coverage report fails its group", () => {
  const collected = collector();
  assert.equal(
    runScriptCoverage({
      argv: ["--group", "scripts"],
      io: collected.io,
      root,
      run: fakeNode().run,
    }),
    1,
  );
  assert.match(collected.err.join(""), /no coverage report was written/u);
});

await test("a coverage group with no test file is refused before any of its tests run", (t) => {
  const repo = fixtureRepo(t, {
    "scripts/check-tracked-paths.mjs": "export const a = 1;\n",
  });
  const fake = fakeNode("");
  const messages = collector();
  assert.notEqual(
    runScriptCoverage({
      argv: ["--group", "tracked-paths"],
      io: messages.io,
      root: repo,
      run: fake.run,
    }),
    0,
  );
  assert.deepEqual(fake.commands, []);
});

await test("a coverage group with no production file is refused before any of its tests run", (t) => {
  const repo = fixtureRepo(t, {
    "scripts/check-tracked-paths.test.mjs": 'import "node:test";\n',
  });
  const fake = fakeNode("");
  const messages = collector();
  assert.notEqual(
    runScriptCoverage({
      argv: ["--group", "tracked-paths"],
      io: messages.io,
      root: repo,
      run: fake.run,
    }),
    0,
  );
  assert.deepEqual(fake.commands, []);
});

await test("a failed tracked-file listing refuses the coverage run", (t) => {
  const notRepo = mkdtempSync(
    path.join(os.tmpdir(), "script-coverage-norepo-"),
  );
  t.after(() => rmSync(notRepo, { force: true, recursive: true }));
  const fake = fakeNode("");
  const messages = collector();
  assert.notEqual(
    runScriptCoverage({
      argv: ["--group", "tracked-paths"],
      io: messages.io,
      root: notRepo,
      run: fake.run,
    }),
    0,
  );
  assert.deepEqual(fake.commands, []);
});

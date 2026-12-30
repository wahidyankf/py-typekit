// The coverage gates: every production script under scripts/ reaches the floor for its lines and branches (and its
// functions, in JavaScript), and none is missing from the report. Each group runs its own test files and measures only
// its own production files, so no test file runs in two gates. The entry is scripts/check-script-coverage.mjs.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { captureSync, envWithout, inheritSync, stdio } from "./process.mjs";

export const FLOOR = 99;
const PERCENT = 100;
const LCOV_FIELDS = 2;
const GROUP_NAMES = ["public-safety", "tracked-paths", "python", "scripts"];
const EXIT_USAGE = 2;
const EXIT_FAILED = 1;
const NESTED_RUN_VARIABLES = ["NODE_TEST_CONTEXT", "NODE_V8_COVERAGE"];
const MEASURES = ["lines", "branches", "functions"];
// Helpers that only tests import. They are not production scripts, so no report needs to hold them.
const HELPERS = new Set([
  "scripts/lib/entry-run.mjs",
  "scripts/lib/js-toolchain-fixtures.mjs",
  "scripts/lib/public-safety/test-harness.mjs",
]);
const PUBLIC_SAFETY_TEST =
  /^scripts\/(?:check-public-safety\.test\.mjs|outbound-preflight[^/]*\.test\.mjs|public-safety-wiring\.test\.mjs|lib\/public-safety\/[^/]+\.test\.mjs)$/u;
const PUBLIC_SAFETY_PRODUCTION =
  /^scripts\/(?:check-public-safety\.mjs|outbound-preflight\.mjs|lib\/public-safety\/[^/]+\.mjs)$/u;
const TRACKED_PATHS_TEST = "scripts/check-tracked-paths.test.mjs";
const TRACKED_PATHS_PRODUCTION = new Set([
  "scripts/check-tracked-paths.mjs",
  "scripts/lib/tracked-paths.mjs",
]);
// The Semgrep rule fixtures are inputs to the rule tests, not production scripts.
const SEMGREP_PREFIX = "scripts/semgrep/";
const PYTHON_TEST = /^scripts\/(?:[^/]+\/)*test-[^/]*\.py$/u;
const MALFORMED_PYTHON_REPORT =
  "the coverage.py report is malformed: it is not JSON, or a file lacks its summary counts";
const SUMMARY_COUNTS = [
  "covered_branches",
  "covered_lines",
  "num_branches",
  "num_statements",
];

/**
 * @param {string} name
 * @returns {boolean}
 */
const isNodeTest = (name) =>
  name.startsWith("scripts/") && name.endsWith(".test.mjs");
/**
 * @param {string} name
 * @returns {boolean}
 */
const isNodeProduction = (name) =>
  name.startsWith("scripts/") &&
  name.endsWith(".mjs") &&
  !name.endsWith(".test.mjs") &&
  !name.startsWith(SEMGREP_PREFIX) &&
  !HELPERS.has(name);
/**
 * @param {string} name
 * @returns {boolean}
 */
const isPythonProduction = (name) =>
  name.startsWith("scripts/") &&
  name.endsWith(".py") &&
  !PYTHON_TEST.test(name);

/**
 * The four groups and the files each one owns: its test files, and the production files its report must hold.
 * @param {readonly string[]} tracked
 * @returns {Record<"public-safety" | "tracked-paths" | "scripts" | "python", { tests: string[], production: string[] }>}
 */
export function groupsOf(tracked) {
  return {
    "public-safety": {
      production: tracked.filter(
        (name) => isNodeProduction(name) && PUBLIC_SAFETY_PRODUCTION.test(name),
      ),
      tests: tracked.filter((name) => PUBLIC_SAFETY_TEST.test(name)),
    },
    python: {
      production: tracked.filter((name) => isPythonProduction(name)),
      tests: tracked.filter((name) => PYTHON_TEST.test(name)),
    },
    scripts: {
      production: tracked.filter(
        (name) =>
          isNodeProduction(name) &&
          !PUBLIC_SAFETY_PRODUCTION.test(name) &&
          !TRACKED_PATHS_PRODUCTION.has(name),
      ),
      tests: tracked.filter(
        (name) =>
          isNodeTest(name) &&
          !PUBLIC_SAFETY_TEST.test(name) &&
          name !== TRACKED_PATHS_TEST,
      ),
    },
    "tracked-paths": {
      production: tracked.filter((name) => TRACKED_PATHS_PRODUCTION.has(name)),
      tests: tracked.filter((name) => name === TRACKED_PATHS_TEST),
    },
  };
}

/**
 * Reads an LCOV report into the found and hit counts of each file, keyed by the path the report names.
 * @param {string} text
 * @returns {Map<string, { lines: Count, branches: Count, functions: Count }>}
 */
export function parseLcov(text) {
  /** @type {Map<string, { lines: Count, branches: Count, functions: Count }>} */
  const records = new Map();
  /** @type {{ file: string, lines: Count, branches: Count, functions: Count } | undefined} */
  let current;
  for (const line of text.split("\n")) {
    if (line.startsWith("SF:")) {
      current = {
        branches: { found: 0, hit: 0 },
        file: line.slice("SF:".length),
        functions: { found: 0, hit: 0 },
        lines: { found: 0, hit: 0 },
      };
    } else if (current !== undefined) {
      const [key, value] = line.split(":", LCOV_FIELDS);
      const number = Number(value);
      if (key === "LF") {
        current.lines.found = number;
      } else if (key === "LH") {
        current.lines.hit = number;
      } else if (key === "BRF") {
        current.branches.found = number;
      } else if (key === "BRH") {
        current.branches.hit = number;
      } else if (key === "FNF") {
        current.functions.found = number;
      } else if (key === "FNH") {
        current.functions.hit = number;
      } else if (key === "end_of_record") {
        records.set(current.file, {
          branches: current.branches,
          functions: current.functions,
          lines: current.lines,
        });
        current = undefined;
      }
    }
  }
  return records;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * @param {unknown} value
 * @returns {boolean} whether the value is a record that holds each summary count as a number
 */
const isSummary = (value) =>
  isRecord(value) &&
  SUMMARY_COUNTS.every((key) => typeof value[key] === "number");

/**
 * The shape the Python gate reads: a files record, each file with a summary of counts.
 * @param {unknown} value
 * @returns {value is CoverageReport}
 */
const isCoverageReport = (value) =>
  isRecord(value) &&
  isRecord(value.files) &&
  Object.values(value.files).every(
    (entry) => isRecord(entry) && isSummary(entry.summary),
  );

/**
 * Reads a coverage.py JSON report. coverage.py counts no functions, so a Python record has none. A report that is not
 * JSON, or that lacks the summary counts of a file, throws the malformed-report message.
 * @param {string} text
 * @returns {Map<string, { lines: Count, branches: Count, functions: null }>}
 */
export function parseCoveragePy(text) {
  /** @type {unknown} */
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    throw new Error(MALFORMED_PYTHON_REPORT);
  }
  if (!isCoverageReport(report)) {
    throw new Error(MALFORMED_PYTHON_REPORT);
  }
  /** @type {Map<string, { lines: Count, branches: Count, functions: null }>} */
  const records = new Map();
  for (const [name, entry] of Object.entries(report.files)) {
    const { summary } = entry;
    records.set(name, {
      branches: { found: summary.num_branches, hit: summary.covered_branches },
      functions: null,
      lines: { found: summary.num_statements, hit: summary.covered_lines },
    });
  }
  return records;
}

/**
 * Judges each production file: it must appear in the report, and each measure must reach the floor. A count of
 * nothing is whole. The comparison is exact, so 98.9 percent fails and 99.0 percent passes.
 * @param {readonly string[]} production
 * @param {Map<string, Record<string, Count | null>>} records
 * @returns {string[]}
 */
export function evaluateCoverage(production, records) {
  /** @type {string[]} */
  const findings = [];
  for (const name of production) {
    const record = records.get(name);
    if (record === undefined) {
      findings.push(`${name}: not in the coverage report (no test loaded it)`);
      continue;
    }
    for (const measure of MEASURES) {
      const count = record[measure];
      if (count === null || count === undefined) {
        continue;
      }
      if (count.hit * PERCENT < FLOOR * count.found) {
        const percent = (PERCENT * count.hit) / count.found;
        findings.push(
          `${name}: ${measure} ${percent.toFixed(1)}% is below ${FLOOR}%`,
        );
      }
    }
  }
  return findings;
}

/**
 * @typedef {{ found: number, hit: number }} Count
 */
/**
 * The summary counts of one file in a coverage.py JSON report.
 * @typedef {{ files: Record<string, { summary: { num_statements: number, covered_lines: number, num_branches: number, covered_branches: number } }> }} CoverageReport
 */

/**
 * Judges one coverage.py report: its findings, or the one finding that the report cannot be read.
 * @param {readonly string[]} production
 * @param {string} text
 * @returns {string[]}
 */
function judgePythonReport(production, text) {
  /** @type {ReturnType<typeof parseCoveragePy> | undefined} */
  let records;
  try {
    records = parseCoveragePy(text);
  } catch {
    return [MALFORMED_PYTHON_REPORT];
  }
  return evaluateCoverage(production, records);
}

/**
 * A report path as a repository-relative name, so the report and the production list compare.
 * @param {string} root
 * @param {string} reported
 * @returns {string}
 */
function repositoryName(root, reported) {
  return path
    .relative(root, path.resolve(root, reported))
    .split(path.sep)
    .join("/");
}

/**
 * The tracked files of the checkout, as repository-relative names, or undefined when Git cannot list them. A listing that
 * fails must not read as an empty tree, where every group is empty and every check passes.
 * @param {string} root
 * @returns {string[] | undefined}
 */
function trackedFiles(root) {
  const listing = captureSync("git", ["ls-files", "-z"], { cwd: root });
  if (listing.status !== 0) {
    return;
  }
  return listing.stdout.split("\0").filter((name) => name !== "");
}

/**
 * The arguments of one Node test run with coverage for the group. Each production file is an include, so a file no
 * test loads is still listed as a file the run measured.
 * @param {{ tests: string[], production: string[], lcov: string, concurrency?: number }} plan
 * @returns {string[]}
 */
function nodeArguments({ tests, production, lcov, concurrency }) {
  return [
    "--test",
    "--experimental-test-coverage",
    `--test-coverage-lines=${FLOOR}`,
    `--test-coverage-branches=${FLOOR}`,
    `--test-coverage-functions=${FLOOR}`,
    ...production.map((name) => `--test-coverage-include=${name}`),
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=lcov",
    `--test-reporter-destination=${lcov}`,
    ...(concurrency === undefined ? [] : [`--test-concurrency=${concurrency}`]),
    ...tests,
  ];
}

/**
 * Writes each finding and the group's pass line, and returns the status: a failed test run keeps its own status.
 * @param {{ findings: string[], group: { production: string[] }, io: Io, name: string, status: number }} outcome
 * @returns {number}
 */
function reportOutcome({ findings, group, io, name, status }) {
  for (const finding of findings) {
    io.err(`script-coverage: ${finding}\n`);
  }
  if (status !== 0) {
    return status;
  }
  if (findings.length > 0) {
    return 1;
  }
  io.out(
    `script-coverage: group ${name}: ${group.production.length} production files at or above ${FLOOR}% lines and branches\n`,
  );
  return 0;
}

/**
 * Runs one group's Python tests under coverage.py with branch measurement, then judges its JSON report.
 * @param {{ group: { tests: string[], production: string[] }, root: string, scratch: string, run: Runner, io: Io, env: NodeJS.ProcessEnv }} plan
 * @returns {number}
 */
function runPython({ group, root, scratch, run, io, env }) {
  const data = path.join(scratch, "coverage.data");
  const json = path.join(scratch, "coverage.json");
  const scoped = { ...env, COVERAGE_FILE: data };
  const status = run(
    "uv",
    [
      "run",
      "--locked",
      "coverage",
      "run",
      "--branch",
      "--source=scripts",
      "--omit=*/test-*.py",
      "-m",
      "pytest",
      ...group.tests,
    ],
    { cwd: root, env: scoped },
  );
  if (status !== 0) {
    return status;
  }
  const written = run(
    "uv",
    [
      "run",
      "--locked",
      "coverage",
      "json",
      `--fail-under=${FLOOR}`,
      "-o",
      json,
    ],
    { cwd: root, env: scoped },
  );
  if (written !== 0) {
    return written;
  }
  const findings = judgePythonReport(
    group.production,
    readFileSync(json, "utf8"),
  );
  return reportOutcome({ findings, group, io, name: "python", status: 0 });
}

/**
 * Runs one group's tests with coverage, then judges its report.
 * @param {{ name: string, group: { tests: string[], production: string[] }, root: string, scratch: string, run: Runner, io: Io }} plan
 * @returns {number}
 */
function runGroup({ name, group, root, scratch, run, io }) {
  // A run started inside another test run inherits its child markers, which silence the reports, so they are removed.
  const env = envWithout(process.env, NESTED_RUN_VARIABLES);
  if (name === "python") {
    return runPython({ env, group, io, root, run, scratch });
  }
  const lcov = path.join(scratch, "lcov.info");
  const concurrency = name === "public-safety" ? 1 : undefined;
  const status = run(
    process.execPath,
    nodeArguments({
      concurrency,
      lcov,
      production: group.production,
      tests: group.tests,
    }),
    { cwd: root, env },
  );
  const findings = existsSync(lcov)
    ? evaluateCoverage(
        group.production,
        new Map(
          [...parseLcov(readFileSync(lcov, "utf8"))].map(
            ([reported, record]) => [repositoryName(root, reported), record],
          ),
        ),
      )
    : ["no coverage report was written"];
  return reportOutcome({ findings, group, io, name, status });
}

/**
 * Runs one coverage group, named by --group, over the checkout.
 * @param {{ argv: readonly string[], root: string, io?: Io, run?: Runner }} options
 * @returns {number}
 */
export function runScriptCoverage({
  argv,
  root,
  io = stdio,
  run = inheritSync,
}) {
  const flag = argv.indexOf("--group");
  const requested = flag === -1 ? undefined : argv[flag + 1];
  if (requested === undefined) {
    io.err("check-script-coverage: --group names the group to run\n");
    return EXIT_USAGE;
  }
  const tracked = trackedFiles(root);
  if (tracked === undefined) {
    io.err("check-script-coverage: cannot list the tracked files\n");
    return EXIT_FAILED;
  }
  const groups = groupsOf(tracked);
  /**
   * @param {string} name
   * @returns {name is keyof typeof groups}
   */
  const isGroup = (name) => Object.hasOwn(groups, name);
  if (!isGroup(requested)) {
    io.err(
      `check-script-coverage: unknown group ${requested}; the groups are ${GROUP_NAMES.join(", ")}\n`,
    );
    return EXIT_USAGE;
  }
  const group = groups[requested];
  // A group with no test or no production file would pass on nothing, so it is refused before any test runs.
  if (group.tests.length === 0 || group.production.length === 0) {
    io.err(
      `check-script-coverage: group ${requested} needs at least one test file and one production file\n`,
    );
    return EXIT_FAILED;
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), "script-coverage."));
  try {
    return runGroup({
      group,
      io,
      name: requested,
      root,
      run,
      scratch,
    });
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}

/**
 * @typedef {{ err: (text: string) => void, out: (text: string) => void }} Io
 */
/**
 * @typedef {(command: string, args: readonly string[], options: { cwd: string, env: NodeJS.ProcessEnv }) => number} Runner
 */

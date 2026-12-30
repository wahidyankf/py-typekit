// Compares the pull-request registry with the explicit RHINO selections in hosted workflow steps.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";

const WORKFLOW = ".github/workflows/pr-quality-gate.yml";
const FIELDS_PER_ENTRY = 2;
const LISTING_PATTERN = /^\[gate\] pull-request: (?<entries>.+)$/mu;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {Record<string, unknown>} owner
 * @returns {boolean}
 */
function failureIsBlocking(owner) {
  const setting = owner["continue-on-error"];
  return setting === undefined || setting === false;
}

/**
 * @param {Record<string, unknown>} job
 * @param {Record<string, unknown>} step
 * @returns {boolean}
 */
function hasSupportedExecution(job, step) {
  const { env } = step;
  return (
    job.if === "github.event_name == 'pull_request'" &&
    job.defaults === undefined &&
    failureIsBlocking(job) &&
    step.if === undefined &&
    step.shell === undefined &&
    step["working-directory"] === undefined &&
    failureIsBlocking(step) &&
    isRecord(env) &&
    env.BASE_SHA === `\${{ github.event.pull_request.base.sha }}` &&
    env.HEAD_SHA === `\${{ github.event.pull_request.head.sha }}`
  );
}

/**
 * The supported run block is a single failure-propagating command after set -eu.
 * @param {string} run
 * @returns {string | undefined}
 */
function selectionArguments(run) {
  const command = run.replaceAll("\\\n", "");
  const match =
    /^set -eu\n\.\/rhino gate run --surface pull-request(?<entries>(?:[ \t]+--entry[ \t]+[\w-]+)+)[ \t]+--base[ \t]+"\$\{BASE_SHA\}"[ \t]+--head[ \t]+"\$\{HEAD_SHA\}"\n?$/u.exec(
      command,
    );
  return match?.groups?.entries;
}

/**
 * @param {readonly string[]} expected
 * @param {string} workflow
 * @returns {string[]}
 */
export function checkParity(expected, workflow) {
  /** @type {unknown} */
  const parsed = load(workflow);
  if (!isRecord(parsed) || !isRecord(parsed.jobs)) {
    return ["workflow jobs are missing"];
  }
  /** @type {string[]} */
  const selected = [];
  const errors = [];
  for (const [jobId, job] of Object.entries(parsed.jobs)) {
    if (!isRecord(job) || !Array.isArray(job.steps)) {
      continue;
    }
    const { steps } = job;
    for (const step of steps) {
      if (
        !isRecord(step) ||
        typeof step.run !== "string" ||
        !step.run.includes("./rhino gate run --surface pull-request")
      ) {
        continue;
      }
      const args = selectionArguments(step.run);
      if (
        args === undefined ||
        parsed.defaults !== undefined ||
        !hasSupportedExecution(job, step)
      ) {
        errors.push(`${jobId}: unsupported pull-request gate step`);
        continue;
      }
      // The entries alternate a flag and its name, so each name is an odd token of the trimmed list.
      const tokens = args.trim().split(/[ \t]+/u);
      selected.push(
        ...tokens.filter((token, index) => index % FIELDS_PER_ENTRY === 1),
      );
    }
  }
  for (const id of new Set([...expected, ...selected])) {
    const count = selected.filter((candidate) => candidate === id).length;
    if (!expected.includes(id) || count !== 1) {
      errors.push(`${id}: selected ${count} times`);
    }
  }
  return errors;
}

/**
 * The pull-request gate ids that RHINO lists, in its order.
 * @param {string} listing
 * @returns {string[] | undefined} undefined when the listing names no pull-request gates
 */
export function entriesFromListing(listing) {
  const match = LISTING_PATTERN.exec(listing);
  return match?.groups?.entries ? match.groups.entries.split(", ") : undefined;
}

/**
 * Runs the parity check over one checkout: the hosted workflow against the registry that RHINO lists.
 * @param {{ root: string, io?: { err: (text: string) => void, out: (text: string) => void } }} options
 * @returns {number}
 */
export function runParityCheck({
  root,
  io = {
    err: (text) => process.stderr.write(text),
    out: (text) => process.stdout.write(text),
  },
}) {
  const listing = execFileSync("./rhino", ["gate", "list"], {
    cwd: root,
    encoding: "utf8",
  });
  const entries = entriesFromListing(listing);
  if (entries === undefined) {
    io.err("gate-parity: RHINO did not list pull-request gates\n");
    return 1;
  }
  const findings = checkParity(
    entries,
    readFileSync(path.join(root, WORKFLOW), "utf8"),
  );
  if (findings.length > 0) {
    for (const finding of findings) {
      io.err(`gate-parity: ${finding}\n`);
    }
    return 1;
  }
  io.out(
    "gate-parity: every pull-request gate runs exactly once in the hosted jobs\n",
  );
  return 0;
}

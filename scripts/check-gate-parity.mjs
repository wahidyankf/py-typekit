// Compares the pull-request registry with the explicit RHINO selections in hosted workflow steps.
import { load } from "js-yaml";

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
      for (const entry of args.matchAll(/--entry[ \t]+(?<id>[\w-]+)/gu)) {
        selected.push(entry.groups?.id ?? "");
      }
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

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
  for (const job of Object.values(parsed.jobs)) {
    if (!isRecord(job) || !Array.isArray(job.steps)) {
      continue;
    }
    const { steps } = job;
    for (const step of steps) {
      if (!isRecord(step) || typeof step.run !== "string") {
        continue;
      }
      const commands = step.run.matchAll(
        /^\s*\.\/rhino gate run --surface pull-request\s*\\\n(?<args>(?:[^\n]*\\\n)*[^\n]*)/gmu,
      );
      for (const command of commands) {
        if (
          job.if !== "github.event_name == 'pull_request'" ||
          step.if !== undefined
        ) {
          continue;
        }
        for (const entry of (command.groups?.args ?? "").matchAll(
          /--entry\s+(?<id>[\w-]+)/gu,
        )) {
          selected.push(entry.groups?.id ?? "");
        }
      }
    }
  }
  const errors = [];
  for (const id of new Set([...expected, ...selected])) {
    const count = selected.filter((candidate) => candidate === id).length;
    if (!expected.includes(id) || count !== 1) {
      errors.push(`${id}: selected ${count} times`);
    }
  }
  return errors;
}

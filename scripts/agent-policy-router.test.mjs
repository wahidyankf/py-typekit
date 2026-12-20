import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { repositoryRoot, route } from "./agent-policy-router.mjs";

for (const key of Object.keys(process.env)) {
  if (key.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, key);
  }
}

await test("a stale nested gitfile remains inside its enclosing checkout", async () => {
  const fixture = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "router-checkout-")),
  );
  const checkout = path.join(fixture, "checkout");
  const nested = path.join(checkout, "nested");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  Object.assign(env, {
    GIT_CEILING_DIRECTORIES: fixture,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_SYSTEM: os.devNull,
    GIT_DIR: path.join(checkout, ".git"),
  });
  try {
    execFileSync("git", ["init", "--quiet", "--template=", checkout], { env });
    const discovered = execFileSync(
      "git",
      ["-C", checkout, "rev-parse", "--show-toplevel"],
      {
        encoding: "utf8",
        env,
      },
    ).trim();
    assert.equal(realpathSync(discovered), checkout);
    const gitDir = execFileSync(
      "git",
      ["-C", checkout, "rev-parse", "--absolute-git-dir"],
      {
        encoding: "utf8",
        env,
      },
    ).trim();
    assert.equal(realpathSync(gitDir), path.join(checkout, ".git"));
    mkdirSync(nested);
    writeFileSync(
      path.join(nested, ".git"),
      "gitdir: /nonexistent/pruned-worktree\n",
    );
    mkdirSync(path.join(checkout, ".agents"));
    writeFileSync(path.join(checkout, ".agents", "agent-policy.json"), "{}\n");
    assert.equal(repositoryRoot(nested), checkout);
    const decision = await route(
      { tool_input: { command: "git status" }, tool_name: "Bash" },
      { startupCwd: nested },
    );
    assert.deepEqual(decision, {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason:
          "Destination policy endpoint is unavailable; tool refused.",
      },
    });
  } finally {
    rmSync(fixture, { force: true, recursive: true });
  }
});

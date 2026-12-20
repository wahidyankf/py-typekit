import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const ARCHIVE_BUFFER_BYTES = 134_217_728;
const root = path.resolve(import.meta.dirname, "..");

/** @param {string} fixture
 * @param {NodeJS.ProcessEnv} env
 */
function assertFixture(fixture, env) {
  assert.equal(env.GIT_WORK_TREE, undefined);
  const discoveryEnv = { ...env };
  delete discoveryEnv.GIT_DIR;
  const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: fixture,
    encoding: "utf8",
    env: discoveryEnv,
  }).trim();
  assert.equal(realpathSync(top), realpathSync(fixture));
  const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], {
    cwd: fixture,
    encoding: "utf8",
    env,
  }).trim();
  assert.equal(realpathSync(gitDir), realpathSync(path.join(fixture, ".git")));
}

await test("the toolchain checker accepts supported headings and rejects class f", () => {
  const owned = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "toolchain-test-")),
  );
  const fixture = path.join(owned, "fixture");
  const templates = path.join(owned, "empty-templates");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  Object.assign(env, {
    GIT_CEILING_DIRECTORIES: owned,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_SYSTEM: os.devNull,
    GIT_DIR: path.join(fixture, ".git"),
  });
  try {
    mkdirSync(templates);
    mkdirSync(fixture);
    const archiveEnv = { ...env };
    delete archiveEnv.GIT_DIR;
    delete archiveEnv.GIT_CEILING_DIRECTORIES;
    const archive = execFileSync("git", ["archive", "HEAD"], {
      cwd: root,
      env: archiveEnv,
      maxBuffer: ARCHIVE_BUFFER_BYTES,
    });
    execFileSync("tar", ["-xf", "-", "-C", fixture], { input: archive });
    copyFileSync(
      path.join(root, "scripts/check-js-toolchain.mjs"),
      path.join(fixture, "scripts/check-js-toolchain.mjs"),
    );
    execFileSync(
      "git",
      ["init", "--quiet", `--template=${templates}`, fixture],
      { env },
    );
    const other = path.join(owned, "other");
    try {
      const otherEnv = { ...env, GIT_DIR: path.join(other, ".git") };
      execFileSync(
        "git",
        ["init", "--quiet", `--template=${templates}`, other],
        { env: otherEnv },
      );
      assert.throws(() => assertFixture(fixture, otherEnv));
    } finally {
      rmSync(other, { force: true, recursive: true });
    }
    assertFixture(fixture, env);
    execFileSync("git", ["add", "-A"], { cwd: fixture, env });
    const config = path.join(fixture, ".oxlintrc.json");
    const original = readFileSync(config, "utf8");
    for (const [letter, expected] of [
      ["a", 0],
      ["b", 0],
      ["c", 0],
      ["d", 0],
      ["e", 0],
      ["f", 1],
    ]) {
      const rule = `// (${letter}) regression fixture\n    // A reason for the fixture rule.\n    "fixture-rule": "off",\n`;
      const configWithRule =
        letter === "c"
          ? original.replace(
              '  "overrides": [',
              `  "overrides": [\n    {\n      "files": ["scripts/**"],\n      "rules": {\n    ${rule}      }\n    },`,
            )
          : original.replace('  "rules": {', `  "rules": {\n    ${rule}`);
      assert.notEqual(configWithRule, original);
      writeFileSync(config, configWithRule);
      const run = spawnSync(
        process.execPath,
        ["scripts/check-js-toolchain.mjs"],
        {
          cwd: fixture,
          encoding: "utf8",
          env,
        },
      );
      assert.equal(run.status, expected, run.stderr);
      if (letter === "f") {
        assert.match(run.stderr, /heading that is not one of the classes/u);
      }
    }
    writeFileSync(
      config,
      original.replace(
        '"rules": {',
        '"rules": {\n    // (c) scoped platform rule\n    // This rule requires a scoped override.\n    "fixture-rule": "off",',
      ),
    );
    const unscoped = spawnSync(
      process.execPath,
      ["scripts/check-js-toolchain.mjs"],
      {
        cwd: fixture,
        encoding: "utf8",
        env,
      },
    );
    assert.equal(unscoped.status, 1, unscoped.stderr);
    assert.match(
      unscoped.stderr,
      /class \(c\) rule outside a scoped override/u,
    );
    writeFileSync(
      config,
      `{
      "categories": {"correctness":"error","suspicious":"error","pedantic":"error","perf":"error","style":"error","restriction":"error","nursery":"error"},
      "overrides": [{"files": ["scripts/**"], "rules": {}}],
      "rules": {
        // (c) platform-specific rule
        // This rule needs a scoped override.
        "fixture-rule": "off"
      }
    }`,
    );
    const afterOverride = spawnSync(
      process.execPath,
      ["scripts/check-js-toolchain.mjs"],
      { cwd: fixture, encoding: "utf8", env },
    );
    assert.equal(afterOverride.status, 1, afterOverride.stderr);
    assert.match(
      afterOverride.stderr,
      /class \(c\) rule outside a scoped override/u,
    );
    writeFileSync(
      config,
      `{
      "categories": {"correctness":"error","suspicious":"error","pedantic":"error","perf":"error","style":"error","restriction":"error","nursery":"error"},
      "overrides": [{
        "files": [],
        "rules": {
          // (c) platform-specific rule
          // This rule needs a nonempty file scope.
          "fixture-rule": "off"
        }
      }]
    }`,
    );
    const emptyScope = spawnSync(
      process.execPath,
      ["scripts/check-js-toolchain.mjs"],
      { cwd: fixture, encoding: "utf8", env },
    );
    assert.equal(emptyScope.status, 1, emptyScope.stderr);
    assert.match(
      emptyScope.stderr,
      /class \(c\) rule outside a scoped override/u,
    );
  } finally {
    rmSync(owned, { force: true, recursive: true });
  }
});

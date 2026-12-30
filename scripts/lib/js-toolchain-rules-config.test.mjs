import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { checkWith, root } from "./js-toolchain-fixtures.mjs";

const EXPECTED_CLEAN = null;
const CLEAN = EXPECTED_CLEAN;

/**
 * Reads a tracked file of this checkout, for a case that edits it.
 * @param {string} name
 * @returns {string}
 */
function baseline(name) {
  return readFileSync(path.join(root, name), "utf8");
}

/**
 * Runs the checker over each case, reporting every mismatch together.
 * @param {Array<[string, Record<string, string | null>, string | null]>} cases
 */
function assertCases(cases) {
  const problems = [];
  for (const [label, changes, expected] of cases) {
    const run = checkWith(changes);
    const ok =
      expected === EXPECTED_CLEAN
        ? run.status === 0
        : run.status === 1 && run.stderr.includes(expected);
    if (!ok) {
      problems.push(
        `${label}: expected ${String(expected)}, got ${JSON.stringify(run.status === 0 ? null : run.stderr)}`,
      );
    }
  }
  assert.deepEqual(problems, []);
}

const PNPM = "pnpm@12.29.0";

const JSON_INDENT = 2;
// The prefixes are joined at run time, so this file holds no live suppression directive.
const OXLINT_PREFIX = "oxlint-";
const ESLINT_PREFIX = "eslint-";
const SHA256_HEX_DIGITS = 64;
const LONG_LINE_LENGTH = 130;

/**
 * Tells a parsed JSON object from the other JSON values.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecordValue(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses the JSON object of a tracked file, which a case then edits.
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
function parseRecord(text) {
  /** @type {unknown} */
  const value = JSON.parse(text);
  assert.ok(isRecordValue(value));
  return value;
}

/**
 * The object under one key of a parsed JSON object, which a case edits in place.
 * @param {Record<string, unknown>} value
 * @param {string} key
 * @returns {Record<string, unknown>}
 */
function objectAt(value, key) {
  const found = value[key];
  assert.ok(isRecordValue(found));
  return found;
}

/**
 * Edits the parsed JSON of a tracked file, and returns its text.
 * @param {string} name
 * @param {(value: Record<string, unknown>) => void} edit
 * @returns {string}
 */
function editedJson(name, edit) {
  const value = parseRecord(baseline(name));
  edit(value);
  return `${JSON.stringify(value, null, JSON_INDENT)}\n`;
}

/**
 * Edits the package manifest of a case.
 * @param {(value: Record<string, unknown>) => void} edit
 * @returns {Record<string, string | null>}
 */
function withPackage(edit) {
  return { "package.json": editedJson("package.json", edit) };
}

/**
 * Edits the TypeScript configuration of a case.
 * @param {(value: Record<string, unknown>) => void} edit
 * @returns {Record<string, string | null>}
 */
function tsconfig(edit) {
  return { "tsconfig.json": editedJson("tsconfig.json", edit) };
}

await test("the package manifest pins one pnpm, one lockfile, and one release age, and keeps its lint and type gates", () => {
  assertCases([
    [
      "a range for packageManager",
      withPackage((value) => {
        value.packageManager = "pnpm@^12";
      }),
      "packageManager must name one exact pnpm version",
    ],
    [
      "another manager",
      withPackage((value) => {
        value.packageManager = "npm@10.0.0";
      }),
      "packageManager must name one exact pnpm version",
    ],
    [
      "no lockfile",
      { "pnpm-lock.yaml": null },
      "pnpm-lock.yaml is not tracked",
    ],
    [
      "an npm lockfile",
      { "package-lock.json": "{}\n" },
      "package-lock.json is tracked",
    ],
    ["a yarn lockfile", { "yarn.lock": "" }, "yarn.lock is tracked"],
    [
      "a shrinkwrap",
      { "npm-shrinkwrap.json": "{}\n" },
      "npm-shrinkwrap.json is tracked",
    ],
    [
      "no workspace file",
      { "pnpm-workspace.yaml": null },
      "pnpm-workspace.yaml must set minimumReleaseAge to 10080",
    ],
    [
      "a short release age",
      { "pnpm-workspace.yaml": "minimumReleaseAge: 60\n" },
      "minimumReleaseAge to 10080",
    ],
    [
      "a volta field",
      withPackage((value) => {
        value.volta = { node: "24.24.0" };
      }),
      "package.json has a volta field",
    ],
    ["a nvmrc", { ".nvmrc": "24\n" }, ".nvmrc is tracked"],
    [
      "a node-version file",
      { ".node-version": "24\n" },
      ".node-version is tracked",
    ],
    [
      "a lint script without type-aware",
      withPackage((value) => {
        objectAt(value, "scripts").lint = "oxlint --deny-warnings .";
      }),
      "the lint script must pass --type-aware",
    ],
    [
      "no lint script",
      withPackage((value) => {
        delete objectAt(value, "scripts").lint;
      }),
      "the lint script must pass --type-aware",
    ],
    [
      "no scripts at all",
      withPackage((value) => {
        delete value.scripts;
      }),
      "the lint script must pass",
    ],
    [
      "a formatter dependency",
      withPackage((value) => {
        objectAt(value, "devDependencies").prettier = "3.0.0";
      }),
      "devDependencies names prettier",
    ],
    [
      "a biome dependency",
      withPackage((value) => {
        objectAt(value, "devDependencies")["@biomejs/biome"] = "2.0.0";
      }),
      "devDependencies names @biomejs/biome",
    ],
    [
      "a range for typescript",
      withPackage((value) => {
        objectAt(value, "devDependencies").typescript = "^7.0.0";
      }),
      "devDependencies must pin typescript",
    ],
    [
      "no devDependencies",
      withPackage((value) => {
        delete value.devDependencies;
      }),
      "devDependencies must pin typescript",
    ],
    [
      "the pinned manager",
      withPackage((value) => {
        value.packageManager = PNPM;
      }),
      null,
    ],
  ]);
});

await test("the mise file pins one node and the same pnpm as the manifest, within the column limit", () => {
  const mise = baseline(".mise.toml");
  assertCases([
    ["no mise file", { ".mise.toml": null }, ".mise.toml is not tracked"],
    [
      "no node pin",
      { ".mise.toml": mise.replace(/node = "[^"]*"/u, 'node = "24"') },
      ".mise.toml must pin node to one exact version",
    ],
    [
      "a pnpm pin that differs",
      { ".mise.toml": mise.replace(/pnpm = "[^"]*"/u, 'pnpm = "12.0.0"') },
      "pins pnpm to a version other than packageManager",
    ],
    [
      "no pnpm pin",
      { ".mise.toml": mise.replace(/pnpm = "[^"]*"\n?/u, "") },
      "pins pnpm to a version other than packageManager",
    ],
    [
      "a long line",
      { ".mise.toml": `${mise}# ${"x".repeat(LONG_LINE_LENGTH)}\n` },
      ".mise.toml:",
    ],
  ]);
});

await test("the typescript gate is configured in tsconfig and in the repository registry", () => {
  assertCases([
    ["no tsconfig", { "tsconfig.json": null }, "tsconfig.json is not tracked"],
    [
      "strict off",
      tsconfig((value) => {
        objectAt(value, "compilerOptions").strict = false;
      }),
      "tsconfig.json must set compilerOptions.strict to true",
    ],
    [
      "checkJs off",
      tsconfig((value) => {
        objectAt(value, "compilerOptions").checkJs = false;
      }),
      "compilerOptions.checkJs to true",
    ],
    [
      "allowJs off",
      tsconfig((value) => {
        objectAt(value, "compilerOptions").allowJs = false;
      }),
      "compilerOptions.allowJs to true",
    ],
    [
      "indexed access unchecked",
      tsconfig((value) => {
        objectAt(value, "compilerOptions").noUncheckedIndexedAccess = false;
      }),
      "compilerOptions.noUncheckedIndexedAccess to true",
    ],
    [
      "no compiler options",
      tsconfig((value) => {
        delete value.compilerOptions;
      }),
      "compilerOptions.strict to true",
    ],
    [
      "no registry entry",
      {
        "repo-config.yml": baseline("repo-config.yml").replace(
          "id: js-typecheck",
          "id: js-check",
        ),
      },
      "repo-config.yml has no js-typecheck gate entry",
    ],
  ]);
});

await test("the oxlint configuration keeps every category at error, and every disabled rule under a reasoned class heading", () => {
  const config = baseline(".oxlintrc.json");
  /**
   * @param {string} line
   * @returns {string}
   */
  const insertAfterRules = (line) =>
    config.replace('  "rules": {\n', `  "rules": {\n${line}\n`);
  assertCases([
    [
      "no oxlint config",
      { ".oxlintrc.json": null },
      ".oxlintrc.json is not tracked",
    ],
    [
      "a category below error",
      {
        ".oxlintrc.json": config.replace(
          '"pedantic": "error"',
          '"pedantic": "warn"',
        ),
      },
      "the oxlint category pedantic is not error",
    ],
    [
      "no categories",
      {
        ".oxlintrc.json": config.replace(
          /"categories": \{[^}]*\}/u,
          '"categories": {}',
        ),
      },
      "the oxlint category correctness is not error",
    ],
    [
      "an unlabelled heading",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (z) not a class heading\n    "foo/bar": "error",',
        ),
      },
      "opens a heading that is not one of the classes",
    ],
    [
      "a disabled rule with no heading",
      { ".oxlintrc.json": insertAfterRules('    "foo/bar": "off",') },
      "turns a rule off with no class heading above it",
    ],
    [
      "a heading with no reason",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (a) a heading with no reason below it\n    "foo/bar": "off",',
        ),
      },
      "has no one-line reason directly above it",
    ],
    [
      "a reason that runs two lines",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (a) a class heading\n    // a reason that\n    // runs two lines\n    "foo/bar": "off",',
        ),
      },
      "has a reason that runs past one line",
    ],
    [
      "a class (c) rule outside an override",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (c) a class heading\n    // a class c reason\n    "foo/bar": "off",',
        ),
      },
      "is a class (c) rule outside a scoped override",
    ],
    [
      "a reasoned class (a) rule",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (a) a class heading\n    // a reason in one line\n    "foo/bar": "off",',
        ),
      },
      null,
    ],
    [
      "an off rule given as zero",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (a) a class heading\n    // a reason in one line\n    "foo/bar": 0,',
        ),
      },
      null,
    ],
    [
      "an off rule given as an array",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // (a) a class heading\n    // a reason in one line\n    "foo/bar": ["off", {}],',
        ),
      },
      null,
    ],
    [
      "an option object with no reason",
      {
        ".oxlintrc.json": insertAfterRules(
          '    "foo/bar": ["error", { "x": 1 }],',
        ),
      },
      "has no one-line reason directly above it",
    ],
    [
      "an option object with a reason",
      {
        ".oxlintrc.json": insertAfterRules(
          '    // A reason for the option.\n    "foo/bar": ["error", { "x": 1 }],',
        ),
      },
      null,
    ],
    [
      "a block comment and trailing commas",
      {
        ".oxlintrc.json": config
          .replace('  "rules": {\n', '  /* block */\n  "rules": {\n')
          .replace('"nursery": "error"\n', '"nursery": "error",\n'),
      },
      null,
    ],
  ]);
});

await test("a scoped class (c) rule is accepted under an override with a file pattern, and not under an empty one", () => {
  const categories =
    '"categories": { "correctness": "error", "suspicious": "error", "pedantic": "error", "perf": "error", "style": "error", "restriction": "error", "nursery": "error" }';
  /**
   * @param {string} files
   * @returns {string}
   */
  const config = (files) =>
    `{\n  ${categories},\n  "rules": {},\n  "overrides": [\n    {\n      "files": ${files},\n      "rules": {\n        // (c) a class heading\n        // a scoped reason\n        "foo/bar": "off"\n      }\n    }\n  ]\n}\n`;
  assertCases([
    [
      "a class (c) rule in a scoped override",
      { ".oxlintrc.json": config('["**/*.ts"]') },
      CLEAN,
    ],
    [
      "a class (c) rule under an empty file list",
      { ".oxlintrc.json": config("[]") },
      "is a class (c) rule outside a scoped override",
    ],
    [
      "a class (c) rule under a blank pattern",
      { ".oxlintrc.json": config('[" "]') },
      "is a class (c) rule outside a scoped override",
    ],
  ]);
});

await test("a bulk suppression file and an unreasoned directive in a source file are findings", () => {
  assertCases([
    [
      "a suppression file",
      { "oxlint-suppressions.json": "{}\n" },
      "is a bulk suppression or baseline file",
    ],
    [
      "a baseline file",
      { "eslint.baseline.json": "{}\n" },
      "is a bulk suppression or baseline file",
    ],
    [
      "a directive with no reason",
      {
        "scripts/tool.mjs": `// ${OXLINT_PREFIX}disable-next-line no-console\nconsole.log(1);\n`,
      },
      "is a disable directive without one rule and a reason",
    ],
    [
      "a directive with a reason",
      {
        "scripts/tool.mjs":
          "// " +
          "oxlint-" +
          "disable-next-line no-console -- logs the run\nconsole.log(1);\n",
      },
      null,
    ],
    [
      "a directive in a typed file",
      {
        "scripts/tool.ts": `/* ${ESLINT_PREFIX}disable */\nexport const x = 1;\n`,
      },
      "is a disable directive without one rule and a reason",
    ],
    [
      "a directive in a file that is not source",
      { "notes.txt": `${OXLINT_PREFIX}disable-next-line\n` },
      null,
    ],
  ]);
});

await test("the formatter and linter packages the convention retires are findings when tracked", () => {
  assertCases([
    [
      "a prettier config",
      { ".prettierrc": "{}\n" },
      "configures a formatter or linter the convention retires",
    ],
    [
      "an eslint config",
      { "eslint.config.mjs": "export default [];\n" },
      "configures a formatter or linter the convention retires",
    ],
    [
      "a biome config",
      { "biome.json": "{}\n" },
      "configures a formatter or linter the convention retires",
    ],
  ]);
});

await test("a Dockerfile that names a Node image must name the pinned version, a valid digest, and no apt or curl install", () => {
  /** @type {Array<[string, Record<string, string | null>, string | null]>} */
  const cases = [
    [
      "the pinned official image",
      { Dockerfile: "FROM node:24.24.0-alpine\n" },
      null,
    ],
    [
      "an image of another version",
      { Dockerfile: "FROM node:24.23.0\n" },
      "names node:24.23.0, not the .mise.toml node version",
    ],
    [
      "a floating tag",
      { Dockerfile: "FROM node:latest\n" },
      "not the .mise.toml node version",
    ],
    [
      "a valid digest",
      {
        Dockerfile: `FROM node:24.24.0@sha256:${"a".repeat(SHA256_HEX_DIGITS)}\n`,
      },
      null,
    ],
    [
      "a malformed digest",
      { Dockerfile: "FROM node:24.24.0@sha256:xyz\n" },
      "has an invalid Node image SHA-256 digest",
    ],
    [
      "a digest with a suffix",
      {
        Dockerfile: `FROM node:24.24.0@sha256:${"a".repeat(SHA256_HEX_DIGITS)}@extra\n`,
      },
      "has an invalid Node image SHA-256 digest",
    ],
    [
      "an explicit registry",
      { Dockerfile: "FROM docker.io/library/node:24.24.0-slim\n" },
      null,
    ],
    [
      "an explicit registry port",
      { Dockerfile: "FROM registry-1.docker.io:443/node:24.23.0\n" },
      "not the .mise.toml node version",
    ],
    [
      "a platform flag and a stage",
      {
        Dockerfile:
          "FROM --platform=linux/amd64 node:24.24.0 AS build\nFROM build\n",
      },
      null,
    ],
    ["another base image", { Dockerfile: "FROM ubuntu:24.04\n" }, null],
    [
      "an apt install of nodejs",
      { Dockerfile: "FROM ubuntu:24.04\nRUN apt-get install -y nodejs\n" },
      "installs Node.js through apt",
    ],
    [
      "an apt install of nodejs with a continuation",
      {
        Dockerfile:
          "FROM ubuntu:24.04\nRUN apt-get update \\\n  && apt install -y nodejs=1\n",
      },
      "installs Node.js through apt",
    ],
    [
      "a curl of a Node archive",
      {
        Dockerfile:
          "FROM ubuntu:24.04\nRUN curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz\n",
      },
      "installs Node.js outside the official image",
    ],
    [
      "a mise install of node",
      { Dockerfile: "FROM ubuntu:24.04\nRUN mise install node@24\n" },
      "installs Node.js outside the official image",
    ],
    [
      "an nvm install",
      { Dockerfile: "FROM ubuntu:24.04\nRUN nvm install 24\n" },
      "installs Node.js outside the official image",
    ],
    [
      "a run with an unreadable command",
      { Dockerfile: 'FROM ubuntu:24.04\nRUN echo "unterminated\n' },
      null,
    ],
  ];
  assertCases(cases);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkWith,
  workflowRunning,
  WORKFLOW,
} from "./js-toolchain-fixtures.mjs";

const CLEAN = null;
const UNFROZEN = "installs without --frozen-lockfile";
const UNREADABLE = "cannot read";

/**
 * Runs each case, reporting every mismatch together.
 * @param {Array<[string, string | null]>} cases
 */
function assertAll(cases) {
  const problems = [];
  for (const [command, expected] of cases) {
    const run = checkWith({ [WORKFLOW]: workflowRunning(command) });
    const ok =
      expected === CLEAN
        ? run.status === 0
        : run.status === 1 && run.stderr.includes(expected);
    if (!ok) {
      problems.push(
        `${JSON.stringify(command)} expected ${String(expected)}, got ${JSON.stringify(run.status === 0 ? null : run.stderr)}`,
      );
    }
  }
  assert.deepEqual(problems, []);
}

const READABLE = [
  "echo `a\\`b`",
  `echo \${a\${b}}`,
  String.raw`echo $'a\'b'`,
  "echo $VAR_1 $_ $@ $* $# $$ $! $- $0 $1",
  "echo $",
  "echo $%",
  "cat <<'EOF'\n$(pnpm install)\nEOF",
  "cat <<EOF\n\\$(pnpm install)\nEOF",
  "cat <<-'EOF'\nhi\nEOF",
  "cat <<EOF | tee x\nhi\nEOF\n",
  "echo a\n\necho b",
  "pnpm install --frozen-lockfile\n",
  "echo a\\\nb",
  "echo \\",
  "echo a\\",
  String.raw`echo "a\\b"`,
  "echo a&b",
  "echo a |& cat",
  "echo a>b",
  "echo a>>b",
  "echo a&>b",
  "echo a<b",
  "echo 2>&1",
  "echo a>&b",
  "echo a;;b",
  "echo a ( b )",
  "echo )",
  "case x in a) echo;; esac",
  "if [ -f x ]; then echo y; fi",
  "while true; do echo; done",
  "x=1 && y=2",
  "echo $(( $(echo 1) + 2 ))",
  "echo $(( 'a' ))",
  'echo $(( "x" ))',
  "echo $((1 ? 2 : 3))",
  "echo $((a[1]))",
  "echo $((1 << 2))",
  "echo $((((1))))",
  `echo \${a:-b}c`,
  String.raw`echo a\ b`,
  "echo 'a'\"b\"c",
  'echo "$"',
  'echo "a$"',
  'echo ""',
  "echo a#b#c",
  "echo #",
  "echo a\n#x\necho b",
  "pnpm install --frozen-lockfile \\\n  --silent",
  `echo \${a:-"b c"}`,
  `echo "\${a:-"x"}"`,
  "echo $(echo $(echo $(echo x)))",
];
const UNREADABLE_COMMANDS = [
  'echo $(echo "x)',
  `echo \${a\${b`,
  "echo $'abc",
  "cat <<EOF\n$(unterminated\nEOF",
  "echo $(( 1 # 2 ))",
  'echo "a"b"c',
];
const INSTALLS_IN_SUBSTITUTION = [
  "cat <<EOF\n$(pnpm install)\nEOF",
  "cat <<EOF\n`pnpm install`\nEOF",
];

await test("shell syntax that reads cleanly passes: quoting, expansions, redirections, heredocs, and arithmetic", () => {
  assertAll(READABLE.map((command) => [command, CLEAN]));
});

await test("shell syntax the checker cannot read fails closed", () => {
  assertAll(UNREADABLE_COMMANDS.map((command) => [command, UNREADABLE]));
});

await test("an install inside a substitution or an unquoted heredoc body is judged as an install", () => {
  assertAll(INSTALLS_IN_SUBSTITUTION.map((command) => [command, UNFROZEN]));
});

// The shellcheck gate: every tracked shell file passes the pinned ShellCheck. The logic lives in scripts/lib/shellcheck.mjs.
import fs from "node:fs";
import path from "node:path";
import { runShellcheck } from "./lib/shellcheck.mjs";

const root = fs.realpathSync(path.resolve(import.meta.dirname, ".."));
process.exitCode = runShellcheck({ env: process.env, root });

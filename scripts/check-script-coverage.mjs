// The script coverage gate: one coverage group of production scripts, named by --group. The logic lives in
// scripts/lib/script-coverage.mjs.
import fs from "node:fs";
import path from "node:path";
import { runScriptCoverage } from "./lib/script-coverage.mjs";

const FIRST_ARGUMENT = 2;
const root = fs.realpathSync(path.resolve(import.meta.dirname, ".."));
process.exitCode = runScriptCoverage({
  argv: process.argv.slice(FIRST_ARGUMENT),
  root,
});

// The pull-request parity check: every pull-request gate runs exactly once in the hosted jobs. The logic lives in
// scripts/lib/gate-parity.mjs.
import fs from "node:fs";
import path from "node:path";
import { runParityCheck } from "./lib/gate-parity.mjs";

const root = fs.realpathSync(path.resolve(import.meta.dirname, ".."));
process.exitCode = runParityCheck({ root });

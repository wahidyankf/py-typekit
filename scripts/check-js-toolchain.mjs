// The js-toolchain gate: the JavaScript toolchain rules over every tracked file. The logic lives in
// scripts/lib/js-toolchain.mjs.
import { runToolchainCheck } from "./lib/js-toolchain.mjs";

process.exitCode = runToolchainCheck();

import { execFileSync, execSync, spawn } from "node:child_process";

// ruleid: no-shell-child-process
export const first = (command) => execSync(command);

// ruleid: no-shell-child-process
export const second = (command) => spawn("git", [command], { shell: true });

// ok: no-shell-child-process
export const third = () => execFileSync("git", ["status"]);

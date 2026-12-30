import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { copyLibrary, withScratch } from "./entry-run.mjs";

await test("copyLibrary copies a library but leaves out every __pycache__ directory", () => {
  withScratch((scratch) => {
    const source = path.join(scratch, "lib");
    const copy = path.join(scratch, "copy", "lib");
    mkdirSync(path.join(source, "__pycache__"), { recursive: true });
    mkdirSync(path.join(source, "nested", "__pycache__"), { recursive: true });
    writeFileSync(
      path.join(source, "__pycache__", "wheel_check.cpython-314.pyc"),
      "bytecode\n",
    );
    writeFileSync(
      path.join(source, "nested", "__pycache__", "x.cpython-314.pyc"),
      "bytecode\n",
    );
    writeFileSync(path.join(source, "wheel_check.py"), "print('ok')\n");
    writeFileSync(path.join(source, "nested", "helper.mjs"), "export {};\n");
    copyLibrary(source, copy);
    assert.equal(existsSync(path.join(copy, "wheel_check.py")), true);
    assert.equal(existsSync(path.join(copy, "nested", "helper.mjs")), true);
    assert.equal(existsSync(path.join(copy, "__pycache__")), false);
    assert.equal(existsSync(path.join(copy, "nested", "__pycache__")), false);
  });
});

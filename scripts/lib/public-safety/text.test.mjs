import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addedLines,
  byteString,
  bytesOf,
  isCommitId,
  readVars,
  splitNul,
  stripNewlines,
  utf8ByteString,
} from "./text.mjs";

const SHORT_HEX_LENGTH = 7;
const LONG_HEX_LENGTH = 64;
const MAX_SHORT_LENGTH = SHORT_HEX_LENGTH - 1;
const FOUR_FIELDS = 4;
const THREE_FIELDS = 3;

await test("text helpers read bytes, NUL-delimited records, and trailing newlines exactly", () => {
  assert.equal(byteString(bytesOf("é")), "é");
  assert.equal(utf8ByteString("é"), byteString(Buffer.from("é", "utf8")));
  assert.deepEqual(splitNul("a\0b"), { records: ["a"], tail: "b" });
  assert.deepEqual(splitNul("a\0"), { records: ["a"], tail: "" });
  assert.equal(stripNewlines("text\n\n"), "text");
});

await test("readVars splits a line the way the shell's read builtin does with a tab separator", () => {
  assert.deepEqual(readVars("a\tb\tc", FOUR_FIELDS), ["a", "b", "c", ""]);
  assert.deepEqual(readVars("\ta\t\tb\tc\td\t", FOUR_FIELDS), [
    "a",
    "b",
    "c",
    "d",
  ]);
  assert.deepEqual(readVars("a", THREE_FIELDS), ["a", "", ""]);
});

await test("a commit ID is seven to sixty-four hexadecimal digits", () => {
  assert.equal(isCommitId("abcdef1"), true);
  assert.equal(isCommitId("a".repeat(MAX_SHORT_LENGTH)), false);
  assert.equal(isCommitId("a".repeat(LONG_HEX_LENGTH + 1)), false);
});

await test("addedLines places each added line at its line number, and reads a binary change as none", () => {
  assert.deepEqual(addedLines("@@ -0,0 +1,2 @@\n+one\n+two\n"), {
    binary: false,
    text: "one\ntwo\n",
  });
  assert.deepEqual(addedLines("@@ -1 +3 @@\n+three\n"), {
    binary: false,
    text: "\n\nthree\n",
  });
  assert.deepEqual(addedLines("Binary files a/x and b/x differ\n"), {
    binary: true,
    text: "",
  });
  assert.deepEqual(addedLines("@@ -1 +1 @@\n-removed\n"), {
    binary: false,
    text: "",
  });
});

await test("a diff hunk whose start line cannot be read refuses the scan rather than dropping its lines", () => {
  assert.throws(() => addedLines("@@ -0,0 +x @@\n+held text\n"), {
    name: "ScanError",
  });
});

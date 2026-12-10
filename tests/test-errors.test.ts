/**
 * Pins the contract between src-tauri/src/error.rs and the renderer.
 * Run: npx vitest run test-errors.test.ts
 */
import assert from "node:assert/strict";
import { describeError } from "../src/lib/errors";
import { test } from "vitest";

test("errors", async () => {
  // The exact shape AppError serialises to. See error.rs's serialisation test.
  const fromCommand = { kind: "git", message: "not a git repository" };
  assert.equal(describeError(fromCommand), "not a git repository", "the message is what the user reads");

  // Commands that have not been migrated still reject with a bare string.
  assert.equal(describeError("workspace no longer exists"), "workspace no longer exists");

  // Anything else that can reach a catch block.
  assert.equal(describeError(new Error("boom")), "boom");
  assert.equal(describeError(new TypeError("bad argument")), "bad argument");
  assert.equal(describeError(null), "null", "a thrown null must still render something");
  assert.equal(describeError(undefined), "undefined");
  assert.equal(describeError(42), "42");

  // An object that only looks like an AppError must not be trusted.
  assert.equal(describeError({ kind: "git" }), "[object Object]", "a kind without a message is not an AppError");
  assert.equal(describeError({ kind: "banana", message: "x" }), "[object Object]", "and fall through to String()");
});

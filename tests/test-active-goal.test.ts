import assert from "node:assert/strict";
import { goalToolKind } from "../src/lib/activeGoal";
import { test } from "vitest";

test("goal tool names are recognised through namespaces and casing", () => {
  assert.equal(goalToolKind("create_goal"), "create");
  assert.equal(goalToolKind("functions.update_goal"), "update");
  assert.equal(goalToolKind("mcp__codex__getGoal"), "get");
});

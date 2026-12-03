import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { test } from "vitest";
import { NavigationService } from "../src/kernel/services/navigationService";
import { normalizeLocalPath, sameLocalPath } from "../src/lib/pathIdentity";

test("navigation history and Windows path identity normalization", async () => {
  assert.equal(normalizeLocalPath(" C:\\Users\\Example\\session.jsonl "), "c:/users/example/session.jsonl");
  assert.equal(sameLocalPath("C:\\Users\\Example\\session.jsonl", "c:/users/example/session.jsonl"), true);
  assert.equal(sameLocalPath("C:\\one.jsonl", "C:\\two.jsonl"), false);

  const root = new Context();
  const fiber = await root.plugin(NavigationService, {
    onSwitchSession: () => undefined,
  });
  try {
    const nav = root.navigationService;

    const archivedFile = "C:\\Users\\Example\\archived.jsonl";
    const keptFile = "C:\\Users\\Example\\kept.jsonl";

    nav.navigate({ kind: "home", workspace: "C:\\Users\\Example" }, { syncStore: false });
    nav.navigate({ kind: "session", cwd: "C:\\Users\\Example", file: archivedFile }, { syncStore: false });

    // Navigating to the same session file with different Windows casing/separators is a no-op.
    nav.navigate(
      { kind: "session", cwd: "c:/different-spelling", file: "c:/users/example/ARCHIVED.jsonl" },
      { syncStore: false },
    );
    assert.deepEqual(nav.getSnapshot().activeRoute, {
      kind: "session",
      cwd: "C:\\Users\\Example",
      file: archivedFile,
    });

    nav.navigate({ kind: "session", cwd: "C:\\Users\\Example", file: keptFile }, { syncStore: false });
    nav.navigate({ kind: "hub", view: "plugins" }, { syncStore: false });

    // Archived sessions must be stripped from back/forward navigation regardless of casing/separators.
    nav.forgetSessions(["c:/users/example/ARCHIVED.jsonl"]);

    assert.equal(nav.goBack({ syncStore: false }), true);
    assert.deepEqual(nav.getSnapshot().activeRoute, {
      kind: "session",
      cwd: "C:\\Users\\Example",
      file: keptFile,
    });

    // Next goBack skips the forgotten archived session and lands on home.
    assert.equal(nav.goBack({ syncStore: false }), true);
    assert.deepEqual(nav.getSnapshot().activeRoute, {
      kind: "home",
      workspace: "C:\\Users\\Example",
    });
  } finally {
    await fiber.dispose();
  }
});

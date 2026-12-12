import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installPlugin, updateInstalledPlugin } from "../src/plugin-installer.ts";
import { readPluginsStore } from "../src/plugin-store.ts";
import { guardInstalledPlugin } from "../src/plugin-update-guard.ts";
import { tarCommand } from "../src/system-tar.ts";

describe("updates keep concurrent writes in the installed directory", () => {
  const id = "demo";
  let root: string;
  let source: string;
  let installed: string;
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { encoding: "utf8", windowsHide: true, stdio: "pipe" }).trim();
  const git = (cwd: string, ...args: string[]) => run("git", ["-C", cwd, ...args]);
  const writeSource = (version: string) => {
    writeFileSync(join(source, "package.json"), JSON.stringify({ name: id, version, main: "index.js" }));
    writeFileSync(join(source, "index.js"), "export function apply() {}");
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "qj-update-write-"));
    source = join(root, "source");
    installed = join(root, "plugins", id);
    mkdirSync(source);
    writeSource("1.0.0");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

  it("detects same-size edits to ignored files after the Git copy, even with the old timestamp", async () => {
    const commit = () => {
      git(source, "add", ".");
      git(source, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "update");
    };
    git(source, "init");
    writeFileSync(join(source, ".gitignore"), "drafts/\n");
    commit();
    await installPlugin(root, { channel: "git", spec: source });
    const head = git(installed, "rev-parse", "HEAD");
    const before = readPluginsStore(root);
    writeSource("2.0.0");
    commit();
    mkdirSync(join(installed, "drafts"));
    const file = join(installed, "drafts", "local.txt");
    const edit = (text: string) => {
      writeFileSync(file, text);
      utimesSync(file, 1700000000, 1700000000);
    };
    edit("old");
    const activate = vi.fn();
    // updateInstalledPlugin synchronously copies the checkout, then yields at the first git fetch.
    const pending = updateInstalledPlugin(root, id, undefined, activate);
    edit("new");
    await expect(pending).rejects.toThrow("原目录已变化");
    expect(activate).not.toHaveBeenCalled();
    expect(readPluginsStore(root)).toEqual(before);
    expect(git(installed, "rev-parse", "HEAD")).toBe(head);
    expect(readdirSync(join(root, "plugins"))).toEqual([id]);
    expect(readFileSync(file, "utf8")).toBe("new");
    expect((await updateInstalledPlugin(root, id)).manifest.version).toBe("2.0.0");
    expect(readFileSync(file, "utf8")).toBe("new");
  }, 30000);

  it("aborts a staged archive update when a file is added during extraction", async () => {
    const spec = join(root, "demo.tgz");
    const archive = () => run(tarCommand(), ["-czf", spec, "-C", source, "package.json", "index.js"]);
    archive();
    await installPlugin(root, { channel: "archive", spec });
    const before = readPluginsStore(root);
    writeSource("2.0.0");
    archive();
    const pending = updateInstalledPlugin(root, id);
    const added = join(installed, "untracked.txt");
    writeFileSync(added, "local");
    await expect(pending).rejects.toThrow("原目录已变化");
    expect(readPluginsStore(root)).toEqual(before);
    expect(readFileSync(added, "utf8")).toBe("local");
    expect(JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).version).toBe("1.0.0");
  });

  it("treats appearance and deletion as conflicting changes too", () => {
    const missing = guardInstalledPlugin(root, id);
    mkdirSync(installed, { recursive: true });
    expect(() => missing.check()).toThrow("原目录已变化");
    const present = guardInstalledPlugin(root, id);
    rmSync(installed, { recursive: true });
    expect(() => present.check()).toThrow("原目录已变化");
    expect(existsSync(installed)).toBe(false);
  });
});

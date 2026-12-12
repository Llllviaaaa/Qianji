import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { parse } from "yaml";
import { endpoint, prepareUpdater, releaseSummary } from "./updater-release.mjs";

const cli = fileURLToPath(new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url));
// The fixture uses its own unencrypted key even in a release engineer's shell.
delete process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
const version = "0.4.0";
const installerName = `Qianji_${version}_x64-setup.exe`;

function tauri(args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^TAURI_/.test(name)));
  const result = spawnSync(process.execPath, [cli, "signer", ...args], {
    env: { ...clean, ...env }, stdio: "ignore", windowsHide: true,
  });
  assert.equal(result.status, 0, `Tauri test signer ${args[0]} failed`);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "qianji-updater-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "temporary user");
  const bundle = join(root, "src-tauri/target/release/bundle/nsis");
  const configFile = join(root, "src-tauri/tauri.conf.json");
  const key = join(home, ".tauri", "qianji-updater.key");
  const installer = join(bundle, installerName);
  const latest = join(bundle, "latest.json");
  const sig = `${installer}.sig`;
  for (const path of [bundle, join(root, "docs"), join(home, ".tauri")]) mkdirSync(path, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(root, `docs/RELEASE_${version}.md`), "# 千机 0.4.0\r\n\r\n- 支持更新。\r\n\r\n## 维护者\r\n内部步骤");
  writeFileSync(installer, "synthetic NSIS bytes");
  tauri(["generate", "--ci", "--write-keys", key]);
  const pubkey = readFileSync(`${key}.pub`, "utf8").trim();
  const config = { version, productName: "Qianji", plugins: { updater: { endpoints: [endpoint], pubkey } } };
  writeFileSync(configFile, JSON.stringify(config));
  return { root, home, installer, key, latest, sig, configFile, config };
}

test("official signer produces an updater manifest for the exact NSIS package", async (t) => {
  const f = fixture(t);
  const result = await prepareUpdater("sign", f);
  const signature = readFileSync(f.sig, "utf8").trim();
  assert.deepEqual(result, JSON.parse(readFileSync(f.latest, "utf8")));
  assert.deepEqual(result.platforms, { "windows-x86_64": {
    url: "https://github.com/Llllviaaaa/Qianji/releases/download/v0.4.0/Qianji_0.4.0_x64-setup.exe",
    signature,
  } });
  assert.equal(result.version, version);
  assert.equal(result.notes, "- 支持更新。");
  assert.equal(new Date(result.pub_date).toISOString(), result.pub_date);
  const trusted = Buffer.from(signature, "base64").toString().split(/\r?\n/)[2];
  assert.match(trusted, /^trusted comment: timestamp:\d+\tfile:Qianji_0\.4\.0_x64-setup\.exe\tversion:0\.4\.0$/);
  rmSync(f.key);
  assert.deepEqual((await prepareUpdater("verify", f)).platforms, result.platforms);
  rmSync(f.latest);
  writeFileSync(f.installer, "substituted NSIS bytes");
  await assert.rejects(prepareUpdater("verify", f), /Installer signature verification failed/);
  assert.equal(existsSync(f.latest), false);
});

test("a different secret, wrong signed version and tampered comment fail closed", async (t) => {
  const f = fixture(t);
  const other = fixture(t);
  await assert.rejects(prepareUpdater("sign", { root: f.root, home: other.home }), /does not match/);
  assert.equal(existsSync(f.sig), false);
  assert.equal(existsSync(f.latest), false);
  tauri(["sign", "--app-version", "0.3.0", f.installer], { TAURI_SIGNING_PRIVATE_KEY_PATH: f.key });
  await assert.rejects(prepareUpdater("verify", f), /filename or version/);
  const forged = Buffer.from(readFileSync(f.sig, "utf8"), "base64").toString().replace("version:0.3.0", "version:0.4.0");
  writeFileSync(f.sig, Buffer.from(forged).toString("base64"));
  await assert.rejects(prepareUpdater("verify", f), /trusted comment signature/);
  assert.equal(existsSync(f.latest), false);
});

test("missing signature, inconsistent versions and an unexpected endpoint stop publication", async (t) => {
  const f = fixture(t);
  await assert.rejects(prepareUpdater("verify", f), /ENOENT/);
  writeFileSync(f.configFile, JSON.stringify({ ...f.config, version: "0.3.0" }));
  await assert.rejects(prepareUpdater("verify", f), /matching/);
  f.config.plugins.updater.endpoints = ["https://example.invalid/latest.json"];
  writeFileSync(f.configFile, JSON.stringify(f.config));
  await assert.rejects(prepareUpdater("verify", f), /endpoint/);
  assert.equal(existsSync(f.latest), false);
});

test("release summaries are short plain text", () => {
  assert.equal(releaseSummary("# 1.0\n## 更新\n- [说明](https://example.invalid)"), "- 说明");
  assert.equal(Array.from(releaseSummary("新".repeat(601))).length, 600);
  assert.throws(() => releaseSummary("# 1.0\n## 更新\n"), /summary/);
});

test("only a pushed version tag signs, verifies and publishes the updater attachments to a draft", () => {
  const source = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  const { jobs } = parse(source);
  const build = jobs.build;
  const draft = jobs["draft-release"];
  assert.equal(build.needs, "plan");
  assert.equal(build.if, "needs.plan.outputs.existing != 'true'");
  assert.match(jobs.plan.steps[0].run, /gh release list/);
  assert.match(jobs.plan.steps[0].run, /grep -Fxq/);
  const gate = "github.event_name == 'push' && github.ref_type == 'tag'";
  assert.equal(build.env.SIGN_UPDATER, "${{ " + gate + " }}");
  assert.equal(draft.if, gate);
  assert.equal(draft.needs, "build");
  const stages = build.steps;
  const sign = stages.findIndex((step) => step.run?.includes("createUpdaterArtifacts"));
  const verify = stages.findIndex((step) => step.run?.includes("updater-release.mjs verify"));
  const collect = stages.findIndex((step) => step.run?.includes("Copy-Item"));
  assert.ok(sign > 0 && sign < verify && verify < collect);
  assert.equal(stages[sign].if, "env.SIGN_UPDATER == 'true'");
  assert.equal(stages[verify].if, stages[sign].if);
  assert.equal(stages.filter((step) => step.env?.TAURI_SIGNING_PRIVATE_KEY).length, 1);
  assert.equal(stages[sign].env.TAURI_SIGNING_PRIVATE_KEY, "${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}");
  assert.match(stages[sign].run, /IsNullOrWhiteSpace/);
  assert.match(stages[sign].run, /"createUpdaterArtifacts":true/);
  assert.ok(stages.some((stage) => stage.if === "env.SIGN_UPDATER != 'true'" && stage.run.includes("build --ci")));
  assert.match(stages[collect].run, /installer\.sig.+latest\.json/);
  const release = draft.steps.at(-1).run;
  assert.match(release, /gh release create/);
  assert.match(release, /--draft --verify-tag/);
});

test("the Windows collection step produces the intended assets and verifies their hashes",
  { skip: process.platform !== "win32" }, async (t) => {
    const source = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
    const steps = parse(source).jobs.build.steps;
    const collect = steps.find((step) => step.run?.includes("Copy-Item")).run
      .replace("${{ steps.version.outputs.version }}", version);
    for (const signed of [false, true]) {
      const f = fixture(t);
      // Include files from a prior signed build even in the unsigned case.
      await prepareUpdater("sign", f);
      const target = join(f.root, "src-tauri/target/release");
      const msi = `Qianji_${version}_x64_en-US.msi`;
      mkdirSync(join(target, "bundle/msi"));
      writeFileSync(join(target, "bundle/msi", msi), "test msi");
      writeFileSync(join(target, "qianji.exe"), "test executable");
      const result = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'\n" + collect], {
        cwd: f.root, env: { ...process.env, SIGN_UPDATER: String(signed) }, encoding: "utf8", windowsHide: true,
      });
      assert.equal(result.status, 0, result.stderr);
      const output = join(f.root, "release");
      const files = [installerName, msi, "qianji.exe"];
      if (signed) files.push(installerName + ".sig", "latest.json");
      assert.deepEqual(readdirSync(output).sort(), [...files, "SHA256SUMS.txt"].sort());
      const expected = files.map((file) =>
        createHash("sha256").update(readFileSync(join(output, file))).digest("hex") + "  " + file);
      assert.deepEqual(readFileSync(join(output, "SHA256SUMS.txt"), "utf8").trimEnd().split("\n").sort(), expected.sort());
    }
  });

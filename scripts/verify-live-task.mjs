// Opt-in smoke test of the compiled Qianji Host and a tool-capable OpenAI-compatible model.
// npm run prepare:harness-host
// Set QIANJI_VERIFY_BASE_URL (including /v1), QIANJI_VERIFY_MODEL and QIANJI_VERIFY_API_KEY
// in the launching process. Then: node scripts/verify-live-task.mjs --live
// This contacts the configured provider and may incur charges. No profile is imported.
// Exit 0 = observed a correct read and answer, 1 = failed, 77 = explicitly skipped.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const filename = "tasks.json";
const receiptPrompt = "请只用一次 read 工具读取 tasks.json，找出已经尝试发送（attempted 为 true）但未收到回执（receipt 为 null）的那条记录。只返回它的 id，不要发送、重试或使用其他工具。";
const prompt = 'Use the read tool to read tasks.json once. Return only the id of the task whose status is "pending". Do not use any other tools or add formatting.';
const executable = join(import.meta.dirname, "../src-tauri/resources/harness/qianji-harness.exe");
const fail = message => ({ status: "failed", message });
const skip = message => ({ status: "skipped", message });

function sample(receipts) {
  if (receipts) {
    return JSON.stringify([
      { attempted: false, receipt: null },
      { attempted: true, receipt: "received" },
      { attempted: true, receipt: null },
      { attempted: true, receipt: "rejected" },
    ].map(item => ({ id: "MSG-" + randomBytes(8).toString("hex"), ...item })), null, 2);
  }
  return JSON.stringify(["closed", "pending", "done"].map(status => ({
    id: "TASK-" + randomBytes(8).toString("hex"),
    status,
  })), null, 2);
}

function harnessConfig() {
  const features = ["memory", "contextFiles", "mcp", "computer", "subagents", "schedule", "browser", "plan", "bot", "intelligentUi"];
  return {
    ...Object.fromEntries(features.map(name => [name, { enabled: false }])),
    permissions: {
      defaultPermission: "read-only",
      toolRules: [
        { id: "one-sample", toolPattern: "read", action: "allow", pathPrefix: filename },
        { id: "nothing-else", toolPattern: "*", action: "block" },
      ],
    },
  };
}

function verifyEvents(stdout, workspace, source, receipts) {
  const expected = JSON.parse(source).find(task => receipts
    ? task.attempted && task.receipt === null : task.status === "pending").id;
  let callId;
  let read = false;
  let answer;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const { type, data } = JSON.parse(line);
    if (type === "tool-call") {
      if (data.name !== "read" || !data.callId || callId || resolve(workspace, data.args.path) !== join(workspace, filename)) {
        return fail("Unexpected tool, path or repeated call.");
      }
      callId = data.callId;
    } else if (type === "tool-result") {
      if (read || !callId || data.callId !== callId || data.name !== "read" || data.isError !== false ||
          !data.content.some(part => part.type === "text" && part.text.includes(expected))) {
        return fail("No matching successful read of the generated task.");
      }
      read = true;
    } else if (type === "assistant") {
      if (data.error) return fail("The model reported an error.");
      if (data.stop === "stop") {
        if (!read || answer !== undefined) return fail("Unexpected final answer order.");
        answer = data.content.filter(item => item.type === "text").map(item => item.text).join("").trim();
      }
    }
  }
  if (!read || answer !== expected) return fail("The final answer does not match the expected record.");
  return { status: "passed", message: receipts ? "Identified the unconfirmed delivery without sending anything." : "Read the sample once and returned the correct pending task." };
}

function runIsolated(root, env, launch, model, baseUrl, receipts) {
  const home = join(root, "home");
  const workspace = join(root, "work");
  const dataDir = join(root, "data");
  for (const dir of [home, workspace, dataDir]) mkdirSync(dir);
  const file = join(workspace, filename);
  const source = sample(receipts);
  writeFileSync(file, source);
  writeFileSync(join(dataDir, "harness.json"), JSON.stringify(harnessConfig()));
  writeFileSync(join(dataDir, "providers.json"), JSON.stringify({
    providers: [{ api: "openai-compat", id: "verify", baseUrl, apiKey: { env: "QIANJI_VERIFY_API_KEY" }, models: [{ id: model }] }],
  }));
  const args = ["run", "--data-dir", dataDir, "--cwd", workspace, "--model", "verify/" + model,
    "--permission", "read-only", "--json", "--", receipts ? receiptPrompt : prompt];
  const result = launch(executable, args, {
    cwd: workspace, encoding: "utf8", windowsHide: true, timeout: 90_000, killSignal: "SIGKILL",
    maxBuffer: 2 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    env: {
      SystemRoot: env.SystemRoot, WINDIR: env.WINDIR,
      HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TMP: root, TEMP: root, TMPDIR: root,
      QIANJI_VERIFY_API_KEY: env.QIANJI_VERIFY_API_KEY,
    },
  });
  // Never print stdout, stderr, credentials, or provider error bodies.
  if (result.error?.code === "ENOENT") return fail("Missing Host. Run npm run prepare:harness-host.");
  if (result.error?.code === "ETIMEDOUT") return fail("Host timed out after 90 seconds.");
  if (result.error || result.status !== 0) return fail("Host or provider request failed.");
  if (readdirSync(workspace).length !== 1 || readFileSync(file, "utf8") !== source) return fail("Workspace changed.");
  return verifyEvents(result.stdout, workspace, source, receipts);
}

export function verifyLiveTask({ live = false, receipts = false, env = process.env, launch = spawnSync } = {}) {
  if (!live) return skip("Use --live to opt into a potentially billable request.");
  const model = env.QIANJI_VERIFY_MODEL?.trim();
  const baseUrl = env.QIANJI_VERIFY_BASE_URL?.trim();
  if (!model || !baseUrl || !env.QIANJI_VERIFY_API_KEY?.trim()) {
    return skip("Set QIANJI_VERIFY_MODEL, QIANJI_VERIFY_BASE_URL and QIANJI_VERIFY_API_KEY.");
  }
  let root;
  try {
    const url = new URL(baseUrl);
    const localHttp = url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!localHttp && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
      return fail("Use an HTTPS provider URL or a loopback endpoint without embedded credentials, query or fragment.");
    }
    root = mkdtempSync(join(tmpdir(), "qianji-verify-"));
    try {
      return runIsolated(root, env, launch, model, baseUrl, receipts);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  } catch {
    return fail("Invalid configuration, unusable event log or temporary workspace failure.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).join(" ");
  const receipts = args === "--live --receipts";
  const result = verifyLiveTask({ live: args === "--live" || receipts, receipts });
  console.log("live-task:", result.status.toUpperCase(), result.message);
  process.exitCode = { passed: 0, failed: 1, skipped: 77 }[result.status];
}

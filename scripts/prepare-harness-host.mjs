// Build the Harness Host (packages/host, ADR 0001) into src-tauri/resources/harness/.
// `--bundle-only` stops after bundling the JS host, which
// `node <bundle> --data-dir <dir> --port 47100 --page-origin http://localhost:1420`
// runs for browser-only development.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { bundlePlaywright, writePlaywrightNotices } from "./bundle-playwright.mjs";
import { syncBundledPluginAssets } from "./generate-plugin-types.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const hostDir = join(repoRoot, "packages", "host");
const bundleDir = join(repoRoot, "node_modules", ".cache", "qianji-harness-host");
const bundleFile = join(bundleDir, "host.mjs");
const outputDir = join(repoRoot, "src-tauri", "resources", "harness");
const executable = join(outputDir, "qianji-harness.exe");
const manifestFile = join(outputDir, "build-manifest.json");
const bunExecutable = join(repoRoot, "node_modules", "bun", "bin", "bun.exe");
const bundleOnly = process.argv.includes("--bundle-only");
const appVersion = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;

function readRepoDotEnv() {
  const vars = {};
  for (const name of [".env.local", ".env"]) {
    const p = join(repoRoot, name);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      if (k && v && vars[k] === undefined) vars[k] = v;
    }
  }
  return vars;
}
const repoEnv = readRepoDotEnv();

// The optional, offline catalog is compiled into the trusted host, outside auto-discovered roots.
const marketDir = join(hostDir, "market");
const marketIds = JSON.parse(readFileSync(join(marketDir, "catalog.json"), "utf8"));
const market = marketIds.map((id) => {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("Invalid bundled market ID");
  const manifest = JSON.parse(readFileSync(join(marketDir, id, "package.json"), "utf8"));
  if (manifest.qianji.id !== id) throw new Error("Unexpected market manifest for " + id);
  return { manifest, client: readFileSync(join(marketDir, id, "client.tsx"), "utf8") };
});

await build({
  entryPoints: [join(hostDir, "src", "bin.ts")],
  outfile: bundleFile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: join(hostDir, "tsconfig.build.json"),
  define: {
    QIANJI_HOST_VERSION: JSON.stringify(appVersion),
    QIANJI_PLUGIN_MARKET: JSON.stringify(market),
    QIANJI_BUILTIN_GOOGLE_CLIENT_ID: JSON.stringify(
      process.env.QIANJI_GOOGLE_OAUTH_CLIENT_ID ?? repoEnv.QIANJI_GOOGLE_OAUTH_CLIENT_ID ?? "",
    ),
    QIANJI_BUILTIN_GOOGLE_CLIENT_SECRET: JSON.stringify(
      process.env.QIANJI_GOOGLE_OAUTH_CLIENT_SECRET ?? repoEnv.QIANJI_GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    ),
    QIANJI_BUILTIN_GOOGLE_BROKER_URL: JSON.stringify(
      process.env.QIANJI_GOOGLE_OAUTH_BROKER_URL ?? repoEnv.QIANJI_GOOGLE_OAUTH_BROKER_URL ?? "",
    ),
    QIANJI_BUILTIN_GITHUB_CLIENT_ID: JSON.stringify(
      process.env.QIANJI_GITHUB_OAUTH_CLIENT_ID ?? repoEnv.QIANJI_GITHUB_OAUTH_CLIENT_ID ?? "",
    ),
    QIANJI_BUILTIN_GITHUB_CLIENT_SECRET: JSON.stringify(
      process.env.QIANJI_GITHUB_OAUTH_CLIENT_SECRET ?? repoEnv.QIANJI_GITHUB_OAUTH_CLIENT_SECRET ?? "",
    ),
    QIANJI_BUILTIN_GITHUB_BROKER_URL: JSON.stringify(
      process.env.QIANJI_GITHUB_OAUTH_BROKER_URL ?? repoEnv.QIANJI_GITHUB_OAUTH_BROKER_URL ?? "",
    ),
  },
  plugins: [bundlePlaywright],
  // Optional ws accelerators and Playwright's unused BiDi transport.
  external: ["bufferutil", "utf-8-validate", "chromium-bidi/*"],
  // CommonJS dependencies bundled into ESM still call require() for Node built-ins.
  banner: {
    js: "import { createRequire as __qianjiCreateRequire } from 'node:module'; const require = __qianjiCreateRequire(import.meta.url);",
  },
  legalComments: "eof",
  logLevel: "warning",
});
console.log(`Bundled Harness Host: ${bundleFile}`);
syncBundledPluginAssets(repoRoot);
if (bundleOnly) process.exit(0);

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error(`Qianji currently builds a Windows x64 Harness Host, not ${process.platform}/${process.arch}`);
}
if (!existsSync(bunExecutable)) throw new Error(`Bun compiler is missing: ${bunExecutable}`);

const bunVersion = JSON.parse(readFileSync(join(repoRoot, "node_modules", "bun", "package.json"), "utf8")).version;
const harnessKey = createHash("sha256").update(readFileSync(bundleFile)).update(bunVersion).digest("hex");

let cachedManifest = null;
if (existsSync(manifestFile)) {
  try {
    cachedManifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  } catch {
    cachedManifest = null;
  }
}

mkdirSync(outputDir, { recursive: true });
writePlaywrightNotices(outputDir);
// Clean up any legacy Child Session helper binaries if present.
rmSync(join(outputDir, "qianji-win-desktop.exe"), { force: true });
rmSync(join(outputDir, "qianji-enable-child-sessions.exe"), { force: true });

if (existsSync(executable) && cachedManifest?.harnessKey === harnessKey && cachedManifest?.buildKey === harnessKey) {
  console.log("Harness Host is ready (cached).");
  process.exit(0);
}

// Bun appends `.exe` to an outfile without it, so the staging name keeps the extension.
const staging = join(outputDir, "qianji-harness.staging.exe");
rmSync(staging, { force: true });
const result = spawnSync(bunExecutable, ["build", "--compile", bundleFile, "--outfile", staging], {
  cwd: repoRoot,
  encoding: "utf8",
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`bun build --compile exited with ${result.status}`);
rmSync(executable, { force: true });
rmSync(join(outputDir, "pid-harness.exe"), { force: true });
renameSync(staging, executable);
console.log(`Prepared Harness Host: ${executable}`);

writeFileSync(
  manifestFile,
  `${JSON.stringify(
    {
      buildKey: harnessKey,
      harnessKey,
      compiler: "bun",
      compilerVersion: bunVersion,
    },
    null,
    2,
  )}\n`,
);

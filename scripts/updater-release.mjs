import { createHash, createPublicKey, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, createReadStream, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const cli = join(project, "node_modules", "@tauri-apps", "cli", "tauri.js");
const releases = "https://github.com/Llllviaaaa/Qianji/releases";
export const endpoint = `${releases}/latest/download/latest.json`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function base64(value, label) {
  const bytes = Buffer.from(value, "base64");
  check(bytes.length && bytes.toString("base64") === value, `Invalid base64 in ${label}`);
  return bytes;
}

function unpack(value, label, count) {
  const lines = base64(value.trim(), label).toString("utf8").trimEnd().split(/\r?\n/);
  check(lines.length === count && lines[0].startsWith("untrusted comment: "), `Invalid Tauri ${label}`);
  return lines;
}

function decodePublicKey(pubkey) {
  const [, publicLine] = unpack(pubkey, "updater public key", 2);
  const bytes = base64(publicLine, "updater public key");
  check(bytes.length === 42 && bytes.toString("latin1", 0, 2) === "Ed", "Expected an Ed25519 updater public key");
  const publicKey = createPublicKey({
    format: "jwk",
    key: { kty: "OKP", crv: "Ed25519", x: bytes.subarray(10).toString("base64url") },
  });
  return { id: bytes.subarray(2, 10), publicKey };
}

// Tauri's CLI emits base64-wrapped Minisign. The ED packet signs the BLAKE2b
// digest. A second Ed25519 signature covers that signature and the trusted
// comment. Checking the key ID alone would not verify either signature.
export async function verifyInstaller(file, version, key, signature) {
  const [, payload, comment, globalLine] = unpack(signature, "signature", 4);
  const bytes = base64(payload, "signature");
  check(bytes.length === 74 && bytes.toString("latin1", 0, 2) === "ED", "Expected a prehashed Minisign signature");
  check(bytes.subarray(2, 10).equals(key.id), "Signing key does not match plugins.updater.pubkey");
  const rawSignature = bytes.subarray(10);
  const prefix = "trusted comment: ";
  check(comment.startsWith(prefix), "Missing trusted comment");
  const trusted = comment.slice(prefix.length);
  check(verify(null, Buffer.concat([rawSignature, Buffer.from(trusted)]), key.publicKey, base64(globalLine, "trusted signature")),
    "Invalid trusted comment signature");
  const fields = trusted.split("\t");
  check(fields.length === 3 && /^timestamp:\d+$/.test(fields[0]) &&
    fields[1] === `file:${basename(file)}` && fields[2] === `version:${version}`,
    "Signed filename or version does not match this release");
  const hash = createHash("blake2b512");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  check(verify(null, hash.digest(), key.publicKey, rawSignature), "Installer signature verification failed");
}

export function releaseSummary(source) {
  const lines = source.trim().split(/\r?\n/);
  if (lines[0]?.startsWith("# ")) lines.shift();
  const summary = [];
  for (const line of lines) {
    if (/^#{1,6}\s/.test(line)) {
      if (summary.length) break;
      continue;
    }
    if (line.trim()) summary.push(line.trim().replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replaceAll("`", ""));
  }
  const text = summary.join("\n");
  check(text.length > 0, "Add a release summary to docs/RELEASE_<version>.md");
  const chars = Array.from(text);
  return chars.length <= 600 ? text : chars.slice(0, 599).join("") + "…";
}

function inputs(root) {
  const read = (name) => JSON.parse(readFileSync(join(root, name), "utf8"));
  const { version } = read("package.json");
  const tauri = read("src-tauri/tauri.conf.json");
  check(typeof version === "string" && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) && tauri.version === version,
    "Expected matching package.json and Tauri versions");
  check(tauri.productName === "Qianji", "Expected Qianji as the Tauri product name");
  const updater = tauri.plugins?.updater;
  check(updater?.endpoints?.length === 1 && updater.endpoints[0] === endpoint, "Unexpected Tauri updater endpoint");
  check(typeof updater.pubkey === "string", "Missing plugins.updater.pubkey");
  const key = decodePublicKey(updater.pubkey);
  const notes = releaseSummary(readFileSync(join(root, `docs/RELEASE_${version}.md`), "utf8"));
  const name = `Qianji_${version}_x64-setup.exe`;
  const installer = join(root, "src-tauri/target/release/bundle/nsis", name);
  check(statSync(installer).size > 0, "NSIS installer is empty");
  return { version, notes, name, installer, key };
}

function signLocal(installCopy, version, keyFile) {
  check(statSync(keyFile).isFile(), "Local signing key file is missing");
  const env = { ...process.env };
  // Always select the explicit local file, even in a shell with CI variables.
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  delete env.TAURI_PRIVATE_KEY;
  delete env.TAURI_PRIVATE_KEY_PATH;
  env.TAURI_SIGNING_PRIVATE_KEY_PATH = keyFile;
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= "";
  const result = spawnSync(process.execPath, [cli, "signer", "sign", "--app-version", version, installCopy],
    { env, shell: false, stdio: "ignore", windowsHide: true });
  check(result.status === 0, "Tauri signing failed. Check the installed CLI, local key and signing password.");
}

export async function prepareUpdater(mode, { root = project, home = homedir() } = {}) {
  check(mode === "sign" || mode === "verify", "Usage: node scripts/updater-release.mjs sign|verify");
  const { version, notes, name, installer, key } = inputs(root);
  const output = dirname(installer);
  const staging = mkdtempSync(join(output, ".updater-"));
  try {
    const candidate = mode === "sign" ? join(staging, name) : installer;
    if (mode === "sign") {
      copyFileSync(installer, candidate);
      signLocal(candidate, version, join(home, ".tauri", "qianji-updater.key"));
    }
    const signature = readFileSync(`${candidate}.sig`, "utf8").trim();
    await verifyInstaller(installer, version, key, signature);
    const manifest = {
      version, notes, pub_date: new Date().toISOString(),
      platforms: {
        "windows-x86_64": { url: `${releases}/download/v${version}/${name}`, signature },
      },
    };
    const latest = join(staging, "latest.json");
    writeFileSync(latest, JSON.stringify(manifest, null, 2) + "\n");
    if (mode === "sign") renameSync(`${candidate}.sig`, `${installer}.sig`);
    renameSync(latest, join(output, "latest.json"));
    return manifest;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const manifest = await prepareUpdater(process.argv[2]);
    console.log(`Verified Qianji ${manifest.version} for windows-x86_64. Created latest.json beside the NSIS installer.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

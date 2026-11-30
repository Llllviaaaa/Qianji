#!/usr/bin/env node
/* global Buffer, clearTimeout, console, process, setTimeout, URL */
/**
 * Self-contained Linux desktop box supervisor & single-port `rokbot-execution/v1` gateway.
 *
 * Runs Xvfb (:99, 1280x800x24), Openbox + xcompmgr + desktop-session.py (wallpaper & bottom dock),
 * x11vnc (127.0.0.1:5900), websockify (127.0.0.1:6080), internal exec/file HTTP daemon (:1337),
 * X11 GUI HTTP daemon (:1339), and the authenticated gateway (:8443) exposing `/health`, `/exec/*`,
 * `/windows/*`, and `/vnc/desktop/*`.
 */
import { spawn, execFile } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { open, readdir, rename, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { dirname, posix, resolve } from "node:path";

const WORKSPACE_ROOT = process.env.QIANJI_BOX_WORKSPACE || "/workspace";
const DISPLAY = process.env.DISPLAY || ":99";
const SCREEN_W = Number(process.env.QIANJI_BOX_WIDTH || 1280);
const SCREEN_H = Number(process.env.QIANJI_BOX_HEIGHT || 800);
const NODE_PORT = Number(process.env.QIANJI_NODE_PORT || process.env.ROKBOT_NODE_PORT || 8443);
const NODE_BIND = process.env.QIANJI_NODE_BIND || process.env.ROKBOT_NODE_BIND || "0.0.0.0";
const NODE_TOKEN = (process.env.QIANJI_NODE_TOKEN || process.env.ROKBOT_NODE_TOKEN || "").trim();
const EXEC_PORT = 1337;
const WINDOWS_PORT = 1339;
const VNC_WS_PORT = 6080;
const RFB_PORT = 5900;

if (!/^[A-Za-z0-9_-]{32,256}$/.test(NODE_TOKEN)) {
  console.error("[box-daemon] QIANJI_NODE_TOKEN (or ROKBOT_NODE_TOKEN) must be 32-256 URL-safe characters");
  process.exit(1);
}

mkdirSync(WORKSPACE_ROOT, { recursive: true });
const children = new Set();
let shuttingDown = false;

function spawnManaged(cmd, args, opts = {}) {
  const { env = {}, restartDelayMs } = opts;
  const child = spawn(cmd, args, {
    env: { ...process.env, DISPLAY, ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  children.add(child);
  // Continuously drain stderr so long-running x11vnc/websockify processes never deadlock on the 64 KB pipe buffer.
  child.stderr?.on("data", () => {});
  child.on("error", (err) => console.error(`[box-daemon] ${cmd} error:`, err.message));
  child.once("exit", () => {
    children.delete(child);
    if (!shuttingDown && typeof restartDelayMs === "number" && restartDelayMs > 0) {
      setTimeout(() => {
        if (!shuttingDown) spawnManaged(cmd, args, opts);
      }, restartDelayMs);
    }
  });
  return child;
}

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolveCmd) => {
    execFile(cmd, args, { env: { ...process.env, DISPLAY }, timeout: opts.timeoutMs ?? 20_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolveCmd({
        exitCode: err ? (typeof err.code === "number" ? err.code : 1) : 0,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? (err ? err.message : "")),
      });
    });
  });
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function readJson(req, limit = 16 * 1024 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        rejectBody(new Error("Payload too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolveBody(text ? JSON.parse(text) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
}

function resolveBoxPath(requested) {
  const raw = typeof requested === "string" && requested.trim() ? requested.trim() : WORKSPACE_ROOT;
  return raw.startsWith("/") ? posix.normalize(raw) : posix.resolve(WORKSPACE_ROOT, raw);
}

function probePort(port) {
  return new Promise((resolveProbe) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const done = (ok) => { sock.destroy(); resolveProbe(ok); };
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
    sock.setTimeout(1200, () => done(false));
  });
}

// Clean stale X11 lock/socket left behind by abrupt container/WSL restarts before spawning Xvfb
const DISPLAY_NUM = DISPLAY.replace(/^:/, "").split(".")[0] || "99";
function cleanStaleX11Lock() {
  for (const stale of [`/tmp/.X${DISPLAY_NUM}-lock`, `/tmp/.X11-unix/X${DISPLAY_NUM}`]) {
    try { unlinkSync(stale); } catch { /* ignore */ }
  }
}

// Start modern X11 desktop stack (Openbox + xcompmgr compositor + silk wallpaper & bottom dock)
cleanStaleX11Lock();
spawnManaged("Xvfb", [DISPLAY, "-screen", "0", `${SCREEN_W}x${SCREEN_H}x24`, "-ac", "+extension", "GLX"]);
setTimeout(() => {
  spawnManaged("openbox", []);
  spawnManaged("xcompmgr", ["-c", "-f", "-n"]);
  setTimeout(() => {
    spawnManaged("python3", ["/opt/qianji-box/desktop-session.py"], {
      env: {
        QIANJI_BOX_WIDTH: String(SCREEN_W),
        QIANJI_BOX_HEIGHT: String(SCREEN_H),
      },
    });
  }, 500);
  spawnManaged(
    "x11vnc",
    ["-display", DISPLAY, "-listen", "127.0.0.1", "-rfbport", String(RFB_PORT), "-forever", "-shared", "-nopw", "-xkb", "-quiet"],
    { restartDelayMs: 600 },
  );
  spawnManaged(
    "websockify",
    ["--web", "/usr/share/novnc", `127.0.0.1:${VNC_WS_PORT}`, `127.0.0.1:${RFB_PORT}`],
    { restartDelayMs: 600 },
  );
}, 700);

// Upload staging map: uploadId -> { partPath, targetPath, bytes, hash }
const uploads = new Map();

const execServer = http.createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && parsed.pathname === "/shell") {
      const body = await readJson(req);
      const command = String(body.command ?? "");
      const cwd = resolveBoxPath(body.cwd);
      const timeoutMs = Math.min(300_000, Math.max(1000, Number(body.timeoutMs ?? 60_000)));
      const out = await new Promise((resolveShell) => {
        const child = spawn("/bin/bash", ["-lc", command], { cwd, env: { ...process.env, DISPLAY }, stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => { child.kill("SIGTERM"); }, timeoutMs);
        child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
        child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
        child.once("error", (err) => { clearTimeout(timer); resolveShell({ stdout, stderr: err.message, exitCode: 1 }); });
        child.once("close", (code) => { clearTimeout(timer); resolveShell({ stdout, stderr, exitCode: code ?? 1 }); });
      });
      return sendJson(res, 200, out);
    }
    if (req.method === "POST" && parsed.pathname === "/read") {
      const body = await readJson(req);
      const target = resolveBoxPath(body.path);
      const st = await stat(target);
      if (!st.isFile()) return sendJson(res, 400, { error: "Not a regular file" });
      const offset = Math.max(0, Number(body.offset ?? 0));
      const limit = Math.min(2 * 1024 * 1024, Math.max(1, Number(body.limit ?? 512 * 1024)));
      const fh = await open(target, "r");
      try {
        const buf = Buffer.alloc(Math.min(limit, Math.max(0, st.size - offset)));
        const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
        return sendJson(res, 200, {
          content: buf.subarray(0, bytesRead).toString("utf8"),
          size: st.size,
          truncated: offset + bytesRead < st.size,
        });
      } finally {
        await fh.close();
      }
    }
    if (req.method === "POST" && parsed.pathname === "/write") {
      const body = await readJson(req);
      const target = resolveBoxPath(body.path);
      mkdirSync(dirname(target), { recursive: true });
      await writeFile(target, String(body.content ?? ""), "utf8");
      return sendJson(res, 200, { ok: true, path: target });
    }
    if (req.method === "POST" && parsed.pathname === "/list") {
      const body = await readJson(req);
      const target = resolveBoxPath(body.path);
      const entries = await readdir(target, { withFileTypes: true });
      const items = [];
      for (const entry of entries.slice(0, 500)) {
        let size = 0;
        if (entry.isFile()) {
          try { size = (await stat(resolve(target, entry.name))).size; } catch { size = 0; }
        }
        items.push({ name: entry.name, kind: entry.isDirectory() ? "dir" : "file", size });
      }
      return sendJson(res, 200, { path: target, entries: items });
    }
    if (req.method === "GET" && parsed.pathname === "/export") {
      const target = resolveBoxPath(parsed.searchParams.get("path") ?? "");
      const st = await stat(target);
      if (!st.isFile()) return sendJson(res, 400, { error: "Not a regular file" });
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(st.size) });
      createReadStream(target).pipe(res);
      return;
    }
    if (req.method === "POST" && parsed.pathname === "/upload-chunk") {
      const uploadId = parsed.searchParams.get("uploadId") || randomBytes(12).toString("hex");
      const targetPath = resolveBoxPath(parsed.searchParams.get("path") ?? "");
      const expectedOffset = Number(parsed.searchParams.get("offset") ?? 0);
      let entry = uploads.get(uploadId);
      if (!entry) {
        mkdirSync(dirname(targetPath), { recursive: true });
        entry = { partPath: `${targetPath}.part.${uploadId}`, targetPath, bytes: 0, hash: createHash("sha256") };
        uploads.set(uploadId, entry);
      }
      if (entry.bytes !== expectedOffset) return sendJson(res, 409, { error: `Offset mismatch: ${entry.bytes} != ${expectedOffset}` });
      const fh = await open(entry.partPath, entry.bytes === 0 ? "w" : "a");
      try {
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          await fh.write(buf);
          entry.hash.update(buf);
          entry.bytes += buf.length;
        }
      } finally {
        await fh.close();
      }
      return sendJson(res, 200, { uploadId, bytes: entry.bytes });
    }
    if (req.method === "POST" && parsed.pathname === "/upload-commit") {
      const body = await readJson(req);
      const entry = uploads.get(String(body.uploadId ?? ""));
      if (!entry) return sendJson(res, 404, { error: "Unknown uploadId" });
      uploads.delete(String(body.uploadId));
      const actualSha = entry.hash.digest("hex");
      if (entry.bytes !== Number(body.expectedBytes) || (body.expectedSha256 && actualSha !== String(body.expectedSha256))) {
        try { unlinkSync(entry.partPath); } catch { /* ignore */ }
        return sendJson(res, 400, { error: `Integrity mismatch: bytes=${entry.bytes} sha256=${actualSha}` });
      }
      if (!existsSync(entry.partPath) && entry.bytes === 0) await writeFile(entry.partPath, Buffer.alloc(0));
      await rename(entry.partPath, entry.targetPath);
      return sendJson(res, 200, { ok: true, bytes: entry.bytes, sha256: actualSha, path: entry.targetPath });
    }
    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

const windowsServer = http.createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && parsed.pathname === "/screenshot") {
      const tmpFile = `/tmp/qj-shot-${Date.now()}-${randomBytes(4).toString("hex")}.png`;
      const shot = await runCmd("scrot", ["-o", tmpFile]);
      if (shot.exitCode !== 0 || !existsSync(tmpFile)) return sendJson(res, 500, { error: shot.stderr || "scrot failed" });
      const fh = await open(tmpFile, "r");
      const data = await fh.readFile();
      await fh.close();
      try { unlinkSync(tmpFile); } catch { /* ignore */ }
      return sendJson(res, 200, { mimeType: "image/png", dataBase64: data.toString("base64"), width: SCREEN_W, height: SCREEN_H });
    }
    if (req.method === "GET" && parsed.pathname === "/windows") {
      const out = await runCmd("wmctrl", ["-lG"]);
      const windows = out.stdout.split(/\r?\n/).filter(Boolean).map((line) => {
        const parts = line.trim().split(/\s+/);
        return {
          id: parts[0] ?? "",
          x: Number(parts[2] ?? 0),
          y: Number(parts[3] ?? 0),
          width: Number(parts[4] ?? 0),
          height: Number(parts[5] ?? 0),
          title: parts.slice(7).join(" "),
        };
      });
      return sendJson(res, 200, { windows });
    }
    if (req.method === "POST" && parsed.pathname === "/action") {
      const body = await readJson(req);
      const kind = String(body.action ?? "");
      const x = Math.round(Number(body.x ?? 0));
      const y = Math.round(Number(body.y ?? 0));
      const buttonMap = { left: "1", middle: "2", right: "3" };
      const btn = buttonMap[String(body.button ?? "left")] ?? "1";
      let out;
      if (kind === "click") out = await runCmd("xdotool", ["mousemove", "--sync", String(x), String(y), "click", btn]);
      else if (kind === "double_click") out = await runCmd("xdotool", ["mousemove", "--sync", String(x), String(y), "click", "--repeat", "2", btn]);
      else if (kind === "move") out = await runCmd("xdotool", ["mousemove", "--sync", String(x), String(y)]);
      else if (kind === "drag") out = await runCmd("xdotool", ["mousemove", "--sync", String(x), String(y), "mousedown", btn, "mousemove", "--sync", String(Math.round(Number(body.endX ?? x))), String(Math.round(Number(body.endY ?? y))), "mouseup", btn]);
      else if (kind === "scroll") {
        const dy = Number(body.deltaY ?? 0);
        const scrollBtn = dy >= 0 ? "5" : "4";
        const clicks = Math.max(1, Math.min(20, Math.round(Math.abs(dy) / 100) || 3));
        out = await runCmd("xdotool", ["mousemove", "--sync", String(x), String(y), "click", "--repeat", String(clicks), scrollBtn]);
      } else if (kind === "type") out = await runCmd("xdotool", ["type", "--clearmodifiers", "--delay", "12", String(body.text ?? "")]);
      else if (kind === "key") out = await runCmd("xdotool", ["key", "--clearmodifiers", String(body.key ?? "Return")]);
      else return sendJson(res, 400, { error: `Unknown GUI action: ${kind}` });
      return sendJson(res, out.exitCode === 0 ? 200 : 500, { ok: out.exitCode === 0, stderr: out.stderr });
    }
    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

// Single-port authenticated Execution Gateway (`rokbot-execution/v1`)
function resolveGatewayTarget(rawUrl) {
  const pathname = String(rawUrl ?? "/").split("?")[0] ?? "/";
  if (pathname.includes("..") || /%2e|%2f|%5c|\\/i.test(pathname)) return null;
  const match = /^\/(exec|windows|vnc\/desktop)(\/[^#]*)$/.exec(String(rawUrl ?? "/"));
  if (!match) return null;
  const service = match[1];
  const rest = match[2];
  const port = service === "exec" ? EXEC_PORT : service === "windows" ? WINDOWS_PORT : VNC_WS_PORT;
  return { port, path: rest };
}

const gateway = http.createServer(async (req, res) => {
  if (!safeEqual(req.headers.authorization, `Bearer ${NODE_TOKEN}`)) {
    req.resume();
    return sendJson(res, 401, { error: "Unauthorized" });
  }
  if (req.method === "GET" && (req.url === "/health" || req.url === "/healthz")) {
    const [execOk, windowsOk, vncWsOk, rfbOk] = await Promise.all([
      probePort(EXEC_PORT),
      probePort(WINDOWS_PORT),
      probePort(VNC_WS_PORT),
      probePort(RFB_PORT),
    ]);
    const desktopOk = vncWsOk && rfbOk;
    return sendJson(res, 200, {
      protocol: "rokbot-execution/v1",
      ready: execOk && windowsOk && desktopOk,
      services: { exec: execOk, windows: windowsOk, desktop: desktopOk },
    });
  }
  const target = resolveGatewayTarget(req.url);
  if (!target) {
    req.resume();
    return sendJson(res, 404, { error: "Not found" });
  }
  const upstream = http.request({ host: "127.0.0.1", port: target.port, method: req.method, path: target.path, headers: { ...req.headers, host: `127.0.0.1:${target.port}` } }, (upRes) => {
    res.writeHead(upRes.statusCode ?? 502, upRes.headers);
    upRes.pipe(res);
  });
  upstream.on("error", () => { if (!res.headersSent) sendJson(res, 502, { error: "Service unavailable" }); });
  req.pipe(upstream);
});

gateway.on("upgrade", (req, socket, head) => {
  const target = resolveGatewayTarget(req.url);
  if (!safeEqual(req.headers.authorization, `Bearer ${NODE_TOKEN}`) || !String(req.url ?? "").startsWith("/vnc/") || !target) {
    socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    return;
  }
  socket.setNoDelay?.(true);
  socket.setKeepAlive?.(true, 15_000);
  socket.setTimeout?.(0);
  const upstream = net.connect({ host: "127.0.0.1", port: target.port }, () => {
    upstream.setNoDelay(true);
    upstream.setKeepAlive(true, 15_000);
    upstream.setTimeout(0);
    const headerLines = [`GET ${target.path} HTTP/1.1`, `Host: 127.0.0.1:${target.port}`];
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === "host" || k.toLowerCase() === "authorization" || v === undefined) continue;
      headerLines.push(`${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
    }
    upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

execServer.listen(EXEC_PORT, "127.0.0.1");
windowsServer.listen(WINDOWS_PORT, "127.0.0.1");
gateway.listen(NODE_PORT, NODE_BIND, () => {
  process.stdout.write(`[box-daemon] ready on ${NODE_BIND}:${NODE_PORT}\n`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => {
    shuttingDown = true;
    for (const child of children) {
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
    }
    gateway.close();
    execServer.close();
    windowsServer.close();
    process.exit(0);
  });
}

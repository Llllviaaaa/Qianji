/** Outbound requests for public, read-only catalog documents and immutable bundles. */
import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { leavesDirectory } from "@qianji/kernel";

export const OFFICIAL_INDEX = "https://raw.githubusercontent.com/Llllviaaaa/Qianji-Plugins/main/index.json";

export function publicUrl(value: string, base?: string): URL {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    throw new Error("请输入有效的 HTTPS 地址");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || !host.includes(".") || host.startsWith("[") || isIP(host) ||
      /(?:^|\.)(localhost|local|internal|lan|home|onion)$/.test(host) ||
      url.username || url.password || url.port || url.hash || url.href.length > 2048 || value.includes("\\")) {
    throw new Error("仅支持无凭据、无片段的公网 HTTPS 地址");
  }
  return url;
}

export function normalizeMarketUrl(raw: string): string {
  const url = publicUrl(raw.trim());
  if (url.search) throw new Error("请移除索引地址中的查询参数");
  if (url.hostname !== "github.com") return url.href;
  const [, owner, repo, type, ref, ...path] = url.pathname.replace(/\/+$/, "").split("/");
  if (!owner || !repo || (type && (type !== "blob" && type !== "tree" || !ref))) {
    throw new Error("请输入 GitHub 仓库、目录或 JSON 文件地址");
  }
  if (type !== "blob") path.push("index.json");
  return publicUrl("https://raw.githubusercontent.com/" +
    [owner, repo.replace(/\.git$/, ""), ref ?? "main", ...path].join("/")).href;
}

export function isPublicIPv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || b === 88 && c === 99)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) || (a === 203 && b === 0 && c === 113));
}

declare const QIANJI_HOST_VERSION: string | undefined;

// Source-only isolated UI fixtures use the same schema, checksums and install path as production.
async function fixture(url: URL, limit: number): Promise<Buffer | undefined> {
  if (typeof QIANJI_HOST_VERSION !== "undefined") return undefined;
  const index = process.env.QIANJI_E2E_MARKET_INDEX;
  if (!index || !isAbsolute(index)) return undefined;
  const prefix = new URL("./", OFFICIAL_INDEX).href;
  if (!url.href.startsWith(prefix)) throw new Error("测试环境仅支持本地官方目录");
  const root = await realpath(dirname(index));
  const file = await realpath(url.href === OFFICIAL_INDEX ? index : resolve(root, decodeURIComponent(url.href.slice(prefix.length))));
  if (leavesDirectory(relative(root, file)) || (await stat(file)).size > limit) throw new Error("无效的测试目录文件");
  return readFile(file);
}

export async function downloadMarketDocument(raw: string, limit: number): Promise<Buffer> {
  const url = publicUrl(raw);
  const local = await fixture(url, limit);
  if (local) return local;
  // A system proxy may provide synthetic DNS answers for the single compiled-in repository.
  // Preserve normal TLS and DNS handling only there. Pin a validated public IP for all other URLs.
  const signal = AbortSignal.timeout(8500);
  const address = url.href.startsWith(new URL("./", OFFICIAL_INDEX).href)
    ? url.hostname : await pinnedAddress(url, signal);
  return requestBytes(url, address, limit, signal);
}

async function pinnedAddress(url: URL, signal: AbortSignal) {
  const records = await Promise.race([
    lookup(url.hostname, { all: true, family: 4 }),
    new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("连接超时")), { once: true })),
  ]);
  const address = records.find((record) => isPublicIPv4(record.address))?.address;
  if (!address) throw new Error("无法解析为公网地址");
  return address;
}

function requestBytes(url: URL, address: string, limit: number, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolveBuffer, reject) => {
    const req = get({
      hostname: address, servername: url.hostname, port: 443, path: url.pathname + url.search,
      headers: { Host: url.host, Accept: "application/json", "User-Agent": "Qianji-Plugin-Market" },
      agent: false, signal, rejectUnauthorized: true,
    }, (res) => {
      if (res.statusCode !== 200) {
        res.destroy();
        reject(new Error("目录服务返回 HTTP " + res.statusCode));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      res.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > limit) {
          res.destroy();
          reject(new Error("文件过大，已停止下载"));
        } else {
          chunks.push(chunk);
        }
      });
      res.on("error", reject);
      res.on("aborted", () => reject(new Error("下载中断")));
      res.on("end", () => resolveBuffer(Buffer.concat(chunks)));
    });
    req.on("error", reject);
  });
}

import { readFileSync } from "node:fs";
import { compareMarketVersions } from "./plugin-market-index.ts";

declare const QIANJI_HOST_VERSION: string | undefined;

export type HostRequirements = { minHostVersion?: unknown; maxHostVersion?: unknown };

export function stableHostVersion(version: string) {
  const running = version === "headless" ? (typeof QIANJI_HOST_VERSION === "undefined" ? "0.0.0-dev" : QIANJI_HOST_VERSION) : version;
  if (typeof QIANJI_HOST_VERSION === "undefined" && running.startsWith("0.0.0")) {
    const pkg = new URL("../../../package.json", import.meta.url);
    return String(JSON.parse(readFileSync(pkg, "utf8")).version);
  }
  return running.split(/[-+]/)[0];
}

export function hostVersionIssue(id: string, version: string, range?: HostRequirements): string | undefined {
  const { minHostVersion: min, maxHostVersion: max } = range ?? {};
  if (min === undefined && max === undefined) return;
  try {
    const host = stableHostVersion(version);
    if (min !== undefined && typeof min !== "string" || max !== undefined && typeof max !== "string") {
      return id + " 的版本要求无效，请检查插件清单";
    }
    if ((min !== undefined && compareMarketVersions(host, min) < 0) ||
      (max !== undefined && compareMarketVersions(host, max) > 0)) {
      const limits = [min && "≥ " + min, max && "≤ " + max].filter(Boolean).join("，");
      return id + " 与当前千机版本 " + host + " 不兼容，需要千机 " + limits + "。请更新插件或千机。";
    }
  } catch {
    return id + " 的版本要求或千机版本无法识别，请检查插件清单";
  }
}

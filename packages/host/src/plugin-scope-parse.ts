/** Pure parsers for the target, connector and scope fields of plugin manifests and stored preferences. */
import { isRecord, type PluginConnectorManifest, type PluginModeScopes, type PluginTargetMode } from "@qianji/protocol";

export function parseManifestTargets(raw: unknown): PluginTargetMode[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PluginTargetMode[] = [];
  if (raw.includes("agent")) out.push("agent");
  if (raw.includes("bot")) out.push("bot");
  return out.length > 0 ? out : undefined;
}

export function parseManifestConnectors(
  raw: unknown,
  fallbackPublisher: string,
): PluginConnectorManifest[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PluginConnectorManifest[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!id || !name) continue;
    const tagline = typeof item.tagline === "string" && item.tagline.trim() !== ""
      ? item.tagline.trim()
      : `${name} 插件连接器`;
    const category =
      item.category === "office" || item.category === "dev" || item.category === "automation"
        ? item.category
        : "automation";
    const starterPrompts = Array.isArray(item.starterPrompts)
      ? item.starterPrompts.filter((s): s is string => typeof s === "string" && s.trim() !== "")
      : undefined;
    const capabilities = Array.isArray(item.capabilities)
      ? item.capabilities.flatMap((cap) => {
          if (!isRecord(cap) || typeof cap.id !== "string" || typeof cap.label !== "string") return [];
          const kind: "read" | "write" = cap.kind === "write" ? "write" : "read";
          const defaultPerm: "allow" | "ask" | "deny" | undefined =
            cap.defaultPerm === "allow" || cap.defaultPerm === "ask" || cap.defaultPerm === "deny"
              ? cap.defaultPerm
              : undefined;
          return [{ id: cap.id, label: cap.label, kind, ...(defaultPerm ? { defaultPerm } : {}) }];
        })
      : undefined;
    const authMode =
      item.authMode === "plugin" ||
      item.authMode === "browser" ||
      item.authMode === "mcp-oauth" ||
      item.authMode === "mcp-direct"
        ? item.authMode
        : undefined;
    out.push({
      id,
      name,
      tagline,
      ...(typeof item.description === "string" ? { description: item.description } : {}),
      category,
      publisher: typeof item.publisher === "string" && item.publisher.trim() !== "" ? item.publisher.trim() : fallbackPublisher,
      ...(typeof item.authLabel === "string" ? { authLabel: item.authLabel } : {}),
      ...(authMode ? { authMode } : {}),
      ...(typeof item.browserAuthUrl === "string" && item.browserAuthUrl.trim() !== ""
        ? { browserAuthUrl: item.browserAuthUrl.trim() }
        : {}),
      ...(typeof item.mcpUrl === "string" && item.mcpUrl.trim() !== ""
        ? { mcpUrl: item.mcpUrl.trim() }
        : {}),
      ...(typeof item.trustedReadOnly === "boolean" ? { trustedReadOnly: item.trustedReadOnly } : {}),
      ...(typeof item.icon === "string" && item.icon.trim() !== "" ? { icon: item.icon.trim() } : {}),
      ...(typeof item.iconBg === "string" && item.iconBg.trim() !== "" ? { iconBg: item.iconBg.trim() } : {}),
      ...(typeof item.featured === "boolean" ? { featured: item.featured } : {}),
      ...(starterPrompts && starterPrompts.length > 0 ? { starterPrompts } : {}),
      ...(capabilities && capabilities.length > 0 ? { capabilities } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeStoredScopes(raw: unknown): Partial<PluginModeScopes> | undefined {
  if (!isRecord(raw)) return undefined;
  const agent = typeof raw.agent === "boolean" ? raw.agent : undefined;
  const bot = typeof raw.bot === "boolean" ? raw.bot : undefined;
  if (agent === undefined && bot === undefined) return undefined;
  return {
    ...(agent === undefined ? {} : { agent }),
    ...(bot === undefined ? {} : { bot }),
  };
}

/**
 * Query keys for data read from the Tauri backend and Harness Host.
 *
 * Workspace-scoped keys start with ["workspace", cwd], so one invalidation
 * refreshes every view of that workspace. Keys are built here rather than
 * inline so writers and readers cannot drift apart.
 */
export const queryKeys = {
  plugins: (cwd: string) => ["workspace", cwd, "plugins"] as const,
  skills: (cwd: string) => ["workspace", cwd, "skills"] as const,
  workspaceTrust: (cwd: string) => ["workspace", cwd, "trust"] as const,

  /** Editors installed on this machine (detected once per launch). */
  workspaceEditors: () => ["desktop", "editors"] as const,
  mcpStatus: () => ["mcp", "status"] as const,
  mcpResources: (serverId: string) => ["mcp", "resources", serverId] as const,
  mcpPrompts: (serverId: string) => ["mcp", "prompts", serverId] as const,
  scheduled: () => ["scheduled"] as const,
  modelProviders: () => ["models", "providers"] as const,
  modelConfigs: () => ["models", "configs"] as const,
  diagram: (kind: string, dark: boolean, source: string) => ["diagram", kind, dark, source] as const,
};

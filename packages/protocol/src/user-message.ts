/**
 * The envelope of a user message's text: an optional quoted reply and connector
 * header in front, a slash command, and a manifest of attached local files at
 * the end. The composers write it; every view that shows a message, a title or
 * an excerpt reads it through here.
 */

const ATTACHED_FILES_HEADER = "附加的本地文件：";
const ATTACHED_FILES_RE = new RegExp(`(?:^|\\r?\\n\\r?\\n)${ATTACHED_FILES_HEADER}\\r?\\n((?:- .+(?:\\r?\\n|$))+)\\s*$`);
const QUOTE_BLOCK_RE = /^((?:>[ \t]?.*(?:\r?\n|$))+)\r?\n([\s\S]*)$/;
const CONNECTOR_HEADER_RE = /^\[已关联连接器上下文:\s*([^\]]+)\]\r?\n?([\s\S]*)$/;
const SLASH_COMMAND_RE = /^\/([a-zA-Z0-9][a-zA-Z0-9:_-]*)(?:\s+([\s\S]*))?$/;

export interface AttachedFileRef {
  readonly fileName: string;
  readonly path: string;
}

/** `text` followed by the manifest of attached files, if there are any. */
export function appendAttachedFiles(text: string, files: readonly AttachedFileRef[]): string {
  const trimmed = text.trim();
  if (files.length === 0) return trimmed;
  const lines = files.map((file) => `- ${file.fileName}: ${file.path}`);
  return `${trimmed}\n\n${ATTACHED_FILES_HEADER}\n${lines.join("\n")}`.trim();
}

/** Separate the trailing attachment manifest; `text` is unchanged when it lists no file. */
export function splitAttachedFiles(content: string): { text: string; files: AttachedFileRef[] } {
  const match = ATTACHED_FILES_RE.exec(content);
  const files = (match?.[1] ?? "").split(/\r?\n/).flatMap((raw) => {
    const line = raw.trim();
    const colon = line.indexOf(": ");
    if (!line.startsWith("- ") || colon <= 2) return [];
    const fileName = line.slice(2, colon).trim();
    const path = line.slice(colon + 2).trim();
    return fileName && path ? [{ fileName, path }] : [];
  });
  if (match === null || files.length === 0) return { text: content, files: [] };
  return { text: content.slice(0, match.index).trimEnd(), files };
}

/** Separate the leading quoted reply and connector header. */
export function splitMessageHeaders(content: string): { quotedText: string | null; connectors: string[]; text: string } {
  let text = content;
  let quotedText: string | null = null;
  const quote = QUOTE_BLOCK_RE.exec(text);
  if (quote?.[1] !== undefined && quote[2] !== undefined) {
    const unquoted = quote[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^>[ \t]?/, "").trimEnd())
      .join("\n")
      .trim();
    if (unquoted !== "") {
      quotedText = unquoted;
      text = quote[2];
    }
  }
  let connectors: string[] = [];
  const header = CONNECTOR_HEADER_RE.exec(text);
  if (header?.[1] !== undefined && header[2] !== undefined) {
    connectors = header[1].split(/[、,，]/).map((item) => item.trim()).filter(Boolean);
    text = header[2];
  }
  return { quotedText, connectors, text };
}

/** A short label shared by the home screen, sidebar and conversation header.
 * Session catalogs collapse whitespace and can cut a manifest or quote in
 * half. Don't turn either into a title when its original boundaries are lost. */
export function sessionTitlePreview(session: { name?: string; firstMessage?: string }): string {
  let label = session.name?.trim();
  if (!label) {
    const { text, files } = splitAttachedFiles(session.firstMessage?.trim() ?? "");
    let prompt = splitMessageHeaders(text).text.trim();
    const marker = prompt.indexOf(ATTACHED_FILES_HEADER);
    if (marker >= 0) prompt = prompt.slice(0, marker).trim();
    if (/^(?:>|\[已关联连接器上下文:)/.test(prompt)) return "";
    const slash = parseSlashCommandText(prompt);
    if (slash) prompt = slash.args || slash.skillName || "/" + slash.command;
    label = prompt || files[0]?.fileName || "";
  }
  const line = (label.split(/[\r\n]/, 1)[0] ?? "").trim();
  if (!line || /^\d{4,}$/.test(line) || /(?:https?|file|ftp):\/\//i.test(line)) return "";
  if (/^(?:[a-z]:[\\/]|\\\\|\/.+\/)/i.test(line) || (!/\s/.test(line) && line.includes("\\"))) {
    const leaf = line.split(/[\\/]/).filter(Boolean).pop();
    return leaf && leaf.length < 40 && !/^\d+$/.test(leaf) ? leaf : "";
  }
  return line.replace(/\s+/g, " ");
}

export interface SlashCommandText {
  /** The command as typed, without the slash. */
  readonly command: string;
  readonly args: string;
  /** Set for `/skill:<name>`. */
  readonly skillName: string | undefined;
}

/** `text` read as a slash command, or null when it is ordinary prose. */
export function parseSlashCommandText(text: string): SlashCommandText | null {
  const match = SLASH_COMMAND_RE.exec(text.trim());
  const command = match?.[1];
  if (command === undefined) return null;
  const skillName = command.toLowerCase().startsWith("skill:") && command.length > 6 ? command.slice(6) : undefined;
  return { command, args: (match?.[2] ?? "").trim(), skillName };
}

/** What a leading slash command in a user message means to a transcript. */
export interface UserDirective {
  readonly kind: "goal" | "skill" | "command";
  /** The command as typed, without the slash. */
  readonly rawCommand: string;
  /** The skill's own name for `/skill:<name>`, otherwise the command. */
  readonly displayName: string;
  readonly args: string;
}

/** Lower-cased names of the commands that run a skill. */
export function knownSkillNames(commands?: readonly { name: string; source: string }[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const command of commands ?? []) {
    if (command.name.startsWith("skill:")) {
      const name = command.name.slice(6).trim().toLowerCase();
      if (name) names.add(name);
    } else if (command.source === "skill") {
      names.add(command.name.trim().toLowerCase());
    }
  }
  return names;
}

export function readUserDirective(text: string, knownSkills?: ReadonlySet<string>): UserDirective | null {
  const slash = parseSlashCommandText(text);
  if (slash === null) return null;
  const { command: rawCommand, args, skillName } = slash;
  if (rawCommand === "goal" && args !== "") return { kind: "goal", rawCommand, displayName: "goal", args };
  if (skillName !== undefined) return { kind: "skill", rawCommand, displayName: skillName, args };
  const kind = knownSkills?.has(rawCommand.toLowerCase()) ? "skill" : "command";
  return { kind, rawCommand, displayName: rawCommand, args };
}

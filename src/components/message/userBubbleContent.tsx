import { parseSlashCommandText, splitAttachedFiles, splitMessageHeaders } from "@qianji/protocol";
import type { ReactNode } from "react";
import { FileText, Folder, Link2, Sparkles } from "lucide-react";
import type { SlashCommand } from "../../types";

export interface ParsedAttachedFile {
  readonly fileName: string;
  readonly path: string;
  readonly ext: string;
}

export interface ParsedUserDirective {
  readonly kind: "goal" | "skill" | "command";
  readonly rawCommand: string;
  readonly displayName: string;
  readonly args: string;
}

export interface StructuredUserMessage {
  readonly quotedText: string | null;
  readonly connectors: readonly string[];
  readonly attachedFiles: readonly ParsedAttachedFile[];
  readonly directive: ParsedUserDirective | null;
  readonly bodyText: string;
}


const INLINE_MENTION_RE =
  /(^|[\s(（[【])(?:@"([^"\r\n]+)"|@([A-Za-z0-9_.\u4e00-\u9fa5~-]+(?:[\\/][A-Za-z0-9_.\u4e00-\u9fa5~-]*)+|[A-Za-z0-9_\u4e00-\u9fa5-]+\.[A-Za-z0-9]{1,8}))/g;

function extractFileExt(fileName: string): string {
  const clean = fileName.replace(/[\\/]+$/, "");
  const dot = clean.lastIndexOf(".");
  if (dot <= 0 || dot === clean.length - 1) return "";
  return clean.slice(dot + 1).toUpperCase().slice(0, 6);
}

export function buildKnownSkillSet(commands?: readonly Pick<SlashCommand, "name" | "source">[]): ReadonlySet<string> {
  const skills = new Set<string>();
  if (!commands) return skills;
  for (const cmd of commands) {
    if (cmd.name.startsWith("skill:")) {
      const slug = cmd.name.slice(6).trim().toLowerCase();
      if (slug) skills.add(slug);
    } else if (cmd.source === "skill") {
      skills.add(cmd.name.trim().toLowerCase());
    }
  }
  return skills;
}

export function parseStructuredUserMessage(
  rawContent: string,
  knownSkills?: ReadonlySet<string>,
): StructuredUserMessage {
  const attachments = splitAttachedFiles(rawContent);
  const attachedFiles = attachments.files.map((file) => ({ ...file, ext: extractFileExt(file.fileName) }));
  const { quotedText, connectors, text } = splitMessageHeaders(attachments.text);

  let directive: ParsedUserDirective | null = null;
  const slash = parseSlashCommandText(text);
  if (slash !== null) {
    const { command: rawCommand, args, skillName } = slash;
    if (rawCommand === "goal" && args !== "") {
      directive = { kind: "goal", rawCommand, displayName: "goal", args };
    } else if (skillName !== undefined) {
      directive = { kind: "skill", rawCommand, displayName: skillName, args };
    } else if (knownSkills?.has(rawCommand.toLowerCase())) {
      directive = { kind: "skill", rawCommand, displayName: rawCommand, args };
    } else {
      directive = { kind: "command", rawCommand, displayName: rawCommand, args };
    }
  }

  return {
    quotedText,
    connectors,
    attachedFiles,
    directive,
    bodyText: directive !== null ? directive.args : text,
  };
}

function mentionDisplayLabel(rawPath: string): { label: string; isDir: boolean } {
  const normalized = rawPath.replace(/\\/g, "/");
  const isDir = normalized.endsWith("/");
  const clean = normalized.replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  const leaf = parts[parts.length - 1] ?? clean;
  return { label: isDir ? `${leaf}/` : leaf, isDir };
}

export function renderTextWithFileMentions(
  text: string,
  onOpenFile?: ((path: string) => void) | null,
): ReactNode {
  if (!text.includes("@")) return text;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  INLINE_MENTION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_MENTION_RE.exec(text)) !== null) {
    const leading = match[1] ?? "";
    const refPath = (match[2] ?? match[3] ?? "").trim();
    if (!refPath) continue;
    const tokenStart = match.index + leading.length;
    if (tokenStart > cursor) {
      nodes.push(text.slice(cursor, tokenStart));
    }
    const { label, isDir } = mentionDisplayLabel(refPath);
    const key = `mention-${tokenStart}-${refPath}`;
    if (!isDir && onOpenFile) {
      nodes.push(
        <button
          key={key}
          type="button"
          className="qj-mention-pill is-clickable"
          title={`打开引用文件：${refPath}`}
          onClick={(event) => {
            event.stopPropagation();
            onOpenFile(refPath);
          }}
        >
          <FileText size={11} strokeWidth={1.9} aria-hidden="true" />
          <span>{label}</span>
        </button>,
      );
    } else {
      nodes.push(
        <span key={key} className="qj-mention-pill" title={refPath}>
          {isDir ? (
            <Folder size={11} strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <FileText size={11} strokeWidth={1.9} aria-hidden="true" />
          )}
          <span>{label}</span>
        </span>,
      );
    }
    cursor = match.index + match[0].length;
  }

  if (nodes.length === 0) return text;
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return <>{nodes}</>;
}

export function renderStructuredUserBubbleBody(
  structured: StructuredUserMessage,
  onOpenFile?: ((path: string) => void) | null,
): ReactNode {
  const { quotedText, connectors, directive, bodyText } = structured;

  const renderDirectiveAndBody = (): ReactNode => {
    if (directive === null) {
      return renderTextWithFileMentions(bodyText, onOpenFile);
    }
    if (directive.kind === "goal") {
      return (
        <>
          <span className="qj-cmd-pill is-goal">🎯 /goal</span>{" "}
          <span className="qj-cmd-objective">{renderTextWithFileMentions(directive.args, onOpenFile)}</span>
        </>
      );
    }
    if (directive.kind === "skill") {
      return (
        <>
          <span className="qj-cmd-pill is-skill" data-skill={directive.displayName} title={`调用技能：${directive.displayName}`}>
            <Sparkles size={11} strokeWidth={2.1} className="qj-cmd-pill-icon" aria-hidden="true" />
            <span className="qj-cmd-skill-badge">技能</span>
            <span className="qj-cmd-skill-name">{directive.displayName}</span>
          </span>
          {directive.args !== "" ? (
            <>
              {" "}
              <span className="qj-cmd-args">{renderTextWithFileMentions(directive.args, onOpenFile)}</span>
            </>
          ) : null}
        </>
      );
    }
    return (
      <>
        <span className="qj-cmd-pill">/{directive.displayName}</span>
        {directive.args !== "" ? (
          <>
            {" "}
            <span className="qj-cmd-args">{renderTextWithFileMentions(directive.args, onOpenFile)}</span>
          </>
        ) : null}
      </>
    );
  };

  const hasHeaderMeta = quotedText !== null || connectors.length > 0;
  const hasMainBody = directive !== null || bodyText.trim() !== "";

  if (!hasHeaderMeta) {
    return renderDirectiveAndBody();
  }

  return (
    <div className="qj-user-structured-body">
      {quotedText !== null && (
        <blockquote className="qj-user-quote-card">
          <span>{quotedText}</span>
        </blockquote>
      )}
      {connectors.length > 0 && (
        <div className="qj-user-connector-row" aria-label="已关联应用上下文">
          {connectors.map((name) => (
            <span key={name} className="qj-user-connector-pill">
              <Link2 size={10.5} strokeWidth={2} aria-hidden="true" />
              <span>{name}</span>
            </span>
          ))}
        </div>
      )}
      {hasMainBody && <div className="qj-user-prose-line">{renderDirectiveAndBody()}</div>}
    </div>
  );
}

export function AttachedFileChips({
  files,
  onOpenFile,
}: {
  readonly files: readonly ParsedAttachedFile[];
  readonly onOpenFile?: ((path: string) => void) | null;
}): ReactNode {
  if (files.length === 0) return null;
  return (
    <>
      {files.map((file, idx) =>
        onOpenFile ? (
          <button
            key={`${file.path}-${idx}`}
            type="button"
            className="dshc-file-attachment-chip is-clickable"
            title={`预览本地文件：${file.path}`}
            onClick={() => onOpenFile(file.path)}
          >
            <FileText size={13.5} strokeWidth={1.8} className="dshc-file-attachment-icon" aria-hidden="true" />
            <span className="dshc-file-attachment-name">{file.fileName}</span>
            {file.ext && <span className="dshc-file-attachment-ext">{file.ext}</span>}
          </button>
        ) : (
          <span key={`${file.path}-${idx}`} className="dshc-file-attachment-chip" title={file.path}>
            <FileText size={13.5} strokeWidth={1.8} className="dshc-file-attachment-icon" aria-hidden="true" />
            <span className="dshc-file-attachment-name">{file.fileName}</span>
            {file.ext && <span className="dshc-file-attachment-ext">{file.ext}</span>}
          </span>
        ),
      )}
    </>
  );
}

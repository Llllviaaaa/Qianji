import { randomUUID } from "node:crypto";
import { ErrorCode } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import type { Session } from "@qianji/session";
import type { Flow, LaunchPreview, TemplateRef } from "./shared.ts";
import { parseRecipe, projectFolder, ProjectTemplates } from "./templates.ts";

interface PendingLaunch extends LaunchPreview {
  sessionId: string;
  lastSeq: number;
  expiresAt: number;
  source?: TemplateRef;
}

function modelLabel(session: Session) {
  const model = session.state().model;
  return model ? model.provider + " / " + model.model : "";
}

/** A short-lived preview is data only and is never resumed from disk. */
export class LaunchBook {
  private readonly pending = new Map<string, PendingLaunch>();

  constructor(private readonly dataDir: string) {}

  forget(sessionId: string) {
    for (const launch of this.pending.values()) if (launch.sessionId === sessionId) this.pending.delete(launch.key);
  }

  preview(session: Session, revision: string | null, params: Record<string, unknown>): LaunchPreview {
    const project = projectFolder(session.header.cwd);
    const source = params.source === undefined ? undefined : new ProjectTemplates(this.dataDir, project).match(params.source);
    const preview: LaunchPreview = {
      key: randomUUID(), recipe: parseRecipe(params.template), project, model: modelLabel(session), revision,
      ...(source ? { sourceName: source.title } : {}),
    };
    const now = Date.now();
    for (const item of this.pending.values()) if (item.expiresAt <= now) this.pending.delete(item.key);
    const first = this.pending.keys().next().value;
    if (this.pending.size >= 128 && first) this.pending.delete(first);
    this.pending.set(preview.key, {
      ...structuredClone(preview), sessionId: session.id, lastSeq: session.lastSeq, expiresAt: now + 10 * 60_000,
      ...(source ? { source: { id: source.id, revision: source.revision } } : {}),
    });
    return preview;
  }

  confirm(session: Session, params: Record<string, unknown>): Flow {
    if (params.confirmed !== true || typeof params.previewKey !== "string" || params.template !== undefined) {
      throw new RpcError(ErrorCode.InvalidParams, "请先预览并确认工作流。");
    }
    const plan = this.pending.get(params.previewKey);
    if (!plan || plan.sessionId !== session.id) throw new RpcError(ErrorCode.InvalidParams, "请在当前会话重新预览。");
    this.pending.delete(plan.key);
    if (plan.expiresAt <= Date.now() || plan.revision !== params.revision || plan.lastSeq !== session.lastSeq ||
      plan.project !== projectFolder(session.header.cwd) || plan.model !== modelLabel(session)) {
      throw new RpcError(ErrorCode.InvalidParams, "预览已过期或会话发生变化，请重新预览。");
    }
    if (plan.source) new ProjectTemplates(this.dataDir, plan.project).match(plan.source);
    return {
      ...plan.recipe, id: randomUUID(), revision: randomUUID(), attempts: [],
      reviewOnly: plan.recipe.path !== "change", ...(plan.sourceName ? { sourceName: plan.sourceName } : {}),
    };
  }
}

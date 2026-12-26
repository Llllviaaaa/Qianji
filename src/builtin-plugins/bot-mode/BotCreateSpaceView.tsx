import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { formatFeedRelativeTime } from "@qianji/protocol";
import { ArrowUp, ArrowUpRight, Menu, Trash2 } from "lucide-react";
import { openBotModal, patchBotUi, useBotController, useBotSnapshot } from "./botStore";

export function BotCreateSpaceView({
  ctx,
}: {
  readonly ctx?: Context;
  readonly cwd: string;
}): ReactElement {
  const [creating, setCreating] = useState(false);
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const [spaceDraft, setSpaceDraft] = useState("");
  const [managing, setManaging] = useState(false);

  const handleSubmit = async () => {
    const trimmed = spaceDraft.trim();
    if (creating || !trimmed) return;
    setCreating(true);
    try {
      const created = await ctrl.createSpace(trimmed);
      if (created) {
        setSpaceDraft("");
        patchBotUi({ activeSpace: created, libSection: "spaces" });
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="qj-animate-page-in qj-muse-split-shell">
      <div className="qj-muse-split-chat">
        <header className="qj-muse-float-topbar" data-tauri-drag-region="">
          <div className="qj-bot-topbar-left">
            <button
              type="button"
              className="qj-muse-pill-btn"
              onClick={() => patchBotUi({ activeView: "chat" })}
            >
              <Menu size={15} strokeWidth={1.85} />
              <span>聊天</span>
            </button>
          </div>

        </header>

        <div className="qj-muse-split-chat-body">
          <div className="qj-muse-split-guide">
            输入一个主题，我会在分身工作区创建本地 Markdown 文档。你可以用它记录项目进展、收藏资料或整理笔记。
          </div>
        </div>

        <footer className="qj-bot-docked-footer">
          <form className="qj-muse-pill-composer" onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}>
            <div className="qj-muse-composer-row">
              <input
                id="muse-msg-input"
                aria-label="空间主题"
                className="qj-sanctuary-composer-input"
                placeholder="我想创建一个空间，关于 "
                value={spaceDraft}
                disabled={creating}
                onChange={(event) => setSpaceDraft(event.target.value)}
              />
              <button type="submit" className="qj-muse-send-circle active"
                disabled={creating || !spaceDraft.trim()} aria-label={creating ? "创建中" : "创建空间"}>
                <ArrowUp size={16} />
              </button>
            </div>
          </form>
        </footer>
      </div>

      <main className="qj-muse-split-canvas">
        <div className="qj-muse-canvas-head">
          <h1 className="qj-muse-doc-title">空间</h1>
          {snapshot.spaces.length > 0 && (
            <button
              type="button"
              className="qj-soft-btn qj-sheet-pill-xs"
              onClick={() => setManaging((v) => !v)}
            >
              {managing ? "完成" : "管理"}
            </button>
          )}
        </div>

        {snapshot.spaces.length === 0 ? (
          <div className="qj-muse-doc-empty">在左侧输入一句话即可生成你的第一个专属空间</div>
        ) : (
          <div className="qj-sanctuary-bento-grid">
            {snapshot.spaces.map((sp) => (
              <div
                key={sp.id}
                onClick={() => {
                  if (managing) return;
                  patchBotUi({ activeSpace: sp });
                  openBotModal("space-detail");
                }}
                className={`qj-soft-card qj-sanctuary-space-card${managing ? " managing" : ""}`}
              >
                <div className="qj-sanctuary-space-meta">
                  <span>常驻空间</span>
                  <div className="qj-sanctuary-space-right">
                    <span>{formatFeedRelativeTime(sp.updatedAt, "时间未知")}</span>
                    {managing && (
                      <button
                        type="button"
                        className="qj-sanctuary-micro-btn danger"
                        title="删除空间"
                        aria-label="删除空间"
                        onClick={(e) => {
                          e.stopPropagation();
                          void ctrl.deleteSpace(sp.id);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="qj-sanctuary-idea-title">{sp.title}</div>
                <div className="qj-sanctuary-idea-desc">{sp.description}</div>
                <div className="qj-sanctuary-space-foot">
                  <span className="qj-sanctuary-space-metric">{sp.metricBadge}</span>
                  <span className="qj-sanctuary-space-link">
                    <span>打开</span>
                    <ArrowUpRight size={13} />
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

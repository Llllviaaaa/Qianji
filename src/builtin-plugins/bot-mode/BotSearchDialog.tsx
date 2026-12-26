import { featuresOf } from "./botFeatures";
import { botDataStore, revealCurrentBotChats } from "./botUiAtoms";
/**
 * 1:1 Meta Muse Search Modal (`Ctrl+K`) for Qianji Bot Mode.
 */
import { useEffect, useEffectEvent, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { MessageCircle, Search, Users } from "lucide-react";
import { useBotRpcService, useSessionHandle } from "@qianji/client";
import { useBotRoster } from "./botRoster";
import { stripBotThinking } from "./BotChatThreadWidgets";
import { formatFeedRelativeTime, type BotGroupSearchHit, type BotSpaceSummary } from "@qianji/protocol";
import { openGroup, useBotGroups } from "./botGroups";
import { patchBotUi, toBotSessionFile, useBotSnapshot } from "./botStore";

interface RemoteHit {
  readonly sessionId: string;
  readonly name: string;
  readonly snippet: string;
}

interface SearchHit {
  readonly id: string;
  readonly group?: boolean;
  readonly title: string;
  readonly snippet: string;
  readonly meta: string;
  readonly onSelect: () => void;
}

export function openBotSpaceHit(space: BotSpaceSummary) {
  if (!featuresOf(botDataStore.get()).spaces) return;
  patchBotUi({ modal: "space-detail", activeView: "library", libSection: "spaces", activeSpace: space });
}

export function distinctRemoteHits(query: string, result: { query: string; hits: RemoteHit[] } | null, localIds: string[]) {
  const seen = new Set(localIds);
  if (result?.query !== query.trim()) return [];
  return result.hits.filter((hit) => {
    if (seen.has("session-" + hit.sessionId)) return false;
    seen.add("session-" + hit.sessionId);
    return true;
  });
}

const folderKey = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export function BotSearchDialog({
  ctx,
  onClose,
}: {
  readonly ctx?: Context;
  readonly onClose: () => void;
}): ReactElement {
  const snapshot = useBotSnapshot();
  const roster = useBotRoster() ?? [];
  const botRpcService = useBotRpcService(ctx);
  const { snapshot: mainChatSnap } = useSessionHandle(
    snapshot.mainSessionId ? toBotSessionFile(snapshot.mainSessionId) : null,
    snapshot.botCwd
      ? { harness: "bot", isolated: false, autoStart: true, cwd: snapshot.botCwd, permissionMode: "full-access", agentMode: "agent" }
      : { harness: "bot", isolated: false, autoStart: false, permissionMode: "full-access", agentMode: "agent" },
    ctx,
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [remote, setRemote] = useState<{ query: string; hits: RemoteHit[]; error?: boolean } | null>(null);
  const [inGroups, setInGroups] = useState<{ query: string; hits: BotGroupSearchHit[]; chats: string[] } | null>(null);
  const groups = useBotGroups() ?? [];
  const [attempt, setAttempt] = useState(0);

  /** The Host searches the chats of every Bot; only this one's can be opened here. */
  const ownSession = useEffectEvent((id: string, cwd: string) =>
    id === snapshot.mainSessionId || snapshot.sideThreads.some((t) => t.sessionId === id) ||
    roster.length < 2 || folderKey(cwd) === folderKey(snapshot.botCwd));

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2 || !botRpcService) {
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      // Groups first: their chats are left out of the session hits. A Host without groups finds none.
      const grouped = botRpcService.call("bot.group.search", { query: q, limit: 6 })
        .then((res) => ({ hits: Array.isArray(res?.hits) ? res.hits : [], chats: Array.isArray(res?.chats) ? res.chats : [] }))
        .catch(() => ({ hits: [], chats: [] }));
      void grouped.then((res) => { if (!cancelled) setInGroups({ query: q, ...res }); });
      void botRpcService
        .call("session.search", { query: q, limit: 30 })
        .then(async (res) => {
          const hidden = new Set((await grouped).chats);
          if (cancelled) return;
          if (!Array.isArray(res?.hits)) throw new Error("无效的会话搜索结果");
          setRemote({
            query: q,
            hits: res.hits.filter((h) => !hidden.has(h.session.id) && ownSession(h.session.id, h.session.cwd)).slice(0, 6).map((h) => ({
              sessionId: h.session.id,
              name: h.session.title || h.session.firstMessage || "Bot 会话",
              snippet: h.snippet,
            })),
          });
        })
        .catch(() => {
          if (!cancelled) setRemote({ query: q, hits: [], error: true });
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, botRpcService, attempt]);

  const q = searchQuery.trim().toLowerCase();
  const response = remote?.query === searchQuery.trim() ? remote : null;
  const failed = q.length >= 2 && (!botRpcService || response?.error);
  const loading = q.length >= 2 && !!botRpcService && !response;
  const hits: SearchHit[] = [];

  const mainMessages = mainChatSnap?.messages ?? [];
  const mainLastText = [...mainMessages]
    .reverse()
    .map((m) => stripBotThinking(m.content).trim())
    .find((t) => t !== "" && (q === "" || t.toLowerCase().includes(q)));
  if (mainLastText !== undefined) {
    hits.push({
      id: "session-" + snapshot.mainSessionId,
      title: "主聊天",
      snippet: mainLastText.slice(0, 120),
      meta: "主聊天",
      onSelect: () => patchBotUi({ modal: null, activeView: "chat", activeSessionId: null }),
    });
  }

  for (const st of snapshot.sideThreads) {
    const preview = stripBotThinking(st.snippet ?? "").trim();
    if (q === "" || st.title.toLowerCase().includes(q) || preview.toLowerCase().includes(q)) {
      hits.push({
        id: "session-" + st.sessionId,
        title: st.title,
        snippet: preview || "独立旁聊会话",
        meta: new Date(st.updatedAt).toLocaleDateString("zh-CN"),
        onSelect: () => {
          revealCurrentBotChats();
          patchBotUi({ modal: null, activeView: "chat", activeSessionId: st.sessionId });
        },
      });
    }
  }

  const groupHits = q.length >= 2 && inGroups?.query === searchQuery.trim() ? inGroups.hits : [];
  for (const g of groups) {
    if (q === "" ? g.snippet === undefined : !g.name.toLowerCase().includes(q) || groupHits.some((h) => h.groupId === g.id)) continue;
    hits.push({
      id: `group-${g.id}`,
      group: true,
      title: g.name,
      snippet: g.snippet ?? "群组",
      meta: "群组",
      onSelect: () => openGroup(g.id),
    });
  }
  for (const h of groupHits) {
    hits.push({
      id: `group-${h.groupId}-${h.messageId}`,
      group: true,
      title: h.groupName,
      snippet: `${h.name}：${h.snippet}`,
      meta: new Date(h.at).toLocaleDateString("zh-CN"),
      onSelect: () => openGroup(h.groupId, h.messageId),
    });
  }

  for (const sp of snapshot.spaces) {
    if (q === "" || sp.title.toLowerCase().includes(q) || sp.description.toLowerCase().includes(q)) {
      hits.push({
        id: `space-${sp.id}`,
        title: sp.title,
        snippet: sp.description,
        meta: formatFeedRelativeTime(sp.updatedAt, "时间未知"),
        onSelect: () => openBotSpaceHit(sp),
      });
    }
  }

  for (const g of snapshot.goals) {
    if (q === "" || g.title.toLowerCase().includes(q) || g.summary.toLowerCase().includes(q)) {
      hits.push({
        id: `goal-${g.id}`,
        title: g.title,
        snippet: g.summary,
        meta: g.category,
        onSelect: () => patchBotUi({ modal: null, activeView: "goals", activeGoalId: g.id, activeGoalFocusSubGoal: false }),
      });
    }
  }

  for (const doc of snapshot.documents) {
    if (q === "" || doc.name.toLowerCase().includes(q) || doc.content.toLowerCase().includes(q)) {
      hits.push({
        id: `doc-${doc.id}`,
        title: doc.name,
        snippet: doc.content.slice(0, 120),
        meta: doc.updatedLabel,
        onSelect: () => patchBotUi({ modal: "doc-preview", activeDoc: doc }),
      });
    }
  }

  if (q.length >= 2) {
    for (const rh of distinctRemoteHits(searchQuery, remote, hits.map((hit) => hit.id))) {
      const isMain = rh.sessionId === snapshot.mainSessionId;
      hits.push({
        id: "session-" + rh.sessionId,
        title: isMain ? "主聊天" : rh.name,
        snippet: rh.snippet,
        meta: "Bot 会话",
        onSelect: () => {
          if (!isMain) revealCurrentBotChats();
          patchBotUi({ modal: null, activeView: "chat", activeSessionId: isMain ? null : rh.sessionId });
        },
      });
    }
  }

  return (
    <div className="qj-bot-modal-backdrop" onClick={onClose}>
      <div className="qj-bot-dialog qj-muse-search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="qj-muse-search-input-bar">
          <Search size={17} strokeWidth={1.85} />
          <input
            autoFocus
            type="text"
            value={searchQuery}
            onChange={(e) => { setRemote(null); setSearchQuery(e.target.value); }}
            placeholder="搜索"
            aria-label="搜索分身内容"
          />
        </div>

        <div className="qj-muse-search-body">
          <div className="qj-muse-search-section-label">{q === "" ? "最近访问" : "结果"}</div>
          {loading && <div role="status" className="qj-muse-search-section-label">正在搜索会话…</div>}
          {failed && (
            <div role="alert" className="qj-muse-search-section-label">
              会话搜索失败，仅显示本地结果。
              <button type="button" className="qj-bset-text-link" onClick={() => {
                setRemote(null);
                setAttempt((value) => value + 1);
              }}>重试</button>
            </div>
          )}
          {!failed && !loading && hits.length === 0 ? (
            <div className="qj-muse-search-empty">
              {q === "" ? "暂无最近访问记录" : "未找到匹配内容"}
            </div>
          ) : (
            hits.map((it) => (
              <button key={it.id} type="button" className="qj-muse-search-hit" onClick={it.onSelect}>
                <span className="qj-muse-search-hit-icon">
                  {it.group ? <Users size={15} strokeWidth={1.8} /> : <MessageCircle size={15} strokeWidth={1.8} />}
                </span>
                <span className="qj-muse-search-hit-copy">
                  <span className="qj-muse-search-hit-title">{it.title}</span>
                  <span className="qj-muse-search-hit-sub">
                    {it.snippet} · {it.meta}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

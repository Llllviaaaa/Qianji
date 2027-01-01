import { useState } from "react";
import { useWorkbenchLayoutStore } from "../store/workbenchLayoutStore";
import { MessageSquare } from "lucide-react";
import { sameLocalPath } from "@qianji/protocol";
import { useAppStore } from "../store";
import { SideChatPanel } from "./SideChatPanel";

interface SideChatTabProps {
  /** Active session file of the conversation on screen. */
  sessionFile: string;
  /** Workspace path fallback before the session list refreshes. */
  fallbackCwd?: string;
  tabId: string;
  visible: boolean;
}

/** The right sidebar's Side Chat tab: one side chat of the conversation on screen per tab. */
export function SideChatTab(props: SideChatTabProps) {
  // A hidden chat still owns its isolated Host session. Switching a main thread
  // must neither start a new fork nor tear down the previous thread's draft.
  const [parents, setParents] = useState<SideChatTabProps[]>([]);
  const open = useWorkbenchLayoutStore(state => state.openPanes.includes("side-chat"));
  const known = parents.some(item => item.tabId === props.tabId);
  if (props.visible && props.sessionFile && !known) setParents([...parents, props]);
  if (!open && !props.visible && known) setParents(parents.filter(item => item.tabId !== props.tabId));
  return <>
    {props.visible && !props.sessionFile && <SideChatForThread {...props} />}
    {parents.map(item => <SideChatForThread key={item.tabId} {...item}
      visible={props.visible && item.tabId === props.tabId} />)}
  </>;
}

function SideChatForThread({ sessionFile, fallbackCwd = "", tabId, visible }: SideChatTabProps) {
  const parentModel = useAppStore((state) => state.model);
  const parentThinkingLevel = useAppStore((state) => state.thinkingLevel);
  const parentMessageCount = useAppStore((state) => state.sessionFile === sessionFile ? state.messages.length : 0);
  const parentIsStreaming = useAppStore((state) => state.isStreaming);
  const cwd = useAppStore((state) => state.sessions.find((session) => sameLocalPath(session.file, sessionFile))?.cwd
    ?? (state.sessionFile !== null && sameLocalPath(state.sessionFile, sessionFile) ? state.cwd : undefined))
    || fallbackCwd;

  if (!sessionFile || !cwd) {
    return (
      <section className="side-chat-pane" aria-label="侧边聊天" hidden={!visible}>
        <div className="side-chat-messages">
          <div className="side-chat-state side-chat-empty-state">
            <MessageSquare size={22} strokeWidth={1.45} />
            <strong>侧边对话</strong>
            <span>先在左侧开始一个对话任务，即可在此针对当前上下文独立提问。</span>
            <small>侧边对话不会修改或污染主对话记录。</small>
          </div>
        </div>
      </section>
    );
  }
  return (
    <SideChatPanel
      chatId={tabId}
      cwd={cwd}
      parentSessionFile={sessionFile}
      parentModel={parentModel}
      parentThinkingLevel={parentThinkingLevel}
      parentMessageCount={parentMessageCount}
      parentIsStreaming={parentIsStreaming}
      hidden={!visible}
    />
  );
}

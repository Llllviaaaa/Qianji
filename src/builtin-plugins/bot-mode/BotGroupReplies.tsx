import { useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Button, Dialog, Input, Select } from "@qianji/client-primitives";
import type { BotGroupMessage } from "@qianji/protocol";
import { botGroupFocusStore } from "./botGroups";
import { replyAuthors } from "./botReplyAuthors";

type Props = { readonly messages: readonly BotGroupMessage[]; readonly memberIds: readonly string[] };
const PAGE_SIZE = 20;

/** Only kept replies from this room. Departed members still own their earlier work. */
function ReplySearch({ messages, memberIds, close }: Props & { readonly close: () => void }) {
  const [query, setQuery] = useState("");
  const [author, setAuthor] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { replies, options, labelFor } = useMemo(() => {
    const replies = messages.filter(m => m.from !== "user" && m.from !== "system" && !m.failed).reverse();
    return { replies, ...replyAuthors(replies, memberIds) };
  }, [messages, memberIds]);
  const term = query.trim().toLowerCase();
  const hits = useMemo(() => replies.flatMap(message => {
    if (author && message.from !== author) return [];
    const index = term ? message.text.toLowerCase().indexOf(term) : 0;
    return index < 0 ? [] : [{ message, index }];
  }), [replies, author, term]);

  return (
    <Dialog open title="查找群内回复" description="只查本群保留的成功回复，选择一条即可回到原消息。"
      className="qj-bot-form-dialog" onOpenChange={open => { if (!open) close(); }}>
      <div className="qj-bot-reply-filters">
        <Input autoFocus aria-label="回复关键词" placeholder="搜索工单号或关键词" value={query}
          onChange={e => { setQuery(e.target.value); setLimit(PAGE_SIZE); }} />
        <Select aria-label="筛选回复人" value={author} options={options}
          onValueChange={value => { setAuthor(value); setLimit(PAGE_SIZE); }} />
      </div>
      <p className="qj-bot-reply-meta" role="status">
        {hits.length ? `共 ${hits.length} 条回复，最新在前` : replies.length ? "没有匹配的回复，试试其他关键词或回复人。" : "本群还没有成功的回复。"}
      </p>
      <div className="qj-bot-reply-results" key={JSON.stringify([author, term])}>
        {hits.slice(0, limit).map(({ message, index }) => {
          const start = Math.max(0, index - 24);
          const end = start + 120;
          return (
            <button key={message.id} type="button" className="qj-bot-reply-hit"
              onClick={() => { close(); botGroupFocusStore.set(message.id); }}>
              <span className="qj-bot-reply-meta">{labelFor(message)} · {new Date(message.at).toLocaleString("zh-CN")}</span>
              <span>{start > 0 && "…"}{message.text.slice(start, end)}{message.text.length > end && "…"}</span>
            </button>
          );
        })}
        {hits.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + PAGE_SIZE)}>显示更早的回复</Button>}
      </div>
    </Dialog>
  );
}

export function BotGroupReplies({ messages, memberIds }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={trigger} type="button" className="qj-chan-action" aria-label="查找群内回复" title="查找群内回复"
        aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Search size={15} />
      </button>
      {open && <ReplySearch messages={messages} memberIds={memberIds} close={() => {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }} />}
    </>
  );
}

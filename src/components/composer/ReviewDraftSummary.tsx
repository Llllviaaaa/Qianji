import { useState } from "react";
import { formatDraftCommentsPrompt } from "@qianji/protocol";
import { ChevronDown } from "lucide-react";
import { selectDraftCommentsForCwd, useWorkbenchLayoutStore } from "../../store/workbenchLayoutStore";

export function focusDraft(input: HTMLTextAreaElement, end: number) {
  const summary = input.parentElement?.querySelector<HTMLButtonElement>(".qj-review-draft");
  if (summary) {
    summary.focus();
    return;
  }
  input.focus();
  input.setSelectionRange(end, end);
}

interface Props {
  cwd: string;
  text: string;
  edit: () => void;
}

/** Collapse only an intact, single review prefill. Never conceal the user's own text or mixed drafts. */
export function ReviewDraftSummary({ cwd, text, edit }: Props) {
  const notes = useWorkbenchLayoutStore(state => selectDraftCommentsForCwd(state, cwd));
  if (notes.length !== 1 || !text || formatDraftCommentsPrompt(notes) !== text) return null;
  const { file, line, side, body } = notes[0];
  return <Summary key={text} title={`${file} · ${side === "old" ? "旧版" : ""}第 ${line} 行`} body={body} edit={edit} />;
}

function Summary({ title, body, edit }: { title: string; body: string; edit: () => void }) {
  const [expanded, expand] = useState(false);
  if (expanded) return null;
  return (
    <button type="button" className="qj-review-draft" aria-label={`展开完整批注并编辑，${title}，${body}`}
      title={`${title}\n${body}\n展开查看引用的代码和完整指令`}
      onClick={event => {
        event.stopPropagation();
        expand(true);
        window.requestAnimationFrame(edit);
      }}>
      <span dir="auto">{title}</span><ChevronDown size={16} />
      <span dir="auto">{body}</span>
    </button>
  );
}

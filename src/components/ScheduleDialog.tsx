import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ScheduledTask } from "../types";

function Modal({ title, dismiss, children }: { title: string; dismiss: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      data-contain-focus="true" data-escape-layer
      className="schedule-dialog"
      aria-label={title}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); dismiss(); }}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      {children}
    </dialog>
  );
}

interface ScheduleDialogProps {
  draft: ScheduledTask;
  saving: boolean;
  close: () => void;
  children: (dismiss: () => void) => ReactNode;
}

export function ScheduleDialog({ draft, saving, close, children }: ScheduleDialogProps) {
  const [initial] = useState(draft);
  const [confirming, setConfirming] = useState(false);
  const dismiss = () => {
    if (saving) return;
    if (JSON.stringify(initial) === JSON.stringify(draft)) close();
    else setConfirming(true);
  };
  return (
    <Modal title={draft.id ? "编辑计划任务" : "新建计划任务"} dismiss={dismiss}>
      {children(dismiss)}
      {confirming && (
        <Modal title="放弃未保存的修改？" dismiss={() => setConfirming(false)}>
          <section className="schedule-editor">
            <header><strong>放弃未保存的修改？</strong></header>
            <footer>
              <button type="button" className="secondary-button" onClick={() => setConfirming(false)}>继续编辑</button>
              <button type="button" className="primary-button" onClick={close}>放弃修改</button>
            </footer>
          </section>
        </Modal>
      )}
    </Modal>
  );
}

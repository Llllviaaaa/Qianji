import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface MenuProps {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  active?: boolean;
}

/** Keep slot children mounted so a dialog launched from the menu survives dismissal. */
export function WorkbenchMenu({ label, trigger, children, className, active }: MenuProps) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const button = anchor.current;
    const menu = panel.current;
    if (!open || !button || !menu) return;
    menu.showPopover?.();
    const target = button.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const scale = box.width / menu.offsetWidth || 1;
    const left = Math.max(6, Math.min(target.right - box.width, innerWidth - box.width - 6));
    menu.style.left = `${left / scale}px`;
    menu.style.top = `${(target.bottom + 5) / scale}px`;
    menu.style.maxHeight = `${Math.max(48, innerHeight - target.bottom - 12) / scale}px`;
    const dismiss = () => setOpen(false);
    const outside = (e: Event) => {
      if (e.target instanceof Node && !menu.contains(e.target) && !button.contains(e.target)) dismiss();
    };
    const keys = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
        button.focus({ preventScroll: true });
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
        const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
        const index = items.findIndex(item => item === document.activeElement);
        const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
          : (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        e.preventDefault();
        items[next]?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", keys, true);
    window.addEventListener("resize", dismiss);
    menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    return () => {
      menu.hidePopover?.();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", keys, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);

  return <>
    <button ref={anchor} className={className} aria-expanded={open} aria-controls={id}
      data-active={active || undefined} type="button" title={label} aria-label={label}
      onClick={() => setOpen(!open)}
      onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); } }}>
      {trigger}
    </button>
    <div ref={panel} id={id} className="qj-workbench-menu" popover="manual" role="group"
      aria-label={label} hidden={!open} onClick={e => {
        if (e.target instanceof Element && e.currentTarget.contains(e.target) && e.target.closest("button")) {
          setOpen(false);
          if (e.currentTarget.contains(document.activeElement)) anchor.current?.focus({ preventScroll: true });
        }
      }}>
      {children}
    </div>
  </>;
}

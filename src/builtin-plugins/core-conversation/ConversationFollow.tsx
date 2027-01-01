import { useCallback, useLayoutEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import { ArrowDown } from "lucide-react";
import { useLocaleState, type UiMessage } from "@qianji/client";

interface ConversationFollowProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  messages: readonly UiMessage[];
  isStreaming: boolean;
}

const BOTTOM_TOLERANCE = 4;

// Keep scroll state local. Scrolling must not re-render the transcript, composer
// or approval dock, and a lagging stream frame must never undo a scroll up.
export function ConversationFollow({ scrollRef, messages, isStreaming }: ConversationFollowProps): ReactNode {
  const [away, setAway] = useState(false);
  const english = useLocaleState()?.locale === "en";
  const pinned = useRef(true);
  const followedTop = useRef(0);
  const userId = messages.findLast((message) => message.role === "user")?.id;
  const hasMessages = messages.length > 0;

  const scrollToLatest = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    pinned.current = true;
    element.scrollTop = element.scrollHeight;
    followedTop.current = element.scrollTop;
    setAway(false);
  }, [scrollRef]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    pinned.current = true;
    scroller.scrollTop = scroller.scrollHeight;
    followedTop.current = scroller.scrollTop;
    const gap = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const onScroll = () => {
      // A bottom scroll can be delivered after another line wraps, before the
      // resize observer runs. A growing gap alone isn't an upward scroll.
      const atBottom = gap() <= BOTTOM_TOLERANCE;
      if (pinned.current && !atBottom && scroller.scrollTop >= followedTop.current) {
        scrollToLatest();
        return;
      }
      pinned.current = atBottom;
      if (atBottom) followedTop.current = scroller.scrollTop;
      setAway(!atBottom);
    };
    const onResize = () => {
      if (pinned.current) {
        if (gap() > 0) scroller.scrollTop = scroller.scrollHeight;
        followedTop.current = scroller.scrollTop;
        setAway(false);
      } else {
        onScroll();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY >= 0 || scroller.scrollTop <= 0) return;
      // Scrolling an expanded tool result must not suspend the outer stream.
      let parent = event.target instanceof Element ? event.target : null;
      while (parent && parent !== scroller) {
        if (parent.scrollTop > 0) return;
        parent = parent.parentElement;
      }
      pinned.current = false;
    };
    let expansionFrame: number | null = null;
    const onExpand = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest('.conversation-turn button[aria-expanded="false"]');
      if (!button) return;
      // A reader opening a long prompt or a process wants its beginning.
      // Preserve that anchor even if Chromium already adjusted scrollTop.
      const anchor = button.closest(".dshc-user-row") ?? button;
      const top = Math.max(anchor.getBoundingClientRect().top, scroller.getBoundingClientRect().top);
      pinned.current = false;
      if (expansionFrame !== null) window.cancelAnimationFrame(expansionFrame);
      expansionFrame = window.requestAnimationFrame(() => {
        expansionFrame = null;
        if (!scroller.contains(anchor)) return;
        scroller.scrollTop += anchor.getBoundingClientRect().top - top;
        onScroll();
      });
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", onWheel, { passive: true });
    scroller.addEventListener("click", onExpand, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    observer?.observe(scroller);
    if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild);
    return () => {
      observer?.disconnect();
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("click", onExpand, true);
      if (expansionFrame !== null) window.cancelAnimationFrame(expansionFrame);
    };
  }, [hasMessages, scrollRef, scrollToLatest, userId]);

  if (!away || !hasMessages) return null;
  return (
    <div className="conversation-jump-anchor">
      <button className="conversation-jump-latest" type="button" onClick={scrollToLatest}>
        <ArrowDown size={14} aria-hidden="true" />
        {isStreaming ? (english ? "Latest reply" : "最新回复") : (english ? "Back to bottom" : "回到底部")}
      </button>
    </div>
  );
}

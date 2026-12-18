import { createContext, useContext, useLayoutEffect } from "react";

// Only the input in this composer owns the lookup. A second pane with the
// same session can have a different caret position and its own suggestions.
export const MentionPendingContext = createContext<((pending: boolean) => void) | null>(null);

export function useMentionPending(pending: boolean): void {
  const notify = useContext(MentionPendingContext);
  useLayoutEffect(() => {
    if (!pending || !notify) return;
    notify(true);
    return () => notify(false);
  }, [notify, pending]);
}

import { useCallback, useLayoutEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useWorkbenchStore, type WorkbenchState } from "../../store/workbenchStore";

// Each session owns a distinct set of file actions, including the initial draft.
// Keep small, transient view state with that lifetime, never in localStorage.
type Owner = WorkbenchState["parkFiles"];
const values = new WeakMap<Owner, Map<string, unknown>>();

export function forgetPreviewHistory(owner: Owner) {
  const saved = values.get(owner);
  for (const key of ["preview:input", "preview:history", "preview:index", "preview:previousUrl"]) saved?.delete(key);
}

function readValue<T>(owner: Owner, key: string, fallback: T): T {
  const saved = values.get(owner);
  return saved?.has(key) ? saved.get(key) as T : fallback;
}

/** For UI that unmounts when switching sessions, including unsent line comments. */
export function usePaneValue<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const owner = useWorkbenchStore(state => state.parkFiles);
  const [cell, setCell] = useState(() => ({ owner, key, value: readValue(owner, key, initial) }));
  if (cell.owner !== owner || cell.key !== key) {
    setCell({ owner, key, value: readValue(owner, key, initial) });
  }
  useLayoutEffect(() => {
    const saved = values.get(cell.owner) ?? new Map<string, unknown>();
    saved.set(cell.key, cell.value);
    values.set(cell.owner, saved);
  }, [cell]);
  const setValue = useCallback<Dispatch<SetStateAction<T>>>(update => setCell(prev => {
    if (prev.owner !== owner || prev.key !== key) return prev;
    const next = typeof update === "function" ? (update as (v: T) => T)(prev.value) : update;
    return Object.is(next, prev.value) ? prev : { owner, key, value: next };
  }), [owner, key]);
  return [cell.value, setValue];
}

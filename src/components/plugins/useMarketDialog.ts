import { useLayoutEffect, useRef } from "react";

/** Native dialogs keep Tab focus inside the topmost market sheet, including nested previews. */
export function useMarketDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return ref;
}

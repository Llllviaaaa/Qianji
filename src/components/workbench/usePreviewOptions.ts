import { useEffect } from "react";
import { useWorkbenchStore } from "../../store/workbenchStore";
import { forgetPreviewHistory } from "./usePaneValue";

export function usePreviewOptions(
  cwd: string, activeUrl: string, refreshOnSave: boolean, rememberPage: boolean,
  setReloadNonce: (next: (value: number) => number) => void, clear: () => void,
) {
  const scope = useWorkbenchStore(state => state.sessionScope);
  useEffect(() => {
    if (!refreshOnSave || !activeUrl || !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(activeUrl)) return;
    const refresh = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail === cwd) setReloadNonce(value => value + 1);
    };
    window.addEventListener("qj:local-preview-saved", refresh);
    return () => window.removeEventListener("qj:local-preview-saved", refresh);
  }, [activeUrl, cwd, refreshOnSave, setReloadNonce]);

  useEffect(() => {
    if (rememberPage) return;
    return useWorkbenchStore.subscribe((next, prev) => {
      if (next.sessionScope !== scope || prev.sessionScope !== scope || prev.activeTab !== "preview" || !prev.rightOpen) return;
      if (next.activeTab === "preview" && next.rightOpen) return;
      forgetPreviewHistory(next.parkFiles);
      clear();
      if (next.previewUrl) next.setPreviewUrl("");
    });
  }, [rememberPage, scope, clear]);
}

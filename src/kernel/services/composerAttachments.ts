import { loadAttachmentFiles, loadAttachmentImages } from "../../lib/attachments";
import { describeError } from "../../lib/errors";
import { isTauriDesktop } from "../../lib/tauriRuntime";
import { useAppStore } from "../../store";
import type { AttachmentPayload } from "../../types";

export type AttachmentSource =
  | { paths: readonly string[] }
  | { images: readonly File[] }
  | "picker";

/** Keep successful attachments and explain partial failures in one notification. */
export async function readComposerAttachments(source: AttachmentSource): Promise<AttachmentPayload[]> {
  const errors: string[] = [];
  const onError = (reason: unknown) => errors.push(describeError(reason));
  if (source === "picker") {
    if (!isTauriDesktop()) return [];
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({ multiple: true, directory: false, title: "向任务添加文件" });
      source = { paths: typeof selected === "string" ? [selected] : selected ?? [] };
    } catch (error) {
      useAppStore.getState().showToast(`打开文件选择器失败：${describeError(error)}`, "error");
      return [];
    }
  }
  const loaded = "images" in source
    ? await loadAttachmentImages(source.images, onError)
    : await loadAttachmentFiles(source.paths, onError);
  if (errors.length) {
    const store = useAppStore.getState();
    store.appendLog(`附件读取失败：${errors.join("、")}`);
    const summary = loaded.length ? `已添加 ${loaded.length} 个，${errors.length} 个附件未添加` : "无法添加附件";
    store.showToast(`${summary}：${errors[0]}`, "error");
  }
  return loaded;
}

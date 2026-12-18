/**
 * A file path's right-click menu as a system menu (`fileContextMenu.ts`), with the same rows as
 * the one `FileActionsProvider` draws in the page when there is no system menu.
 */
import type { NativeMenuEntry } from "../lib/nativeContextMenu";
import { relativeWorkspacePath, resolveWorkspacePath } from "../lib/workspaceEditors";
import { pluginNativeMenuEntries } from "./common/PluginMenuItems";
import type { FileActions } from "./WorkspaceOpeners";

export function fileMenuEntries({
  path,
  line,
  actions,
  sessionFile,
  onAddToChat,
  copy,
}: {
  readonly path: string;
  readonly line?: number;
  readonly actions: FileActions;
  readonly sessionFile: string | null;
  readonly onAddToChat?: (path: string) => void;
  readonly copy: (text: string) => void;
}): NativeMenuEntry[] {
  const { workspace, editors, preferredEditor } = actions;
  const lineLabel = line ? `（第 ${line} 行）` : "";
  const absolute = resolveWorkspacePath(workspace, path);
  const relative = relativeWorkspacePath(workspace, path);
  const others = editors.filter((editor) => editor.id !== preferredEditor?.id);
  const plugins = pluginNativeMenuEntries("file.context", {
    cwd: workspace,
    sessionFile,
    path,
    absolutePath: absolute,
    ...(line ? { line } : {}),
  });
  return [
    // The path heads the menu, as it does on the menu drawn in the page.
    { label: `${relative}${line ? `:${line}` : ""}`, disabled: true, select: () => undefined },
    { kind: "separator" },
    { label: `在应用内预览${lineLabel}`, select: () => actions.openPreview(path, line) },
    { label: "使用系统默认应用打开", select: () => actions.openWithDefaultApp(path) },
    ...(preferredEditor
      ? [{
          label: `在 ${preferredEditor.name} 中打开${preferredEditor.supportsLine ? lineLabel : ""}`,
          shortcut: "Ctrl+单击",
          select: () => actions.openInEditor(path, line, preferredEditor),
        }]
      : []),
    ...(others.length > 0
      ? [{
          kind: "submenu" as const,
          label: "用其他编辑器打开",
          items: others.map((editor) => ({ label: editor.name, select: () => actions.openInEditor(path, line, editor) })),
        }]
      : []),
    { kind: "separator" },
    { label: "在文件资源管理器中显示", select: () => actions.reveal(path) },
    ...(onAddToChat ? [{ label: "添加到聊天", select: () => onAddToChat(path) }] : []),
    { label: "复制路径", select: () => copy(absolute) },
    { label: "复制相对路径", select: () => copy(relative) },
    ...(plugins.length > 0 ? [{ kind: "separator" as const }, ...plugins] : []),
  ];
}

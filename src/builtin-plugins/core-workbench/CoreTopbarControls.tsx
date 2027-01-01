import { useState, type ReactElement } from "react";
import {
  ChevronsUpDown, Ellipsis, Folder, Keyboard, PanelBottom, PanelRight, Settings, ShieldCheck, SquareTerminal,
} from "lucide-react";
import { useFrontendService, useShortcutsState, useWorkbenchState } from "@qianji/client";
import { Dialog } from "@qianji/client-primitives";
import { SlotHost, type SlotComponentProps, type WorkbenchSlotBaseProps } from "@qianji/client-slots";
import { listAvailableWorkbenchPanes, listRegisteredBottomTabIds, useSlotRegistryVersion } from "./tilingHelpers";
import { renderWorkbenchPaneGlyph } from "./WorkbenchPaneHeader";
import { WorkbenchMenu } from "./WorkbenchMenu";

type TopbarProps = SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">;

export function CoreFilesButton({ ctx }: TopbarProps) {
  const wb = useWorkbenchState(ctx);
  const service = useFrontendService("workbenchService", ctx);
  const active = wb?.rightOpen && ["files", "editor", "code"].includes(wb.activeTab);
  return (
    <button type="button" data-wb-tab="files" className={`pid-wb-top-toggle${active ? " active" : ""}`}
      title={active ? "收起文件" : "工作区文件"} aria-label="文件" aria-pressed={active}
      onClick={() => service?.toggleTool("files")}>
      <Folder size={15} strokeWidth={1.65} /><span>文件</span>
    </button>
  );
}

export function CoreTerminalButton({ ctx }: TopbarProps) {
  const wb = useWorkbenchState(ctx);
  const service = useFrontendService("workbenchService", ctx);
  const active = wb?.rightOpen && wb.activeTab === "terminal";
  return (
    <button type="button" data-wb-tab="terminal" className={`pid-wb-top-toggle${active ? " active" : ""}`}
      title={active ? "收起终端" : "集成终端 (Ctrl+J)"} aria-label="终端" aria-pressed={active}
      onClick={() => service?.toggleTool("terminal")}>
      <SquareTerminal size={15} strokeWidth={1.65} /><span>终端</span>
    </button>
  );
}

const primary = new Set(["files", "review", "terminal", "preview"]);
export function CoreChromeTopbarButtons({ ctx, cwd, sessionFile, renderSlot }: TopbarProps): ReactElement {
  const wb = useWorkbenchState(ctx);
  const service = useFrontendService("workbenchService", ctx);
  const nav = useFrontendService("navigationService", ctx);
  const registry = ctx?.get("slots")?.registry;
  useSlotRegistryVersion(registry);
  const [showKeys, setShowKeys] = useState(false);
  const shortcuts = useShortcutsState(ctx)?.shortcuts ?? [];
  const extensions = listAvailableWorkbenchPanes(registry, wb?.openPanes)
    .filter(item => !primary.has(item.id) && item.id !== "side-chat");
  const bottomTabs = listRegisteredBottomTabIds(registry);
  const inspector = wb?.rightOpen && wb.inspectorOpen;
  const moreActive = wb?.rightOpen && (inspector || (wb.activeTab !== "editor" && !primary.has(wb.activeTab)));
  return <>
    <WorkbenchMenu label="更多工具" trigger={<Ellipsis size={16} />} active={moreActive}
      className="pid-wb-top-toggle qj-workbench-more">
      {renderSlot("workbench.moreActions", { cwd, sessionFile })}
      {extensions.map(item => (
        <button type="button" data-wb-tab={item.id} key={item.id}
          aria-pressed={wb?.rightOpen && wb.activeTab === item.id} onClick={() => service?.toggleTool(item.id)}>
          {renderWorkbenchPaneGlyph(item.id, 15)}<span>{item.label}</span>
        </button>
      ))}
      <hr />
      <button type="button" data-wb-tab="summary" aria-pressed={inspector} title="环境与上下文 (Ctrl+Alt+B)"
        onClick={() => service?.toggleInspector()}>
        <PanelRight size={15} /><span>环境与上下文</span><kbd>Ctrl+Alt+B</kbd>
      </button>
      {bottomTabs.length > 0 && (
        <button type="button" data-wb-bottom-toggle="true" aria-pressed={wb?.bottomOpen}
          onClick={() => service?.toggleBottom()}>
          <PanelBottom size={15} /><span>底部面板</span>
        </button>
      )}
      {wb && wb.openPanes.length > 0 && <button type="button" onClick={() => {
        service?.setTiled(!wb?.tiled);
        service?.setRightOpen(true);
      }}><ChevronsUpDown size={15} />{wb.tiled ? "切回标签" : wb.openPanes.length > 1 ? "平铺已打开的工具" : "开启平铺模式"}</button>}
      <hr />
      <button type="button" onClick={() => nav?.openSettings("plugin:feature:builtin:permission")}>
        <ShieldCheck size={15} /><span>权限审批</span>
      </button>
      <button type="button" onClick={() => setShowKeys(true)}>
        <Keyboard size={15} /><span>快捷键</span>
      </button>
      <button type="button" onClick={() => nav?.openSettings("general")}>
        <Settings size={15} /><span>设置</span>
      </button>
    </WorkbenchMenu>
    {showKeys && <Dialog open containFocus title="快捷键" onOpenChange={setShowKeys}>
      <dl className="qj-workbench-keys">
        <div><dt>还原或收起工作区</dt><dd><kbd>Esc</kbd></dd></div>
        {shortcuts.filter(item => item.label).map(item => (
          <div key={item.id}><dt>{item.label}</dt><dd><kbd>{item.key}</kbd></dd></div>
        ))}
      </dl>
    </Dialog>}
  </>;
}

/** Standalone toolbar container rendering all registered `workbench.topbarControls` entries. */
export function CoreTopbarControls({
  cwd = "",
  sessionFile = null,
}: WorkbenchSlotBaseProps): ReactElement {
  return (
    <div className="pid-wb-topbar-controls" role="toolbar" aria-label="工作区面板开关">
      <SlotHost
        slotKey="workbench.topbarControls"
        kind="list"
        scope="session-maybe"
        props={{ cwd, sessionFile }}
      />
    </div>
  );
}

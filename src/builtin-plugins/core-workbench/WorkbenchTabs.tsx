import {
  useLayoutEffect, useRef, useState, type KeyboardEvent,
} from "react";
import {
  Check, ChevronDown, Columns2, FileCode2, Maximize2, Minimize2, PanelRightClose, Plus, Search, X,
} from "lucide-react";
import { sameLocalPath } from "@qianji/protocol";
import type { OpenWorkbenchFile, WorkbenchService, WorkbenchServiceSnapshot } from "@qianji/client";
import { WorkbenchMenu } from "./WorkbenchMenu";
import { renderWorkbenchPaneGlyph } from "./WorkbenchPaneHeader";
import type { AvailableWorkbenchPaneItem } from "./tilingHelpers";

interface TabItem {
  key: string;
  pane: string;
  file?: OpenWorkbenchFile;
  title: string;
}

const labels: Record<string, string> = {
  files: "工作区文件", review: "本次改动", preview: "网页预览", terminal: "终端",
};
const tools: Record<string, { title: string; shortcut?: string }> = {
  files: { title: "查找文件", shortcut: "Ctrl+P" },
  review: { title: "查看本轮改动" },
  terminal: { title: "新建终端" },
  preview: { title: "预览网页", shortcut: "Ctrl+T" },
};

function nameOf(path: string) {
  return path.split(/[\\/]/).at(-1) || path;
}

function buildTabs(
  panes: string[], files: readonly OpenWorkbenchFile[], available: AvailableWorkbenchPaneItem[],
): TabItem[] {
  return panes.flatMap<TabItem>(pane => {
    if (pane === "files" && files.length) {
      const names = files.map(file => nameOf(file.path));
      return files.map((file, i) => ({
        key: `file:${file.path}`, pane, file,
        title: names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : file.path,
      }));
    }
    const title = labels[pane] ?? available.find(item => item.id === pane)?.label ?? pane;
    return [{ key: `pane:${pane}`, pane, title }];
  });
}

interface TabsProps {
  cwd: string;
  active: string;
  panes: string[];
  available: AvailableWorkbenchPaneItem[];
  service: WorkbenchService;
  state: WorkbenchServiceSnapshot;
  tiled: boolean;
}

export function WorkbenchTabs({ cwd, active, panes, available, service, state, tiled }: TabsProps) {
  const strip = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const files = state.openFiles.filter(f => !f.cwd || sameLocalPath(f.cwd, cwd));
  const order = state.tabOrder?.filter(id => panes.includes(id)) ?? [];
  const tabs = buildTabs([...order, ...panes.filter(id => !order.includes(id))], files, available);
  const selected = tabs.find(item => item.pane === active && (!item.file || item.file.path === state.activeFilePath))
    ?? tabs.find(item => item.pane === active) ?? tabs[0];
  const maximized = state.rightMaximized;
  const title = maximized ? "还原宽度" : "放大工作区";
  const tabKey = tabs.map(tab => tab.key).join("\n");
  useLayoutEffect(() => {
    const node = strip.current;
    if (!node || !state.rightOpen) return;
    const measure = () => {
      if (!node.clientWidth) return;
      // Measure the space available without the overflow trigger. Otherwise it
      // can keep itself visible after closing a tab that no longer fits.
      const trigger = node.parentElement?.querySelector<HTMLElement>(".qj-tabs-overflow");
      const gap = Number.parseFloat(getComputedStyle(node.parentElement ?? node).columnGap) || 0;
      const available = node.clientWidth + (trigger ? trigger.offsetWidth + gap : 0);
      setOverflow(node.scrollWidth > available + 1);
      const current = node.querySelector<HTMLElement>("[data-selected=true]");
      if (!current) return;
      const rect = current.getBoundingClientRect();
      const viewport = node.getBoundingClientRect();
      const scale = viewport.width / node.clientWidth || 1;
      if (rect.left < viewport.left) node.scrollLeft += (rect.left - viewport.left) / scale;
      else if (rect.right > viewport.right) node.scrollLeft += (rect.right - viewport.right) / scale;
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [selected?.key, tabKey, state.rightOpen, tiled]);

  function openTool(pane: string) {
    if (pane === "files") service.searchFiles();
    else if (pane === "terminal") service.createRightTerminal();
    else if (pane === "review") service.openLastTurnReview();
    else service.activateExtensionPane(pane);
  }

  function select(tab: TabItem) {
    if (tab.file) service.selectFile(tab.file.path, tab.file.cwd || cwd);
    else service.openPane(tab.pane);
  }

  function close(tab: TabItem) {
    const { file } = tab;
    if (file) {
      if (file.saving || (file.content !== file.savedContent &&
        !window.confirm(`关闭 ${file.path}？未保存的修改将丢失。`))) return;
      service.closeFile(file.path, file.cwd || cwd);
    }
    const next = tabs[tabs.indexOf(tab) - 1] ?? tabs[1];
    if (!file || files.length === 1) service.closePane(tab.pane);
    if (tab === selected && next) select(next);
  }

  function keyDown(e: KeyboardEvent<HTMLButtonElement>, tab: TabItem) {
    const i = tabs.indexOf(tab);
    if (e.key === "Delete") {
      e.preventDefault();
      close(tab);
      return;
    }
    const index = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1
      : e.key === "ArrowRight" ? (i + 1) % tabs.length
      : e.key === "ArrowLeft" ? (i - 1 + tabs.length) % tabs.length : -1;
    if (index < 0) return;
    e.preventDefault();
    select(tabs[index]);
    strip.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus({ preventScroll: true });
  }

  if (!tabs.length) return null;
  return (
    <div className="qj-workbench-tabs">
      {tiled ? <button type="button" className="qj-tabs-return" onClick={() => service.setTiled(false)}>
        <Columns2 size={14} />切回标签
      </button> : (
        <div className="qj-tabs-scroll" role="tablist" aria-label="已打开的文件与工具" ref={strip}
          onWheel={e => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
          }}>
          {tabs.map(tab => {
            const chosen = tab === selected;
            const dirty = tab.file && tab.file.savedContent !== tab.file.content;
            return (
              <div key={tab.key} className="qj-content-tab" data-selected={chosen}
                onAuxClick={e => { if (e.button === 1) close(tab); }}>
                <button type="button" role="tab" aria-selected={chosen} tabIndex={chosen ? 0 : -1}
                  title={tab.file?.path ?? tab.title} onClick={() => select(tab)} onKeyDown={e => keyDown(e, tab)}>
                  {tab.file ? <FileCode2 size={14} /> : renderWorkbenchPaneGlyph(tab.pane, 14)}
                  <span>{tab.title}</span>
                  {dirty && <i className="pid-wb-dirty-dot" aria-label="未保存" />}
                </button>
                <button type="button" className="qj-close-tab" title={`关闭 ${tab.title}`}
                  aria-label={`关闭 ${tab.title}`} onClick={() => close(tab)} disabled={tab.file?.saving}>
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {!tiled && overflow && <WorkbenchMenu className="qj-tabs-overflow" label="所有已打开的标签" trigger={<ChevronDown size={15} />}>
        {tabs.map(tab => <button type="button" key={tab.key} aria-pressed={tab === selected}
          title={tab.file?.path ?? tab.title} onClick={() => select(tab)}>
          {renderWorkbenchPaneGlyph(tab.pane, 15)}<span>{tab.title}</span>{tab === selected && <Check size={14} />}
        </button>)}
      </WorkbenchMenu>}
      <WorkbenchMenu label="打开工具" trigger={<Plus size={16} />}>
        {available.filter(item => Object.hasOwn(tools, item.id)).map(item => {
          const tool = tools[item.id];
          return <button type="button" key={item.id} onClick={() => openTool(item.id)}>
            {item.id === "files" ? <Search size={15} /> : renderWorkbenchPaneGlyph(item.id, 15)}
            <span>{tool.title}</span>
            {tool.shortcut && <kbd>{tool.shortcut}</kbd>}
          </button>;
        })}
        {(tiled || panes.length > 1) && <>
          <hr />
          <button type="button" onClick={() => service.setTiled(!tiled)}>
            <Columns2 size={15} />{tiled ? "切回标签" : "平铺已打开的工具"}
          </button>
        </>}
      </WorkbenchMenu>
      <span className="qj-tabs-spacer" />
      <button type="button" title={title} aria-label={title} aria-pressed={maximized}
        onClick={() => service.toggleMaximizePane(active)}>
        {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </button>
      <button type="button" title="收起工作区 (Esc)" aria-label="收起工作区" onClick={() => service.setRightOpen(false)}>
        <PanelRightClose size={16} />
      </button>
    </div>
  );
}

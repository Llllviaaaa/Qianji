import { useQuery } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { LayoutGroup, motion } from "motion/react";
import { Folder, MoreHorizontal, RotateCcw } from "lucide-react";
import { agent } from "../../lib/agent";
import { queryKeys } from "../../lib/queries";
import type { AppSettings } from "../../types";
import { NAV_SPRING, Row, Section, SettingsSelect, SettingsSwitch, type Update } from "./settingsPrimitives";
import { DesktopUpdateSettings } from "../DesktopUpdateCenter";
import { isTauriDesktop } from "../../lib/tauriRuntime";

export function GeneralPage({ form, update }: { form: AppSettings; update: Update }) {
  const inTauri = isTauriDesktop();
  const editorsQuery = useQuery({
    queryKey: queryKeys.workspaceEditors(),
    queryFn: () => agent.listWorkspaceEditors(),
    enabled: inTauri,
    staleTime: Infinity,
  });
  const defaultWorkspaceQuery = useQuery({
    queryKey: ["default-workspace-dir", form.defaultWorkspace ?? ""],
    queryFn: () => agent.quickChatDir(),
    enabled: inTauri,
    staleTime: Infinity,
  });
  const editors = editorsQuery.data ?? [];
  const savedMissing = form.defaultFileOpener !== "system" && !editors.some((editor) => editor.id === form.defaultFileOpener);
  const customDefaultWorkspace = form.defaultWorkspace?.trim() ?? "";
  const resolvedDefaultWorkspace = customDefaultWorkspace || defaultWorkspaceQuery.data || "";

  const pickDefaultWorkspace = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "选择默认工作目录",
      ...(resolvedDefaultWorkspace ? { defaultPath: resolvedDefaultWorkspace } : {}),
    });
    if (typeof selected === "string" && selected.trim()) {
      update("defaultWorkspace", selected.trim());
    }
  };

  const editorOptions = [
    { value: "system", label: "自动选择" },
    ...editors.map((editor) => ({ value: editor.id, label: editor.name })),
    ...(savedMissing ? [{ value: form.defaultFileOpener, label: `${form.defaultFileOpener}（未检测到）` }] : []),
  ];

  return (
    <>
      <Section title="对话">
        <Row title="发送消息" description={form.requireCtrlEnter ? "按 Enter 换行。" : "按 Shift + Enter 或 Ctrl + Enter 换行。"}>
          <div className="settings-segmented" role="radiogroup" aria-label="发送消息">
            {[false, true].map(modified => (
              <button key={String(modified)} type="button" role="radio" aria-checked={modified === form.requireCtrlEnter}
                className={modified === form.requireCtrlEnter ? "active" : ""}
                onClick={() => update("requireCtrlEnter", modified)}>
                <span>{modified ? "Ctrl + Enter" : "Enter"}</span>
              </button>
            ))}
          </div>
        </Row>
        <Row title="回复时收到新消息" description="让千机立即考虑补充内容，或等本轮结束后再处理。">
          <LayoutGroup id="general-followup-seg">
            <div className="settings-segmented" role="radiogroup" aria-label="运行中发送方式">
              {([
                ["steer", "立即补充"],
                ["followUp", "排到下一轮"],
              ] as const).map(([value, label]) => {
                const active = form.followUpBehavior === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? "active" : ""}
                    onClick={() => update("followUpBehavior", value)}
                  >
                    {active && <motion.span layoutId="followup-seg-thumb" className="settings-segmented-thumb" transition={NAV_SPRING} />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </Row>
      </Section>

      <Section title="工作区">
        <Row title="默认项目目录" description="没有选择项目时，在这里开始新对话和定时任务。">
          <div className="settings-default-workspace-control">
            <button type="button" className="qj-folder-path" disabled={!inTauri || !resolvedDefaultWorkspace}
              aria-label="打开默认工作目录" title={resolvedDefaultWorkspace || "内置默认工作目录"}
              onClick={() => void agent.openWorkspaceInFileManager(resolvedDefaultWorkspace)}>
              <Folder size={16} /><span>{resolvedDefaultWorkspace || "内置默认工作目录"}</span>
            </button>
            {inTauri && <button type="button" title="更改默认工作目录" aria-label="更改默认工作目录"
              onClick={() => void pickDefaultWorkspace()}><MoreHorizontal size={16} /></button>}
            {customDefaultWorkspace && <button type="button" aria-label="恢复默认工作目录" title="恢复默认工作目录"
              onClick={() => update("defaultWorkspace", "")}><RotateCcw size={15} /></button>}
          </div>
        </Row>
        <Row title="默认外部编辑器" description="从千机跳到源代码或在外部打开项目时使用。">
          <SettingsSelect
            label="默认外部编辑器"
            value={form.defaultFileOpener}
            options={editorOptions}
            onChange={(next) => update("defaultFileOpener", next)}
          />
        </Row>
        <Row title="执行任务时保持电脑唤醒" description="避免电脑休眠打断长时间运行的任务。">
          <SettingsSwitch
            label="执行任务时保持电脑唤醒"
            checked={form.preventSleep}
            onChange={(value) => update("preventSleep", value)}
          />
        </Row>
      </Section>
      {inTauri && <DesktopUpdateSettings form={form} update={update} />}
    </>
  );
}

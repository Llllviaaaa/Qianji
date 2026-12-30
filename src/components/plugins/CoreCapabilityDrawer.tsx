import type { ReactNode } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { McpServerStatus, PluginInfo, SkillInfo } from "@qianji/protocol";
import type { AppSettings } from "../../types";
import { FeatureToggle, type UpdatePreference } from "./FeatureControls";
import { HooksCapabilityDrawer } from "./HooksCapabilityDrawer";
import { McpCapabilityDrawer } from "./McpCapabilityDrawer";
import { MemoryEditor } from "./MemoryEditor";
import { SkillsCapabilityDrawer } from "./SkillsCapabilityDrawer";
import type { Notice } from "./pluginHelpers";

const NO_SKILLS: SkillInfo[] = [];

export interface CoreCapabilityDrawerProps {
  plugin: PluginInfo;
  trustBanner?: ReactNode;
  cwd: string;
  isTauri: boolean;
  form: AppSettings;
  onSyncAppSetting: UpdatePreference;
  mcpStatuses: readonly McpServerStatus[];
  mcpReconnecting: boolean;
  onReconnectMcp: (serverId?: string) => void;
  onMcpServersUpdated: () => void;
  skills?: readonly SkillInfo[];
  onNotify: (notice: Notice) => void;
  onCloseSettings?: () => void;
}

export function CoreCapabilityDrawer({
  plugin,
  trustBanner,
  cwd,
  isTauri,
  form,
  onSyncAppSetting,
  mcpStatuses,
  mcpReconnecting,
  onReconnectMcp,
  onMcpServersUpdated,
  skills = NO_SKILLS,
  onNotify,
  onCloseSettings,
}: CoreCapabilityDrawerProps) {
  if (plugin.id === "mcp") {
    return (
      <McpCapabilityDrawer
        cwd={cwd}
        pluginEnabled={plugin.enabled}
        form={form}
        onSyncAppSetting={onSyncAppSetting}
        mcpStatuses={mcpStatuses}
        mcpReconnecting={mcpReconnecting}
        onReconnectMcp={onReconnectMcp}
        onMcpServersUpdated={onMcpServersUpdated}
        onNotify={onNotify}
        onCloseSettings={onCloseSettings}
      />
    );
  }

  if (plugin.id === "prompt-context") {
    return (
      <SkillsCapabilityDrawer
        cwd={cwd}
        skills={skills}
        onNotify={onNotify}
        onCloseSettings={onCloseSettings}
      />
    );
  }

  if (plugin.id === "hooks") {
    return (
      <HooksCapabilityDrawer
        form={form}
        onSyncAppSetting={onSyncAppSetting}
        pluginEnabled={plugin.enabled}
      />
    );
  }

  if (plugin.id === "browser") {
    const pickBrowserExe = async () => {
      if (!isTauri) return;
      const picked = await openDialog({
        directory: false,
        multiple: false,
        title: "选择 Chrome / Edge 浏览器可执行文件",
      });
      if (typeof picked === "string" && picked !== "") {
        onSyncAppSetting("browserExecutable", picked);
      }
    };

    return (
      <div>
        <FeatureToggle field="browserHeadless" label="在后台操作网页" checked={form.browserHeadless}
          onChange={next => onSyncAppSetting("browserHeadless", next)}>
          关闭后会显示浏览器窗口，方便你查看千机的操作。
        </FeatureToggle>

        <FeatureToggle field="browserConfirmActions" label="网页点击与表单提交前确认" checked={form.browserConfirmActions}
          onChange={next => onSyncAppSetting("browserConfirmActions", next)}>
          涉及点击、输入或提交表单时，先征得你的同意。
        </FeatureToggle>

        <div className="plugin-structured-row">
          <div className="plugin-structured-copy">
            <strong>网站登录状态</strong>
            <small>保留登录后，千机下次仍可使用已登录的账号。共用电脑建议选择临时会话。</small>
          </div>
          <div className="plugin-structured-control">
            <div className="settings-segmented" tabIndex={-1} role="group" aria-label="网站登录状态" data-settings-field="browserProfileMode">
              {(["temporary", "persistent"] as const).map((mode) => {
                const active = form.browserProfileMode === mode;
                return (
                  <button
                    key={mode}
                    type="button" data-settings-field={mode === "temporary" ? "temporaryLogin" : "rememberLogin"}
                    aria-pressed={active}
                    className={active ? "active" : ""}
                    onClick={() => onSyncAppSetting("browserProfileMode", mode)}
                  >
                    {active && <span className="settings-segmented-thumb" />}
                    <span>{mode === "temporary" ? "临时会话" : "保留登录"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="plugin-structured-row">
          <div className="plugin-structured-copy">
            <strong>浏览器程序位置</strong>
            <small>留空自动查找 Chrome 或 Edge。也可以指定浏览器的安装路径。</small>
          </div>
          <div className="plugin-structured-control">
            <input
              className="plugin-structured-input mono"
              aria-label="浏览器程序位置" data-settings-field="browserExecutable"
              placeholder="自动查找本机浏览器"
              value={form.browserExecutable}
              onChange={(event) => onSyncAppSetting("browserExecutable", event.target.value)}
            />
            {isTauri && (
              <button type="button" className="secondary-button" onClick={() => void pickBrowserExe()}>
                浏览…
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (plugin.id === "computer") {
    return (
      <div>
        <div className="plugin-structured-row">
          <div className="plugin-structured-copy">
            <strong>后台操作窗口</strong>
            <small>默认通过 Windows UI 自动化操作指定窗口。遇到不支持的控件会停止，不会自动接管鼠标或键盘。</small>
          </div>
        </div>

        <FeatureToggle field="computerAllowPhysicalInput" label="允许使用本机鼠标和键盘" checked={form.computerAllowPhysicalInput}
          onChange={next => onSyncAppSetting("computerAllowPhysicalInput", next)}>
          仅在需要兼容旧应用时开启。屏幕控制会移动你的鼠标，并向当前活动窗口发送按键。
        </FeatureToggle>

        <FeatureToggle field="computerConfirmActions" label="开始控制会话前确认" checked={form.computerConfirmActions}
          onChange={next => onSyncAppSetting("computerConfirmActions", next)}>
          每次开始控制时询问一次。完全访问模式下免确认。截图和查看控件不受影响。
        </FeatureToggle>
      </div>
    );
  }

  if (plugin.id === "subagents") {
    const currentCap = Math.min(4, Math.max(1, form.subagentMaxConcurrency || 3));
    return (
      <div className="plugin-structured-row">
        <div className="plugin-structured-copy">
          <strong>同时工作的子智能体</strong>
          <small>数量越多，同时发出的模型请求也可能越多。</small>
        </div>
        <div className="plugin-structured-control">
          <div className="settings-segmented">
            {[1, 2, 3, 4].map((n) => {
              const active = currentCap === n;
              return (
                <button
                  key={n}
                  type="button" data-settings-field={active ? "subagentMaxConcurrency" : undefined}
                  aria-pressed={active}
                  className={active ? "active" : ""}
                  onClick={() => onSyncAppSetting("subagentMaxConcurrency", n)}
                >
                  {active && <span className="settings-segmented-thumb" />}
                  <span>{n} 个</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (plugin.id === "memory") {
    return (
      <div>
        <FeatureToggle field="memoryEnabled" label="全局记忆" checked={form.memoryEnabled}
          onChange={next => onSyncAppSetting("memoryEnabled", next)}>
          各项目都能用到的个人偏好。请勿保存密码、密钥或客户隐私。
        </FeatureToggle>

        <MemoryEditor scope="user" />
        <FeatureToggle field="projectMemoryEnabled" label="项目记忆" checked={form.projectMemoryEnabled}
          onChange={next => onSyncAppSetting("projectMemoryEnabled", next)}>
          只用于当前项目的约定，保存在项目目录的 .qianji/memory.md，分享项目时请留意。
        </FeatureToggle>
        {trustBanner}
        <MemoryEditor key={cwd} scope="project" cwd={cwd} />
      </div>
    );
  }

  if (plugin.id === "sandbox") {
    return (
      <div>
        <FeatureToggle field="blockWriteOutsideWorkspace" label="拦截工作区目录外的文件写入" checked={form.blockWriteOutsideWorkspace}
          onChange={next => onSyncAppSetting("blockWriteOutsideWorkspace", next)}>
          禁止模型未经允许修改当前项目根目录以外的系统或个人文件
        </FeatureToggle>

        <FeatureToggle field="alwaysConfirmShell" label="终端命令执行前请求确认" checked={form.alwaysConfirmShell}
          onChange={next => onSyncAppSetting("alwaysConfirmShell", next)}>
          执行终端命令前先询问你，下方允许的命令前缀除外。
        </FeatureToggle>

        <div className="plugin-structured-row">
          <div className="plugin-structured-copy">
            <strong>允许直接运行的命令前缀</strong>
            <small>用逗号分隔。以这些内容开头的命令可跳过确认，请只添加你信任的命令。</small>
          </div>
          <div className="plugin-structured-control">
            <input
              className="plugin-structured-input mono"
              aria-label="允许直接运行的命令前缀" data-settings-field="shellAllowPrefixes"
              placeholder="例如 git status, git diff"
              value={form.shellAllowPrefixes}
              onChange={(event) => onSyncAppSetting("shellAllowPrefixes", event.target.value)}
            />
          </div>
        </div>
      </div>
    );
  }

  return null;
}

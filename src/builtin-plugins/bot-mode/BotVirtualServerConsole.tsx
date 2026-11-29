/**
 * Two-Part Computer Settings Console (`电脑` tab in Bot Settings)
 * (`src/builtin-plugins/bot-mode/BotVirtualServerConsole.tsx`).
 *
 * Strictly mirrors RokBot's clean two-part design:
 * 1. `Bot 的运行环境（虚拟电脑）`: Local Docker desktop container OR Remote Execution Node (`rokbot-execution/v1`).
 * 2. `这台电脑（本机访问权限）`: Single `LocalToolPermission` (`ask | always | never`) + asymmetric path guard summary.
 */
import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  Check,
  HardDrive,
  Laptop,
  Loader2,
  Monitor,
  MonitorPlay,
  Play,
  RotateCw,
  Server,
  Shield,
  Square,
  Trash2,
  Wifi,
} from "lucide-react";
import { Switch } from "@qianji/client-primitives";
import type { BotExecutionNodeTestResult, LocalToolPermission } from "@qianji/protocol";
import { closeActiveBotModal, useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { openComputerStudio } from "./computer-studio/computerStudioStore";
import { useComputerStudio } from "./computer-studio/useComputerStudio";

const LOCAL_PERMISSION_OPTIONS: ReadonlyArray<{
  readonly value: LocalToolPermission;
  readonly label: string;
  readonly desc: string;
}> = [
  { value: "ask", label: "询问（推荐）", desc: "每次操作这台电脑前先弹出批准确认" },
  { value: "always", label: "始终允许", desc: "无需逐次审批，直接读取非敏感文件与执行命令" },
  { value: "never", label: "禁止访问", desc: "彻底禁止分身访问本机，仅在虚拟电脑内工作" },
];

export function VirtualServerConsole({ ctx }: { readonly ctx?: Context }): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const studio = useComputerStudio(ctx);
  const vs = snapshot.virtualServer;
  const { box, executionNode, localComputer } = studio.snapshot;

  const activeMode: "local" | "remote" = vs.mode === "remote" ? "remote" : "local";

  const [storageDraft, setStorageDraft] = useState<string | null>(null);
  const [nodeDraft, setNodeDraft] = useState<{
    name?: string;
    url?: string;
    privateNetwork?: boolean;
    token?: string;
    clearToken?: boolean;
  }>({});
  const [testResult, setTestResult] = useState<BotExecutionNodeTestResult | null>(null);

  const storageDirValue = storageDraft ?? (vs.local.customStorageDir ?? "");
  const nodeName = nodeDraft.name ?? executionNode.name;
  const nodeUrl = nodeDraft.url ?? executionNode.url;
  const nodePrivateNet = nodeDraft.privateNetwork ?? executionNode.privateNetwork;
  const nodeToken = nodeDraft.token ?? "";
  const nodeClearToken = nodeDraft.clearToken === true;

  const handleSelectMode = (mode: "local" | "remote") => {
    setTestResult(null);
    if (vs.mode !== mode) {
      void ctrl.configureServer({ mode });
    }
    if (mode === "local" && executionNode.enabled) {
      void studio.saveExecutionNode({ enabled: false });
    }
  };

  const handleTestNode = async () => {
    const res = await studio.testExecutionNode({
      enabled: true,
      name: nodeName,
      url: nodeUrl,
      privateNetwork: nodePrivateNet,
      ...(nodeToken !== "" ? { token: nodeToken } : {}),
    });
    setTestResult(res);
  };

  const handleSaveNode = async () => {
    const res = await studio.saveExecutionNode({
      enabled: true,
      name: nodeName,
      url: nodeUrl,
      privateNetwork: nodePrivateNet,
      ...(nodeToken !== "" ? { token: nodeToken } : {}),
      ...(nodeClearToken ? { clearToken: true } : {}),
    });
    if (res !== null) {
      setNodeDraft({});
      setTestResult(null);
    }
  };

  const busy = ui.serverBusy || studio.ui.busyAction !== null;

  return (
    <div className="qj-bset-stack" data-testid="bot-vserver-console">
      <section className="qj-bset-group">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">Bot 的运行环境（虚拟电脑）</span>
          <button
            type="button"
            data-testid="vserver-open-studio-btn"
            className="qj-bset-text-link"
            onClick={() => {
              closeActiveBotModal();
              openComputerStudio();
            }}
          >
            <MonitorPlay size={13} />
            <span>打开桌面面板</span>
          </button>
        </div>

        <div className="qj-vdesk-env-grid" role="radiogroup" aria-label="选择 Bot 虚拟电脑运行环境">
          <button
            type="button"
            role="radio"
            aria-checked={activeMode === "local"}
            data-vserver-mode="local"
            data-testid="vserver-env-local"
            onClick={() => handleSelectMode("local")}
            className={`qj-vdesk-env-option${activeMode === "local" ? " active" : ""}`}
          >
            <div className="qj-vdesk-env-head">
              <span className="qj-vdesk-env-icon"><Monitor size={15} strokeWidth={1.85} /></span>
              <span className="qj-vdesk-env-name">本地 Docker 桌面</span>
              <span className={`qj-vdesk-env-check${activeMode === "local" ? " active" : ""}`}>
                {activeMode === "local" ? <><Check size={11.5} strokeWidth={2.4} /><span>生效中</span></> : <span>切换</span>}
              </span>
            </div>
            <p className="qj-vdesk-env-desc">本机隔离 Linux 桌面容器，持久化 /workspace 与 /home/box，无明文凭据暴露</p>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={activeMode === "remote"}
            data-vserver-mode="remote"
            data-testid="vserver-env-remote"
            onClick={() => handleSelectMode("remote")}
            className={`qj-vdesk-env-option${activeMode === "remote" ? " active" : ""}`}
          >
            <div className="qj-vdesk-env-head">
              <span className="qj-vdesk-env-icon"><Server size={15} strokeWidth={1.85} /></span>
              <span className="qj-vdesk-env-name">远程执行节点</span>
              <span className={`qj-vdesk-env-check${activeMode === "remote" ? " active" : ""}`}>
                {activeMode === "remote" ? <><Check size={11.5} strokeWidth={2.4} /><span>生效中</span></> : <span>切换</span>}
              </span>
            </div>
            <p className="qj-vdesk-env-desc">连接自托管远程 Linux 执行节点（HTTPS + Bearer 密钥，单端口反代 VNC 与命令执行）</p>
          </button>
        </div>
      </section>

      {(ui.serverFeedback ?? studio.ui.feedbackMessage) !== null && (
        <div className="qj-bset-callout">{ui.serverFeedback ?? studio.ui.feedbackMessage}</div>
      )}

      {activeMode === "local" ? (
        <>
          <section className="qj-bset-group">
            <div className="qj-bset-group-head">
              <span className="qj-bset-group-title">本地 Docker 容器控制</span>
            </div>
            <div className="qj-bset-card">
              <div className="qj-bset-row">
                <div className="qj-bset-row-copy">
                  <div className="qj-bset-row-title">
                    <span
                      className="qj-bset-status-dot"
                      data-tone={box.state === "running" ? "success" : "muted"}
                    />
                    <span>{box.containerName}</span>
                  </div>
                  <div className="qj-bset-row-desc">
                    {box.state === "running"
                      ? `运行中 · 镜像 ${box.image}`
                      : box.dockerAvailable
                        ? `待命 · 镜像 ${box.image}`
                        : "未检测到运行中的 Docker 守护进程（仍可使用本地工作区或配置远程执行节点）"}
                  </div>
                </div>
                <div className="qj-bset-inline-controls">
                  <button
                    type="button"
                    data-testid="box-start-btn"
                    disabled={busy}
                    className="qj-bset-btn primary sm"
                    onClick={() => void studio.runBoxAction("start")}
                  >
                    <Play size={12.5} />
                    <span>启动</span>
                  </button>
                  <button
                    type="button"
                    data-testid="box-restart-btn"
                    disabled={busy}
                    className="qj-bset-btn soft sm"
                    onClick={() => void studio.runBoxAction("restart")}
                  >
                    <RotateCw size={12.5} />
                    <span>重启</span>
                  </button>
                  <button
                    type="button"
                    data-testid="box-stop-btn"
                    disabled={busy}
                    className="qj-bset-btn soft sm"
                    onClick={() => void studio.runBoxAction("stop")}
                  >
                    <Square size={12} />
                    <span>停止</span>
                  </button>
                  <button
                    type="button"
                    data-testid="vserver-reset-btn"
                    disabled={busy}
                    className="qj-bset-btn soft sm"
                    onClick={() => void ctrl.runServerAction("reset-snapshot")}
                  >
                    <Trash2 size={12.5} />
                    <span>一键重置环境</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="qj-bset-group">
            <div className="qj-bset-group-head">
              <span className="qj-bset-group-title">本地工作区与缓存存储位置（释放 C 盘空间）</span>
            </div>
            <div className="qj-bset-card">
              <div className="qj-bset-row">
                <div className="qj-bset-row-copy">
                  <div className="qj-bset-row-title">
                    <HardDrive size={14} className="qj-bset-inline-icon" />
                    <span>存储目录</span>
                  </div>
                  <div className="qj-bset-row-desc">
                    当前路径：{vs.local.storageDir || snapshot.botCwd || "默认数据目录"}（已用 {vs.local.diskUsedGb} GB）
                  </div>
                </div>
                <div className="qj-bset-inline-controls">
                  <input
                    type="text"
                    className="qj-bset-input"
                    value={storageDirValue}
                    onChange={(e) => setStorageDraft(e.target.value)}
                    placeholder="留空使用默认目录，如 D:\QianjiBot"
                    aria-label="自定义本地存储路径"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    className="qj-bset-btn soft sm"
                    onClick={() => {
                      void ctrl.configureServer({ storageDir: storageDirValue.trim() });
                      setStorageDraft(null);
                    }}
                  >
                    <span>应用路径</span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        </>
      ) : (
        <section className="qj-bset-group" data-testid="exec-node-form">
          <div className="qj-bset-group-head">
            <span className="qj-bset-group-title">远程执行节点连接配置</span>
            {executionNode.pendingReload && (
              <span className="qj-conn-cap-badge ask">当前对话结束后自动切换生效</span>
            )}
          </div>
          <div className="qj-bset-card">
            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">节点名称</div>
                <div className="qj-bset-row-desc">用于界面展示的易读名称</div>
              </div>
              <input
                type="text"
                data-testid="exec-node-name-input"
                className="qj-bset-input"
                value={nodeName}
                onChange={(e) => setNodeDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="Bot computer"
              />
            </div>

            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">执行节点地址</div>
                <div className="qj-bset-row-desc">默认强制 HTTPS；私网/Tailscale 可开启下方允许 HTTP</div>
              </div>
              <input
                type="url"
                data-testid="exec-node-url-input"
                className="qj-bset-input"
                value={nodeUrl}
                onChange={(e) => setNodeDraft((prev) => ({ ...prev, url: e.target.value }))}
                placeholder="https://box.example.com:8443"
              />
            </div>

            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">专用网络允许 HTTP</div>
                <div className="qj-bset-row-desc">仅允许局域网 (10.x / 192.168.x)、Tailscale (100.64.x / .ts.net) 或 localhost</div>
              </div>
              <Switch
                checked={nodePrivateNet}
                onCheckedChange={(checked) => setNodeDraft((prev) => ({ ...prev, privateNetwork: checked }))}
                aria-label="专用网络允许 HTTP"
              />
            </div>

            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">节点访问密钥 (Bearer Key)</div>
                <div className="qj-bset-row-desc">
                  {executionNode.hasToken && !nodeClearToken
                    ? "已加密存入保险箱（留空保持不变，32–256 位字符）"
                    : "必填 32–256 位 Bearer 密钥，仅单向加密保存"}
                </div>
              </div>
              <div className="qj-bset-inline-controls">
                <input
                  type="password"
                  data-testid="exec-node-token-input"
                  className="qj-bset-input"
                  autoComplete="new-password"
                  value={nodeToken}
                  onChange={(e) => setNodeDraft((prev) => ({ ...prev, token: e.target.value, clearToken: false }))}
                  placeholder={executionNode.hasToken ? "••••••••（留空不变）" : "粘贴执行节点 Bearer 密钥"}
                />
                {executionNode.hasToken && !nodeClearToken && (
                  <button
                    type="button"
                    className="qj-bset-btn soft xs"
                    onClick={() => setNodeDraft((prev) => ({ ...prev, token: "", clearToken: true }))}
                  >
                    清除密钥
                  </button>
                )}
              </div>
            </div>

            <div className="qj-bset-subbar between">
              <span className="qj-bset-muted-label">
                {testResult !== null
                  ? testResult.ok
                    ? `节点健康 (${testResult.protocol ?? "ok"}) · exec=${testResult.services?.exec ? "✓" : "×"} windows=${testResult.services?.windows ? "✓" : "×"} desktop=${testResult.services?.desktop ? "✓" : "×"}`
                    : (testResult.error ?? "连接失败")
                  : executionNode.enabled && box.state === "running"
                    ? `当前已连接：${executionNode.name}`
                    : "配置完成后点击测试连接或直接保存启用"}
              </span>
              <div className="qj-bset-inline-controls">
                <button
                  type="button"
                  data-testid="exec-node-test-btn"
                  disabled={busy}
                  className="qj-bset-btn soft sm"
                  onClick={() => void handleTestNode()}
                >
                  {studio.ui.busyAction === "executionNode:test" ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
                  <span>测试连接</span>
                </button>
                <button
                  type="button"
                  data-testid="exec-node-save-btn"
                  disabled={busy}
                  className="qj-bset-btn primary sm"
                  onClick={() => void handleSaveNode()}
                >
                  <span>保存并启用节点</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="qj-bset-group" data-testid="local-computer-settings">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">这台电脑（本机访问权限）</span>
        </div>
        <div className="qj-bset-card">
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">
                <Laptop size={14.5} className="qj-bset-inline-icon" />
                <span>{localComputer.label}</span>
              </div>
              <div className="qj-bset-row-desc">
                平台：{localComputer.platform} · 本机写入工作区：{localComputer.workspaceRoot || snapshot.botCwd || "/workspace"}
              </div>
            </div>
            <div
              className="qj-cs-perm-seg"
              role="radiogroup"
              aria-label="本机访问权限策略"
              data-testid="local-permission-group"
            >
              {LOCAL_PERMISSION_OPTIONS.map((opt) => {
                const selected = localComputer.permission === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-local-permission={opt.value}
                    data-testid={`local-perm-${opt.value}`}
                    title={opt.desc}
                    className={`qj-cs-perm-btn${selected ? " active" : ""}`}
                    onClick={() => void studio.setLocalPermission(opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="qj-bset-subbar">
            <Shield size={13} />
            <span className="qj-bset-muted-label">
              非对称安全边界：自动拦截读取 ~/.ssh、~/.aws、浏览器 Cookies/密码库与系统钥匙串；本机写入严格限制在分身工作区目录内。
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

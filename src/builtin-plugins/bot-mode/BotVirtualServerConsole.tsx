/**
 * Bot Computer Settings (`电脑` tab in Bot Settings)
 * (`src/builtin-plugins/bot-mode/BotVirtualServerConsole.tsx`).
 *
 * Two-section layout:
 * 1. `运行环境`: switch between direct `本地电脑` execution and a custom `远程桌面`
 *    (`rokbot-execution/v1` Remote Execution Node).
 * 2. `这台电脑`: `LocalSandboxMode` (`sandboxed | unsandboxed`) and
 *    `LocalToolPermission` (`ask | always`, plus remote-only isolation `never`).
 */
import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Check, Laptop, Loader2, Server, Shield, Wifi } from "lucide-react";
import { Switch } from "@qianji/client-primitives";
import type {
  BotExecutionNodeTestResult,
  BotExecutionNodePublicConfig,
  BotBoxStatus,
  LocalSandboxMode,
  LocalToolPermission,
} from "@qianji/protocol";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { patchComputerStudioUi } from "./computer-studio/computerStudioStore";
import { useComputerStudio } from "./computer-studio/useComputerStudio";

const LOCAL_SANDBOX_OPTIONS: ReadonlyArray<{
  readonly value: LocalSandboxMode;
  readonly label: string;
  readonly desc: string;
}> = [
  {
    value: "sandboxed",
    label: "沙箱模式",
    desc: "写入限制在分身工作区内，拦截敏感凭据路径，并启用进程级轻量沙箱",
  },
  {
    value: "unsandboxed",
    label: "无沙箱模式",
    desc: "解除目录围栏与进程沙箱，允许读写本机任意路径并继承完整环境变量",
  },
];

const LOCAL_PERMISSION_OPTIONS: ReadonlyArray<{
  readonly value: Exclude<LocalToolPermission, "never">;
  readonly label: string;
  readonly desc: string;
}> = [
  { value: "ask", label: "询问（推荐）", desc: "执行本机命令或工作区外写入前先弹出批准确认" },
  { value: "always", label: "始终允许", desc: "无需逐次审批，直接在本机执行命令与文件读写" },
];

export function remoteNodeStatus(node: BotExecutionNodePublicConfig, box: BotBoxStatus) {
  if (node.pendingReload) return "等待切换";
  if (!node.url || !node.hasToken) return "未配置";
  if (!node.enabled) return "未启用";
  if (!node.applied || box.source !== "execution-node" || box.state !== "running") return "未连接";
  return "已连接";
}

export function VirtualServerConsole({ ctx }: { readonly ctx?: Context }): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const studio = useComputerStudio(ctx);
  const vs = snapshot.virtualServer;
  const { box, executionNode, localComputer } = studio.snapshot;

  const activeMode: "local" | "remote" = vs.mode === "remote" ? "remote" : "local";
  const sandboxMode: LocalSandboxMode =
    localComputer.sandboxMode === "unsandboxed" ? "unsandboxed" : "sandboxed";
  const [manageOpen, setManageOpen] = useState(false);
  const [nodeDraft, setNodeDraft] = useState<{
    name?: string;
    url?: string;
    privateNetwork?: boolean;
    token?: string;
    clearToken?: boolean;
  }>({});
  const [lastTest, setLastTest] = useState<{
    draft: typeof nodeDraft;
    revision: string;
    result: BotExecutionNodeTestResult;
  } | null>(null);
  const testResult = lastTest?.draft === nodeDraft && lastTest.revision === executionNode.revision
    ? lastTest.result : null;
  const nodeState = remoteNodeStatus(executionNode, box);
  const edited = Object.keys(nodeDraft).length > 0;

  const showManage = manageOpen || activeMode === "remote";
  const nodeName = nodeDraft.name ?? executionNode.name;
  const nodeUrl = nodeDraft.url ?? executionNode.url;
  const nodePrivateNet = nodeDraft.privateNetwork ?? executionNode.privateNetwork;
  const nodeToken = nodeDraft.token ?? "";
  const nodeClearToken = nodeDraft.clearToken === true;

  const handleSelectMode = async (mode: "local" | "remote") => {
    setLastTest(null);
    if (vs.mode !== mode) {
      if (!await ctrl.configureServer({ mode })) return;
    }
    if (mode === "local") {
      patchComputerStudioUi({ expandedDesktop: false });
      if (executionNode.enabled) {
        void studio.saveExecutionNode({ enabled: false });
      }
      if (localComputer.permission === "never") {
        void studio.setLocalPermission("ask");
      }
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
    setLastTest({ draft: nodeDraft, revision: executionNode.revision, result: res });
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
      setLastTest(null);
    }
  };

  const busy = ui.serverBusy || studio.ui.busyAction !== null;
  const envSummary =
    activeMode === "remote"
      ? "远程桌面 · " + nodeState
      : sandboxMode === "unsandboxed"
        ? "本地电脑 · 无沙箱模式"
        : "本地电脑 · 沙箱模式";
  const showLocalPolicyControls = activeMode === "local" || localComputer.permission !== "never";

  return (
    <div className="qj-bset-stack" data-testid="bot-vserver-console">
      <section className="qj-bset-group" data-testid="remote-desktop-settings">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">运行环境</span>
          {showManage && activeMode === "local" && (
            <button
              type="button"
              data-testid="vserver-manage-back-btn"
              className="qj-bset-text-link"
              onClick={() => setManageOpen(false)}
            >
              <span>收起</span>
            </button>
          )}
        </div>

        {!showManage ? (
          <div className="qj-bset-card">
            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">Bot 的运行环境</div>
                <div className="qj-bset-row-desc">{envSummary}</div>
              </div>
              <div className="qj-bset-inline-controls">
                <button
                  type="button"
                  data-testid="vserver-manage-btn"
                  className="qj-bset-btn soft sm"
                  onClick={() => setManageOpen(true)}
                >
                  <span>管理</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="qj-vdesk-env-grid" role="radiogroup" aria-label="选择 Bot 的运行环境">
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
                  <span className="qj-vdesk-env-icon"><Laptop size={15} strokeWidth={1.85} /></span>
                  <span className="qj-vdesk-env-name">本地电脑</span>
                  <span className={`qj-vdesk-env-check${activeMode === "local" ? " active" : ""}`}>
                    {activeMode === "local" ? <><Check size={11.5} strokeWidth={2.4} /><span>已选中</span></> : <span>切换</span>}
                  </span>
                </div>
                <p className="qj-vdesk-env-desc">直接在这台电脑上执行文件读写与终端命令，可在下方切换沙箱隔离与无沙箱模式</p>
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
                  <span className="qj-vdesk-env-name">远程桌面 · {nodeState}</span>
                  <span className={`qj-vdesk-env-check${activeMode === "remote" ? " active" : ""}`}>
                    {activeMode === "remote" ? <><Check size={11.5} strokeWidth={2.4} /><span>已选中</span></> : <span>切换</span>}
                  </span>
                </div>
                <p className="qj-vdesk-env-desc">连接自托管远程 Linux 桌面节点（HTTPS + Bearer 密钥，支持 VNC 实时屏幕与人工接管）</p>
              </button>
            </div>

            {activeMode === "remote" && (
              <div className="qj-bset-card" data-testid="exec-node-form">
                {executionNode.pendingReload && (
                  <div className="qj-bset-subbar">
                    <span className="qj-conn-cap-badge ask">当前对话结束后自动切换生效</span>
                  </div>
                )}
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
                      : edited
                        ? "配置已修改，待验证"
                        : "当前节点：" + nodeState}
                  </span>
                  <div className="qj-bset-inline-controls">
                    <button
                      type="button"
                      data-testid="exec-node-test-btn"
                      disabled={busy || !nodeUrl.trim() || nodeClearToken || (!nodeToken && !executionNode.hasToken)}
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
            )}
          </>
        )}
      </section>

      {(ui.serverFeedback ?? studio.ui.feedbackMessage) !== null && (
        <div className="qj-bset-callout">{ui.serverFeedback ?? studio.ui.feedbackMessage}</div>
      )}

      <section className="qj-bset-group" data-testid="local-computer-settings">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">这台电脑</span>
        </div>
        <div className="qj-bset-card">
          {activeMode === "remote" && (
            <div className="qj-bset-row">
              <div className="qj-bset-row-copy">
                <div className="qj-bset-row-title">
                  <Laptop size={14.5} className="qj-bset-inline-icon" />
                  <span>允许操作本机电脑</span>
                  <span className="qj-bset-muted-label">({localComputer.label})</span>
                </div>
                <div className="qj-bset-row-desc">
                  {localComputer.permission !== "never"
                    ? "开启中：远程桌面为主运行环境，同时允许千机按下方模式与审批策略访问这台电脑"
                    : "已关闭：千机仅可操作远程桌面，禁止读取本机文件、执行本机命令或控制本机屏幕"}
                </div>
              </div>
              <span data-testid="local-computer-master-switch">
                <Switch
                  checked={localComputer.permission !== "never"}
                  disabled={busy}
                  onCheckedChange={(checked) => void studio.setLocalPermission(checked ? "ask" : "never")}
                  aria-label="允许操作本机电脑"
                />
              </span>
            </div>
          )}

          {showLocalPolicyControls ? (
            <>
              <div className="qj-bset-row">
                <div className="qj-bset-row-copy">
                  <div className="qj-bset-row-title">
                    {activeMode === "local" && <Laptop size={14.5} className="qj-bset-inline-icon" />}
                    <span>本地执行模式</span>
                    {activeMode === "local" && (
                      <span className="qj-bset-muted-label">({localComputer.label})</span>
                    )}
                  </div>
                  <div className="qj-bset-row-desc">
                    {sandboxMode === "sandboxed"
                      ? "限制文件写入在分身工作区内，拦截敏感凭据路径，并启用进程级轻量沙箱"
                      : "解除工作区目录围栏与进程沙箱限制，可读写本机任意路径并继承完整环境变量"}
                  </div>
                </div>
                <div
                  className="qj-cs-perm-seg"
                  role="radiogroup"
                  aria-label="本地沙箱模式"
                  data-testid="local-sandbox-mode-group"
                >
                  {LOCAL_SANDBOX_OPTIONS.map((opt) => {
                    const selected = sandboxMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-sandbox-mode={opt.value}
                        data-testid={`local-sandbox-${opt.value}`}
                        title={opt.desc}
                        disabled={busy}
                        className={`qj-cs-perm-btn${selected ? " active" : ""}`}
                        onClick={() => void studio.setLocalSandboxMode(opt.value)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="qj-bset-row">
                <div className="qj-bset-row-copy">
                  <div className="qj-bset-row-title">本机操作审批方式</div>
                  <div className="qj-bset-row-desc">控制千机在本机执行命令或工作区外写入前是否先请求确认</div>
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
                        disabled={busy}
                        className={`qj-cs-perm-btn${selected ? " active" : ""}`}
                        onClick={() => void studio.setLocalPermission(opt.value)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="qj-bset-subbar" data-testid="local-sandbox-summary-note">
                <Shield size={13} />
                <span className="qj-bset-muted-label">
                  {sandboxMode === "sandboxed"
                    ? "沙箱模式已开启：写入严格限制在分身工作区内，自动拦截 ~/.ssh、~/.aws、浏览器 Cookie/密码库与系统钥匙串，命令执行启用环境变量脱敏、Windows Job Object 与高危系统命令拦截。"
                    : "无沙箱模式已开启：允许读写本机任意路径并继承完整系统环境变量（仅保留防误杀千机自身进程保护），请结合上方审批策略谨慎授权。"}
                </span>
              </div>
            </>
          ) : (
            <div className="qj-bset-subbar" data-testid="local-computer-isolated-note">
              <Shield size={13} />
              <span className="qj-bset-muted-label">
                已限制为仅操作远程桌面：所有命令、文件读写与桌面交互均完全限制在远程桌面内执行。
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

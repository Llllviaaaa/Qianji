/**
 * 1:1 RokBot Computer Settings (`电脑` tab in Bot Settings)
 * (`src/builtin-plugins/bot-mode/BotVirtualServerConsole.tsx`).
 *
 * Strictly mirrors RokBot's `computer-settings-extension.js` two-section layout:
 * 1. `远程桌面`: single row (`Bot 的运行环境` + `管理` button), expanding inline to switch
 *    between built-in automatic desktop and a custom Remote Execution Node (`rokbot-execution/v1`).
 * 2. `这台电脑`: single `LocalToolPermission` (`ask | always | never`) control with asymmetric guard.
 */
import { useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Check, Laptop, Loader2, Monitor, Play, Server, Shield, Sparkles, Wifi } from "lucide-react";
import { Switch } from "@qianji/client-primitives";
import type { BotExecutionNodeTestResult, LocalToolPermission } from "@qianji/protocol";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { useComputerStudio } from "./computer-studio/useComputerStudio";

const LOCAL_PERMISSION_OPTIONS: ReadonlyArray<{
  readonly value: Exclude<LocalToolPermission, "never">;
  readonly label: string;
  readonly desc: string;
}> = [
  { value: "ask", label: "询问（推荐）", desc: "每次操作这台电脑前先弹出批准确认" },
  { value: "always", label: "始终允许", desc: "无需逐次审批，直接读取非敏感文件与执行命令" },
];

export function VirtualServerConsole({ ctx }: { readonly ctx?: Context }): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const studio = useComputerStudio(ctx);
  const vs = snapshot.virtualServer;
  const { box, executionNode, localComputer, setup } = studio.snapshot;
  const isSetupRunning = setup?.running === true || studio.ui.busyAction === "box:setupLocal";

  const activeMode: "local" | "remote" = vs.mode === "remote" ? "remote" : "local";
  const [manageOpen, setManageOpen] = useState(false);
  const [nodeDraft, setNodeDraft] = useState<{
    name?: string;
    url?: string;
    privateNetwork?: boolean;
    token?: string;
    clearToken?: boolean;
  }>({});
  const [testResult, setTestResult] = useState<BotExecutionNodeTestResult | null>(null);

  const showManage = manageOpen || activeMode === "remote";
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

  const busy = ui.serverBusy || studio.ui.busyAction !== null || isSetupRunning;
  const envSummary =
    executionNode.enabled && executionNode.name
      ? `远程执行节点 · ${executionNode.name}`
      : isSetupRunning
        ? `${setup?.stepLabel || "正在配置本地虚拟桌面…"}${setup && setup.stepIndex > 0 ? ` (${setup.stepIndex}/${setup.totalSteps})` : ""}`
        : box.state === "running"
          ? "内置桌面 · 运行中"
          : box.dockerAvailable
            ? "内置桌面 · 自动就绪"
            : "尚未配置本地容器环境（点击一键配置自动安装并启动，或接入远程节点）";

  return (
    <div className="qj-bset-stack" data-testid="bot-vserver-console">
      <section className="qj-bset-group" data-testid="remote-desktop-settings">
        <div className="qj-bset-group-head">
          <span className="qj-bset-group-title">远程桌面</span>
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
                {!executionNode.enabled && box.state !== "running" && (
                  isSetupRunning ? (
                    <button
                      type="button"
                      data-testid="vserver-setup-local-btn"
                      disabled
                      className="qj-bset-btn primary sm"
                    >
                      <Loader2 size={13} className="animate-spin" />
                      <span>配置中…</span>
                    </button>
                  ) : !box.dockerAvailable ? (
                    <button
                      type="button"
                      data-testid="vserver-setup-local-btn"
                      disabled={busy}
                      className="qj-bset-btn primary sm"
                      onClick={() => void studio.setupLocalBox()}
                    >
                      <Sparkles size={13} />
                      <span>一键配置虚拟桌面</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="vserver-start-local-btn"
                      disabled={busy}
                      className="qj-bset-btn primary sm"
                      onClick={() => void studio.runBoxAction("start")}
                    >
                      <Play size={13} />
                      <span>启动桌面</span>
                    </button>
                  )
                )}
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
            {(setup?.stage === "reboot-required" || setup?.error || (isSetupRunning && setup?.detail)) && (
              <div className="qj-bset-subbar" data-testid="vserver-setup-status-bar">
                <span className="qj-bset-muted-label">
                  {setup?.detail ?? setup?.error}
                </span>
              </div>
            )}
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
                  <span className="qj-vdesk-env-icon"><Monitor size={15} strokeWidth={1.85} /></span>
                  <span className="qj-vdesk-env-name">内置桌面</span>
                  <span className={`qj-vdesk-env-check${activeMode === "local" ? " active" : ""}`}>
                    {activeMode === "local" ? <><Check size={11.5} strokeWidth={2.4} /><span>生效中</span></> : <span>切换</span>}
                  </span>
                </div>
                <p className="qj-vdesk-env-desc">自动在本地隔离 Linux 桌面中运行，后台常驻按需唤醒，无需手动维护容器</p>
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

            {activeMode === "local" && box.state !== "running" && (
              <div className="qj-bset-card" data-testid="vserver-local-setup-card">
                <div className="qj-bset-row">
                  <div className="qj-bset-row-copy">
                    <div className="qj-bset-row-title">自动配置本地虚拟桌面</div>
                    <div className="qj-bset-row-desc">
                      {isSetupRunning
                        ? envSummary
                        : !box.dockerAvailable
                          ? "自动检测并启动 Docker Desktop 或在 WSL2 内安装轻量容器引擎，随后构建并启动专属 Linux 桌面"
                          : "容器环境已就绪，点击即可启动千机本地虚拟桌面"}
                    </div>
                  </div>
                  {!box.dockerAvailable || isSetupRunning ? (
                    <button
                      type="button"
                      data-testid="vserver-setup-local-btn"
                      disabled={busy}
                      className="qj-bset-btn primary sm"
                      onClick={() => void studio.setupLocalBox()}
                    >
                      {isSetupRunning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                      <span>{isSetupRunning ? "配置中…" : "一键配置虚拟桌面"}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="vserver-start-local-btn"
                      disabled={busy}
                      className="qj-bset-btn primary sm"
                      onClick={() => void studio.runBoxAction("start")}
                    >
                      <Play size={13} />
                      <span>启动桌面</span>
                    </button>
                  )}
                </div>
              </div>
            )}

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
          <div className="qj-bset-row">
            <div className="qj-bset-row-copy">
              <div className="qj-bset-row-title">
                <Laptop size={14.5} className="qj-bset-inline-icon" />
                <span>允许操作本机电脑</span>
                <span className="qj-bset-muted-label">({localComputer.label})</span>
              </div>
              <div className="qj-bset-row-desc">
                {localComputer.permission !== "never"
                  ? "开启中：允许千机在这台电脑上按下方审批策略读取非敏感文件与执行命令"
                  : "已关闭：千机仅可操作虚拟桌面，禁止读取本机文件、执行本机命令或控制本机屏幕"}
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

          {localComputer.permission !== "never" ? (
            <>
              <div className="qj-bset-row">
                <div className="qj-bset-row-copy">
                  <div className="qj-bset-row-title">本机操作审批方式</div>
                  <div className="qj-bset-row-desc">控制千机访问这台电脑前是否先请求确认</div>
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
            </>
          ) : (
            <div className="qj-bset-subbar" data-testid="local-computer-isolated-note">
              <Shield size={13} />
              <span className="qj-bset-muted-label">
                已限制为仅操作虚拟桌面：所有命令、文件读写与桌面交互均完全限制在虚拟桌面内执行。
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

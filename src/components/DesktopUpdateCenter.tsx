import { useEffect, useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ArrowDownToLine, CircleCheck, RefreshCw, RotateCw, X } from "lucide-react";
import { DesktopUpdates, type UpdateProgress } from "../lib/desktopUpdates";
import { harnessRuntimes } from "../lib/harnessRuntime";
import { hasActiveStreamingTasks } from "../lib/quitGuard";
import { isTauriDesktop } from "../lib/tauriRuntime";
import { useAppStore } from "../store";
import type { AppSettings } from "../types";
import { Row, Section, SettingsSelect, SettingsSwitch, type Update } from "./settings/settingsPrimitives";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

const updates = new DesktopUpdates({
  version: getVersion,
  check: () => invoke("desktop_update_check"),
  download(version, report) {
    const progress = new Channel<UpdateProgress>();
    progress.onmessage = report;
    return invoke("desktop_update_download", { version, progress });
  },
  install: (version) => invoke("desktop_update_install", { version }),
  active: () => hasActiveStreamingTasks(useAppStore.getState(), harnessRuntimes.streamingRuntimeIds()),
  read: (key) => localStorage.getItem(key),
  save: (key, value) => localStorage.setItem(key, value),
});

const SIX_HOURS = 6 * 60 * 60 * 1000;
const useUpdates = () => useSyncExternalStore(updates.subscribe, updates.get);
const phaseText = {
  idle: "千机桌面版",
  checking: "正在检查更新…",
  current: "已是最新版本",
  available: "发现新版本",
  downloading: "正在下载更新",
  ready: "更新已就绪",
  installing: "正在启动安装程序…",
  error: "暂时无法更新",
};

export function DesktopUpdateSettings({ form, update }: { form: AppSettings; update: Update }) {
  const { current, phase, checkedAt } = useUpdates();
  const modeHint = {
    auto: "启动后及每隔 6 小时检查一次。下载完成后，由你决定何时重启。",
    notify: "启动后及每隔 6 小时检查一次，发现新版时提醒你下载。",
    manual: "仅在你点击“检查更新”时连接更新服务。",
  }[form.desktopUpdateMode];
  const version = current ? "千机 v" + current : "千机桌面版";
  const description = checkedAt ? version + " · 上次检查 " + new Date(checkedAt).toLocaleString("zh-CN") : version;
  return (
    <Section title="应用更新">
      <Row title="自动检查更新" description={modeHint}>
        <SettingsSwitch label="自动检查更新" checked={form.desktopUpdateMode !== "manual"}
          onChange={enabled => update("desktopUpdateMode", enabled ? "notify" : "manual")} />
      </Row>
      <Row title="当前版本" description={description}>
        <Button size="sm" onClick={updates.show}>
          {phase === "ready" || phase === "available" || phase === "downloading" ? phaseText[phase] : "检查更新"}
        </Button>
      </Row>
      <details className="qj-update-options">
        <summary>更新方式</summary>
        <Row title="发现新版本时" description={modeHint}>
        <SettingsSelect
          label="应用更新方式"
          value={form.desktopUpdateMode}
          options={[
            { value: "auto", label: "自动下载，提醒安装" },
            { value: "notify", label: "仅提醒" },
            { value: "manual", label: "手动检查" },
          ]}
          onChange={(value) => {
            if (value === "notify" || value === "manual" || value === "auto") update("desktopUpdateMode", value);
          }}
        />
        </Row>
      </details>
    </Section>
  );
}

function DownloadProgress({ progress }: { progress?: UpdateProgress }) {
  const bytes = progress?.downloaded ?? 0;
  const total = progress?.total;
  const mb = (value: number) => (value / 1024 / 1024).toFixed(1) + " MB";
  return (
    <div className="qj-update-progress">
      <progress aria-label="更新下载进度" max={total || 1} value={total ? bytes : undefined} />
      <span>{total ? mb(bytes) + " / " + mb(total) : mb(bytes)}</span>
    </div>
  );
}

function UpdateNotice() {
  const { notice, current, installedNotes, release } = useUpdates();
  if (!notice) return null;
  const text = {
    updated: "千机已更新至 v" + current,
    interrupted: "上次更新未完成，仍在使用 v" + current,
    available: "发现千机新版本 v" + release?.version,
    ready: "千机 v" + release?.version + " 已准备好安装",
    failed: "千机更新下载失败",
  }[notice];
  return (
    <aside className="qj-update-notice" aria-live="polite">
      {notice === "updated" ? <CircleCheck size={18} /> : <ArrowDownToLine size={18} />}
      <div>
        <strong>{text}</strong>
        {notice === "updated"
          ? installedNotes && <details><summary>查看更新内容</summary><p>{installedNotes}</p></details>
          : <button type="button" onClick={updates.show}>{notice === "interrupted" ? "重新检查" : "查看更新"}</button>}
      </div>
      <Button variant="ghost" size="icon" aria-label="关闭更新提醒" onClick={updates.dismiss}><X size={14} /></Button>
    </aside>
  );
}

export function DesktopUpdateCenter({ safeMode }: { safeMode: boolean }) {
  const mode = useAppStore((s) => s.settings?.desktopUpdateMode);
  const { open, current, release, phase, progress, error } = useUpdates();
  useEffect(() => {
    if (!isTauriDesktop()) return;
    updates.configure(mode ?? "manual", safeMode);
    void updates.initialize();
    window.addEventListener("qianji:open-update-center", updates.show);
    const background = mode && mode !== "manual" && !safeMode;
    const check = () => void updates.check();
    const timer = background ? window.setTimeout(check, 12_000) : undefined;
    const interval = background ? window.setInterval(check, SIX_HOURS) : undefined;
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("qianji:open-update-center", updates.show);
    };
  }, [mode, safeMode]);

  if (!open) return <UpdateNotice />;
  const installing = phase === "installing";
  return (
    <Dialog
      open
      className="qj-update-dialog"
      title="千机应用更新"
      description={current && "当前版本 v" + current}
      onOpenChange={updates.dismiss}
      hideCloseButton={installing}
      footer={<>
        {!installing && (
          <Button onClick={updates.dismiss}>
            {phase === "downloading" ? "后台下载" : release ? "稍后" : "关闭"}
          </Button>
        )}
        {phase === "error" && <Button variant="primary" onClick={() => void updates.check(true)}>重新检查</Button>}
        {phase === "available" && (
          <Button variant="primary" onClick={() => void updates.download()}>
            <ArrowDownToLine size={14} />{error ? "重试下载" : "下载更新"}
          </Button>
        )}
        {phase === "ready" && (
          <Button variant="primary" onClick={() => void updates.install()}><RotateCw size={14} />重启并更新</Button>
        )}
      </>}
    >
      <div className="qj-update-status" role="status">
        {(phase === "current" || phase === "ready") ? <CircleCheck size={19} /> : <RefreshCw size={17} />}
        {phaseText[phase]}{release && " · v" + release.version}
      </div>
      {phase === "downloading" && <DownloadProgress progress={progress} />}
      {release?.notes && <div className="qj-update-notes"><strong>更新内容</strong><p>{release.notes}</p></div>}
      {phase === "ready" && <p className="qj-update-hint">签名已验证。请先保存工作，安装完成后千机会自动重新打开。</p>}
      {error && <p className="qj-update-error" role="alert">{error}</p>}
    </Dialog>
  );
}

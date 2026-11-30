/**
 * One-click local virtual desktop provisioner (`LocalBoxProvisioner`).
 *
 * Guides fresh installations from zero environment to a live local Linux desktop
 * (`qianji-bot-box`) across Windows (Docker Desktop / WSL2 + standalone docker.io),
 * macOS (OrbStack / Docker Desktop / Colima), and Linux (`docker` / `systemctl`).
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { BotLocalBoxSetupStage, BotLocalBoxSetupState } from "@qianji/protocol";
import type { DockerBoxManager } from "./docker-box-manager.ts";

export interface ProvisionCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type ProvisionExecRunner = (
  cmd: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<ProvisionCommandResult>;

export interface LocalBoxProvisionerOptions {
  dockerBox: DockerBoxManager;
  onProgress?: (state: BotLocalBoxSetupState) => void;
  execRunner?: ProvisionExecRunner;
  existsFn?: (path: string) => boolean;
  launchDetached?: (exePath: string, args?: readonly string[]) => void;
  platform?: NodeJS.Platform;
  pollIntervalMs?: number;
  engineWaitMs?: number;
}

export interface LocalBoxSetupOutcome {
  ok: boolean;
  message: string;
  setup: BotLocalBoxSetupState;
}

const WSL_EXE_PATH = "C:\\Windows\\System32\\wsl.exe";
const REBOOT_HINT_RE = /0x80370114|reboot|restart|重新启动|重启计算机|VirtualMachinePlatform|WslRegisterDistribution/i;
const DOCKER_WSL_START_CMD =
  "systemctl start docker 2>/dev/null || service docker start 2>/dev/null || (nohup dockerd >/var/log/qianji-dockerd.log 2>&1 & sleep 3)";
const DOCKER_WSL_INSTALL_CMD =
  `export DEBIAN_FRONTEND=noninteractive; (if command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y docker.io; else curl -fsSL https://get.docker.com | sh; fi) && (${DOCKER_WSL_START_CMD})`;

function decodeCommandOutput(cmd: string, raw: Buffer | string | null | undefined): string {
  if (raw == null) return "";
  if (Buffer.isBuffer(raw)) {
    const looksUtf16 =
      cmd.toLowerCase().endsWith("wsl.exe") &&
      raw.length >= 2 &&
      raw.includes(0);
    return (looksUtf16 ? raw.toString("utf16le") : raw.toString("utf8")).replaceAll("\u0000", "");
  }
  return String(raw).replaceAll("\u0000", "");
}

function defaultExecRunner(
  cmd: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<ProvisionCommandResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      [...args],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: "buffer" },
      (err, stdout, stderr) => {
        const exitCode = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        resolve({
          exitCode,
          stdout: decodeCommandOutput(cmd, stdout),
          stderr: decodeCommandOutput(cmd, stderr) || (err ? err.message : ""),
        });
      },
    );
  });
}

function defaultLaunchDetached(exePath: string, args: readonly string[] = []): void {
  const child = spawn(exePath, [...args], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}

export function parseWslDistroList(raw: string): string[] {
  return raw
    .replaceAll("\u0000", "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\*\s*/, "").trim())
    .filter((name) => name !== "" && !/^docker-desktop(?:-data)?$/i.test(name));
}

export function buildIdleSetupState(): BotLocalBoxSetupState {
  return {
    stage: "idle",
    running: false,
    stepIndex: 0,
    totalSteps: 4,
    stepLabel: "",
    updatedAt: 0,
  };
}

export class LocalBoxProvisioner {
  private current: BotLocalBoxSetupState = buildIdleSetupState();
  private inFlight: Promise<LocalBoxSetupOutcome> | null = null;
  private readonly execRunner: ProvisionExecRunner;
  private readonly existsFn: (path: string) => boolean;
  private readonly launchDetached: (exePath: string, args?: readonly string[]) => void;
  private readonly platform: NodeJS.Platform;
  private readonly pollIntervalMs: number;
  private readonly engineWaitMs: number;

  constructor(private readonly options: LocalBoxProvisionerOptions) {
    this.execRunner = options.execRunner ?? defaultExecRunner;
    this.existsFn = options.existsFn ?? existsSync;
    this.launchDetached = options.launchDetached ?? defaultLaunchDetached;
    this.platform = options.platform ?? process.platform;
    this.pollIntervalMs = options.pollIntervalMs ?? 2_000;
    this.engineWaitMs = options.engineWaitMs ?? 60_000;
  }

  get state(): BotLocalBoxSetupState {
    return this.current;
  }

  private emit(
    stage: BotLocalBoxSetupStage,
    stepIndex: number,
    stepLabel: string,
    extra?: { running?: boolean; detail?: string; error?: string },
  ): BotLocalBoxSetupState {
    const running =
      extra?.running ??
      (stage !== "idle" && stage !== "ready" && stage !== "reboot-required" && stage !== "error");
    this.current = {
      stage,
      running,
      stepIndex,
      totalSteps: 4,
      stepLabel,
      ...(extra?.detail ? { detail: extra.detail } : {}),
      ...(extra?.error ? { error: extra.error } : {}),
      updatedAt: Date.now(),
    };
    this.options.onProgress?.(this.current);
    return this.current;
  }

  private async waitForDockerReady(maxMs = this.engineWaitMs): Promise<boolean> {
    const deadline = Date.now() + maxMs;
    while (Date.now() <= deadline) {
      const probe = await this.options.dockerBox.probeStatus();
      if (probe.dockerAvailable) return true;
      if (Date.now() + this.pollIntervalMs > deadline) break;
      await new Promise((r) => setTimeout(r, this.pollIntervalMs));
    }
    return false;
  }

  private findWindowsDockerDesktopExe(): string | undefined {
    const candidates = [
      join(process.env.ProgramFiles ?? "C:\\Program Files", "Docker", "Docker", "Docker Desktop.exe"),
      ...(process.env.LOCALAPPDATA
        ? [join(process.env.LOCALAPPDATA, "Programs", "Docker", "Docker", "Docker Desktop.exe")]
        : []),
    ];
    return candidates.find((p) => this.existsFn(p));
  }

  private async ensureWindowsEngine(): Promise<{ ok: true } | { ok: false; reboot?: true; message: string }> {
    const dockerDesktop = this.findWindowsDockerDesktopExe();
    if (dockerDesktop !== undefined) {
      this.emit("starting-engine", 2, "检测到 Docker Desktop，正在自动启动容器引擎…");
      try {
        this.launchDetached(dockerDesktop);
      } catch {
        // Continue to poll / WSL fallback below.
      }
      if (await this.waitForDockerReady()) return { ok: true };
    }

    if (this.existsFn(WSL_EXE_PATH)) {
      const listRes = await this.execRunner(WSL_EXE_PATH, ["-l", "-q"], 10_000);
      let distros = listRes.exitCode === 0 ? parseWslDistroList(listRes.stdout) : [];

      if (distros.length === 0) {
        this.emit(
          "installing-engine",
          2,
          "正在启用 WSL2 与 Ubuntu 子系统（请在系统授权弹窗中点击「是」）…",
          { detail: "首次安装约需 2–5 分钟，无需手动下载 Docker Desktop" },
        );
        const installRes = await this.execRunner(
          "powershell.exe",
          [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Start-Process -FilePath 'C:\\Windows\\System32\\wsl.exe' -ArgumentList '--install','-d','Ubuntu','--no-launch' -Verb RunAs -Wait",
          ],
          300_000,
        );
        const postList = await this.execRunner(WSL_EXE_PATH, ["-l", "-q"], 10_000);
        distros = postList.exitCode === 0 ? parseWslDistroList(postList.stdout) : [];
        const probeBoot = await this.execRunner(WSL_EXE_PATH, ["-u", "root", "-e", "/bin/sh", "-c", "echo ok"], 15_000);
        const combined = `${installRes.stdout}\n${installRes.stderr}\n${probeBoot.stdout}\n${probeBoot.stderr}`;
        if (
          REBOOT_HINT_RE.test(combined) ||
          (installRes.exitCode === 0 && (distros.length === 0 || probeBoot.exitCode !== 0))
        ) {
          return {
            ok: false,
            reboot: true,
            message: "Windows 虚拟化组件已安装完成，请重启电脑后再点击「一键配置虚拟桌面」即可自动完成桌面初始化。",
          };
        }
      }

      if (distros.length > 0) {
        const hasDocker = await this.execRunner(
          WSL_EXE_PATH,
          ["-u", "root", "-e", "/bin/sh", "-c", "command -v docker"],
          10_000,
        );
        if (hasDocker.exitCode === 0) {
          this.emit("starting-engine", 2, "检测到 WSL2 容器环境，正在唤醒守护进程…");
          await this.execRunner(WSL_EXE_PATH, ["-u", "root", "-e", "/bin/sh", "-c", DOCKER_WSL_START_CMD], 30_000);
        } else {
          this.emit(
            "installing-engine",
            2,
            "正在 WSL2 内自动安装轻量 Docker 引擎（无需安装 Docker Desktop）…",
            { detail: "正在自动安装 docker.io 并启动后台守护进程" },
          );
          const wslInst = await this.execRunner(
            WSL_EXE_PATH,
            ["-u", "root", "-e", "/bin/sh", "-c", DOCKER_WSL_INSTALL_CMD],
            300_000,
          );
          if (wslInst.exitCode !== 0 && REBOOT_HINT_RE.test(`${wslInst.stdout}\n${wslInst.stderr}`)) {
            return {
              ok: false,
              reboot: true,
              message: "WSL2 虚拟化尚未完成启用，请重启电脑后再点击「一键配置虚拟桌面」。",
            };
          }
        }
        if (await this.waitForDockerReady(20_000)) return { ok: true };
      }
    }

    const wingetCheck = await this.execRunner("winget", ["--version"], 8_000);
    if (wingetCheck.exitCode === 0) {
      this.emit("installing-engine", 2, "正在通过 winget 安装 Docker Desktop…");
      const wingetRes = await this.execRunner(
        "winget",
        [
          "install",
          "-e",
          "--id",
          "Docker.DockerDesktop",
          "--accept-package-agreements",
          "--accept-source-agreements",
          "--disable-interactivity",
        ],
        300_000,
      );
      if (wingetRes.exitCode === 0) {
        const installedExe = this.findWindowsDockerDesktopExe();
        if (installedExe !== undefined) {
          this.emit("starting-engine", 2, "正在启动新安装的 Docker Desktop…");
          try {
            this.launchDetached(installedExe);
          } catch {
            // Ignore launch error and check readiness below.
          }
          if (await this.waitForDockerReady()) return { ok: true };
        }
        return {
          ok: false,
          reboot: true,
          message: "已安装 Docker Desktop，请先打开 Docker Desktop（或重启电脑完成初始化）后再点击「一键配置虚拟桌面」。",
        };
      }
    }

    return {
      ok: false,
      message: "未能自动启动本地容器引擎。请安装并启动 Docker Desktop（或启用 WSL2），或在「设置 → 电脑」配置远程执行节点。",
    };
  }

  private async ensureMacEngine(): Promise<{ ok: true } | { ok: false; message: string }> {
    for (const app of [
      { path: "/Applications/OrbStack.app", name: "OrbStack" },
      { path: "/Applications/Docker.app", name: "Docker" },
    ]) {
      if (this.existsFn(app.path)) {
        this.emit("starting-engine", 2, `检测到 ${app.name}，正在自动启动…`);
        await this.execRunner("open", ["-a", app.name], 10_000);
        if (await this.waitForDockerReady()) return { ok: true };
      }
    }
    const colimaCheck = await this.execRunner("colima", ["version"], 6_000);
    if (colimaCheck.exitCode === 0) {
      this.emit("starting-engine", 2, "检测到 Colima，正在启动容器引擎…");
      await this.execRunner("colima", ["start"], 120_000);
      if (await this.waitForDockerReady(20_000)) return { ok: true };
    }
    const brewCheck = await this.execRunner("brew", ["--version"], 6_000);
    if (brewCheck.exitCode === 0) {
      this.emit("installing-engine", 2, "正在通过 Homebrew 安装 OrbStack 轻量容器引擎…");
      const inst = await this.execRunner("brew", ["install", "--cask", "orbstack"], 300_000);
      if (inst.exitCode === 0) {
        await this.execRunner("open", ["-a", "OrbStack"], 10_000);
        if (await this.waitForDockerReady()) return { ok: true };
      }
    }
    return { ok: false, message: "未检测到运行中的 Docker / OrbStack。请安装 OrbStack 或 Docker Desktop 后重试。" };
  }

  private async ensureLinuxEngine(): Promise<{ ok: true } | { ok: false; message: string }> {
    const hasBin = await this.execRunner("/bin/sh", ["-c", "command -v docker"], 5_000);
    if (hasBin.exitCode === 0) {
      this.emit("starting-engine", 2, "正在启动本机 Docker 守护进程…");
      await this.execRunner("/bin/sh", ["-c", "systemctl start docker 2>/dev/null || pkexec systemctl start docker"], 30_000);
      if (await this.waitForDockerReady(15_000)) return { ok: true };
    } else {
      this.emit("installing-engine", 2, "正在自动安装并启动本机 Docker 引擎…");
      await this.execRunner(
        "pkexec",
        ["/bin/sh", "-c", "curl -fsSL https://get.docker.com | sh && systemctl enable --now docker"],
        300_000,
      );
      if (await this.waitForDockerReady(20_000)) return { ok: true };
    }
    return { ok: false, message: "未能自动启动 Linux Docker 引擎，请检查 docker 服务或当前用户权限。" };
  }

  async setup(): Promise<LocalBoxSetupOutcome> {
    if (this.inFlight !== null) return this.inFlight;
    const run = this.runSetup().finally(() => {
      if (this.inFlight === run) this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async runSetup(): Promise<LocalBoxSetupOutcome> {
    this.emit("detecting", 1, "正在检测本机虚拟化与容器环境…");
    let probe = await this.options.dockerBox.probeStatus();

    if (!probe.dockerAvailable) {
      const engineRes =
        this.platform === "win32"
          ? await this.ensureWindowsEngine()
          : this.platform === "darwin"
            ? await this.ensureMacEngine()
            : await this.ensureLinuxEngine();
      if (!engineRes.ok) {
        if ("reboot" in engineRes && engineRes.reboot) {
          const st = this.emit("reboot-required", 2, "需重启电脑完成虚拟化启用", {
            running: false,
            detail: engineRes.message,
          });
          return { ok: false, message: engineRes.message, setup: st };
        }
        const st = this.emit("error", 2, "容器环境配置失败", {
          running: false,
          error: engineRes.message,
        });
        return { ok: false, message: engineRes.message, setup: st };
      }
      probe = await this.options.dockerBox.probeStatus();
      if (!probe.dockerAvailable) {
        const msg = probe.error ?? "容器引擎已安装但尚未响应，请稍候片刻重试。";
        const st = this.emit("error", 2, "容器引擎尚未就绪", { running: false, error: msg });
        return { ok: false, message: msg, setup: st };
      }
    }

    this.emit("building-image", 3, "正在准备千机 Linux 虚拟桌面镜像（首次约需 1–3 分钟）…");
    const img = await this.options.dockerBox.ensureImageReady();
    if (!img.ok) {
      const msg = img.error ?? "准备虚拟桌面镜像失败";
      const st = this.emit("error", 3, "虚拟桌面镜像准备失败", { running: false, error: msg });
      return { ok: false, message: msg, setup: st };
    }

    this.emit("starting-container", 4, "正在启动虚拟桌面并连接实时画面…");
    const runningProbe = await this.options.dockerBox.ensureRunning();
    if (runningProbe.state !== "running") {
      const msg = runningProbe.error ?? "虚拟桌面容器启动失败，请查看 Docker 状态后重试。";
      const st = this.emit("error", 4, "虚拟桌面启动失败", { running: false, error: msg });
      return { ok: false, message: msg, setup: st };
    }

    const readyState = this.emit("ready", 4, "本地虚拟桌面已就绪", {
      running: false,
      detail: `容器 ${runningProbe.containerName} 运行中`,
    });
    return { ok: true, message: "本地虚拟桌面已配置完成并成功启动", setup: readyState };
  }
}

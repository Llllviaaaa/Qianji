/**
 * Local Docker Linux desktop (`box`) container lifecycle manager
 * (`packages/host/src/bot/computer/docker-box-manager.ts`).
 *
 * Launches `qianji-bot-box` with `--shm-size=1g`, persistent Docker volumes
 * (`qianji-box-home:/home/box`, `qianji-box-workspace:/workspace`), loopback-only
 * ephemeral port binding (`127.0.0.1::8443`), and a per-host random Bearer key.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { BotBoxLifecycle, BotBoxServicesState } from "@qianji/protocol";
import { testExecutionNodeHealth } from "./execution-gateway.ts";

export const DEFAULT_BOX_CONTAINER_NAME = "qianji-bot-box";
export const DEFAULT_BOX_IMAGE = process.env.QIANJI_BOX_IMAGE || process.env.ROKBOT_BOX_IMAGE || "qianji-box:local";
export const BOX_HOME_VOLUME = "qianji-box-home";
export const BOX_WORKSPACE_VOLUME = "qianji-box-workspace";

export interface DockerBoxProbeResult {
  dockerAvailable: boolean;
  state: BotBoxLifecycle;
  containerName: string;
  image: string;
  endpointUrl: string | null;
  token: string;
  services: BotBoxServicesState;
  error?: string;
}

export interface DockerBoxDriver {
  runDocker(args: readonly string[], timeoutMs?: number): Promise<{ exitCode: number; stdout: string; stderr: string }>;
}

export interface DockerBoxManagerOptions {
  dataDir: string;
  containerName?: string;
  image?: string;
  driver?: DockerBoxDriver;
  fetchFn?: typeof fetch;
  /** Optional direct endpoint override for deterministic in-process tests without Docker CLI. */
  localEndpointOverride?: () => { url: string; token: string } | null;
}

function defaultDockerDriver(): DockerBoxDriver {
  return {
    runDocker(args, timeoutMs = 20_000) {
      return new Promise((resolveCmd) => {
        execFile("docker", [...args], { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
          resolveCmd({
            exitCode: err ? (typeof err.code === "number" ? err.code : 1) : 0,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? (err ? err.message : "")),
          });
        });
      });
    },
  };
}

function loadOrCreateBoxToken(tokenFile: string): string {
  try {
    const existing = readFileSync(tokenFile, "utf8").trim();
    if (/^[A-Za-z0-9_-]{32,256}$/.test(existing)) return existing;
  } catch {
    // Generate fresh token below.
  }
  const fresh = randomBytes(36).toString("base64url");
  try {
    mkdirSync(dirname(tokenFile), { recursive: true });
    writeFileSync(tokenFile, `${fresh}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Non-fatal in read-only test roots.
  }
  return fresh;
}

function locateBoxDockerfile(): string | undefined {
  const candidates = [
    resolve(process.cwd(), "deploy", "box"),
    ...(typeof import.meta.dirname === "string"
      ? [resolve(import.meta.dirname, "..", "..", "..", "..", "..", "deploy", "box")]
      : []),
  ];
  return candidates.find((dir) => existsSync(join(dir, "Dockerfile")));
}

export class DockerBoxManager {
  readonly containerName: string;
  readonly image: string;
  private readonly driver: DockerBoxDriver;
  private readonly fetchFn: typeof fetch;
  private readonly tokenFile: string;
  private readonly localEndpointOverride?: () => { url: string; token: string } | null;

  constructor(options: DockerBoxManagerOptions) {
    this.containerName = options.containerName ?? DEFAULT_BOX_CONTAINER_NAME;
    this.image = options.image ?? DEFAULT_BOX_IMAGE;
    this.driver = options.driver ?? defaultDockerDriver();
    this.fetchFn = options.fetchFn ?? fetch;
    this.tokenFile = join(options.dataDir, "bot", "local-box-token");
    this.localEndpointOverride = options.localEndpointOverride;
  }

  get token(): string {
    return loadOrCreateBoxToken(this.tokenFile);
  }

  async probeStatus(): Promise<DockerBoxProbeResult> {
    const override = this.localEndpointOverride?.() ?? null;
    if (override) {
      const health = await testExecutionNodeHealth({
        url: override.url,
        token: override.token,
        timeoutMs: 4_000,
        fetchFn: this.fetchFn,
      });
      const services = health.services ?? { exec: false, windows: false, desktop: false };
      return {
        dockerAvailable: true,
        state: health.ok ? "running" : "error",
        containerName: this.containerName,
        image: this.image,
        endpointUrl: override.url,
        token: override.token,
        services,
        ...(health.ok ? {} : { error: health.error ?? "Local box gateway not ready" }),
      };
    }

    const version = await this.driver.runDocker(["version", "--format", "{{.Server.Version}}"], 4_000);
    if (version.exitCode !== 0 || version.stdout.trim() === "") {
      return {
        dockerAvailable: false,
        state: "unavailable",
        containerName: this.containerName,
        image: this.image,
        endpointUrl: null,
        token: this.token,
        services: { exec: false, windows: false, desktop: false },
        error: "未检测到运行中的 Docker 引擎。请启动 Docker Desktop，或在设置中配置远程执行节点。",
      };
    }

    const inspect = await this.driver.runDocker(
      ["inspect", this.containerName, "--format", "{{.State.Running}}|{{.Config.Image}}"],
      5_000,
    );
    if (inspect.exitCode !== 0) {
      return {
        dockerAvailable: true,
        state: "stopped",
        containerName: this.containerName,
        image: this.image,
        endpointUrl: null,
        token: this.token,
        services: { exec: false, windows: false, desktop: false },
      };
    }

    const [runningStr = "false", actualImage = this.image] = inspect.stdout.trim().split("|");
    if (runningStr !== "true") {
      return {
        dockerAvailable: true,
        state: "stopped",
        containerName: this.containerName,
        image: actualImage || this.image,
        endpointUrl: null,
        token: this.token,
        services: { exec: false, windows: false, desktop: false },
      };
    }

    const portOut = await this.driver.runDocker(["port", this.containerName, "8443/tcp"], 4_000);
    const portLine = portOut.stdout.trim().split(/\r?\n/)[0] ?? "";
    const portMatch = /:(\d+)$/.exec(portLine.trim());
    if (!portMatch?.[1]) {
      return {
        dockerAvailable: true,
        state: "error",
        containerName: this.containerName,
        image: actualImage || this.image,
        endpointUrl: null,
        token: this.token,
        services: { exec: false, windows: false, desktop: false },
        error: "容器已运行但未映射本地 8443 网关端口",
      };
    }

    const endpointUrl = `http://127.0.0.1:${portMatch[1]}`;
    const health = await testExecutionNodeHealth({
      url: endpointUrl,
      token: this.token,
      timeoutMs: 4_000,
      fetchFn: this.fetchFn,
    });
    const services = health.services ?? { exec: false, windows: false, desktop: false };
    return {
      dockerAvailable: true,
      state: health.ok ? "running" : "starting",
      containerName: this.containerName,
      image: actualImage || this.image,
      endpointUrl,
      token: this.token,
      services,
      ...(health.ok ? {} : { error: health.error }),
    };
  }

  private async ensureImageReady(): Promise<{ ok: boolean; error?: string }> {
    const inspectImg = await this.driver.runDocker(["image", "inspect", this.image, "--format", "{{.Id}}"], 5_000);
    if (inspectImg.exitCode === 0 && inspectImg.stdout.trim() !== "") return { ok: true };

    const dockerContext = locateBoxDockerfile();
    if (dockerContext) {
      const built = await this.driver.runDocker(["build", "-t", this.image, dockerContext], 300_000);
      if (built.exitCode === 0) return { ok: true };
      return { ok: false, error: built.stderr.trim() || "构建本地虚拟桌面镜像失败" };
    }

    const pulled = await this.driver.runDocker(["pull", this.image], 300_000);
    if (pulled.exitCode === 0) return { ok: true };
    return { ok: false, error: pulled.stderr.trim() || `未找到镜像 ${this.image} 且缺少 deploy/box/Dockerfile` };
  }

  async start(): Promise<{ ok: boolean; message: string; probe: DockerBoxProbeResult }> {
    if (this.localEndpointOverride?.()) {
      const probe = await this.probeStatus();
      return { ok: probe.state === "running", message: probe.state === "running" ? "虚拟电脑运行中" : (probe.error ?? "启动失败"), probe };
    }

    const current = await this.probeStatus();
    if (!current.dockerAvailable) {
      return { ok: false, message: current.error ?? "Docker 未就绪", probe: current };
    }
    if (current.state === "running") {
      return { ok: true, message: "本地虚拟电脑已在运行", probe: current };
    }

    const exists = await this.driver.runDocker(["inspect", this.containerName, "--format", "{{.Id}}"], 5_000);
    if (exists.exitCode === 0 && exists.stdout.trim() !== "") {
      const started = await this.driver.runDocker(["start", this.containerName], 30_000);
      if (started.exitCode !== 0) {
        return { ok: false, message: started.stderr.trim() || "启动已有容器失败", probe: await this.probeStatus() };
      }
      return { ok: true, message: "已启动本地 Docker 虚拟电脑容器", probe: await this.probeStatus() };
    }

    const img = await this.ensureImageReady();
    if (!img.ok) {
      return { ok: false, message: img.error ?? "准备桌面镜像失败", probe: await this.probeStatus() };
    }

    const runRes = await this.driver.runDocker(
      [
        "run",
        "-d",
        "--name",
        this.containerName,
        "--init",
        "--restart",
        "unless-stopped",
        "--shm-size=1g",
        "-p",
        "127.0.0.1::8443",
        "-e",
        `QIANJI_NODE_TOKEN=${this.token}`,
        "-v",
        `${BOX_HOME_VOLUME}:/home/box`,
        "-v",
        `${BOX_WORKSPACE_VOLUME}:/workspace`,
        this.image,
      ],
      60_000,
    );
    if (runRes.exitCode !== 0) {
      return { ok: false, message: runRes.stderr.trim() || "创建 Docker 虚拟电脑容器失败", probe: await this.probeStatus() };
    }
    return { ok: true, message: "已创建并启动本地 Docker 虚拟电脑", probe: await this.probeStatus() };
  }

  async stop(): Promise<{ ok: boolean; message: string; probe: DockerBoxProbeResult }> {
    if (this.localEndpointOverride?.()) {
      return { ok: true, message: "测试端点不可停止", probe: await this.probeStatus() };
    }
    const res = await this.driver.runDocker(["stop", this.containerName], 25_000);
    const probe = await this.probeStatus();
    return {
      ok: res.exitCode === 0 || probe.state === "stopped",
      message: res.exitCode === 0 ? "已停止本地虚拟电脑容器" : (res.stderr.trim() || "停止容器失败"),
      probe,
    };
  }

  async restart(): Promise<{ ok: boolean; message: string; probe: DockerBoxProbeResult }> {
    if (this.localEndpointOverride?.()) {
      const probe = await this.probeStatus();
      return { ok: probe.state === "running", message: "已刷新本地虚拟电脑连接", probe };
    }
    const res = await this.driver.runDocker(["restart", this.containerName], 30_000);
    if (res.exitCode !== 0) return this.start();
    return { ok: true, message: "已重启本地虚拟电脑容器", probe: await this.probeStatus() };
  }

  async recreate(): Promise<{ ok: boolean; message: string; probe: DockerBoxProbeResult }> {
    if (this.localEndpointOverride?.()) {
      return { ok: true, message: "测试端点已就绪", probe: await this.probeStatus() };
    }
    await this.driver.runDocker(["rm", "-f", this.containerName], 20_000);
    return this.start();
  }
}

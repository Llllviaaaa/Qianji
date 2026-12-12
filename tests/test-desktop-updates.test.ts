import { describe, expect, it, vi } from "vitest";
import { DesktopUpdates, type UpdatePorts } from "../src/lib/desktopUpdates";

const release = { version: "0.5.0", notes: "新增便笺板", cached: false };
function fixture(overrides: Partial<UpdatePorts> = {}) {
  let store: string | null = null;
  const ports: UpdatePorts = {
    version: async () => "0.4.0",
    check: vi.fn(async () => release),
    download: vi.fn(async (_v, progress) => progress({ downloaded: 20, total: 100 })),
    install: vi.fn(async () => undefined),
    active: () => false,
    read: () => store,
    save: (_key, value) => { store = value; },
    ...overrides,
  };
  const controller = new DesktopUpdates(ports);
  controller.configure("auto", false);
  return { controller, ports };
}

describe("desktop update lifecycle", () => {
  it("deduplicates automatic checks, downloads without installing and waits for a user action", async () => {
    const { controller, ports } = fixture();
    await Promise.all([controller.check(), controller.check()]);
    expect(ports.check).toHaveBeenCalledTimes(1);
    expect(ports.download).toHaveBeenCalledTimes(1);
    expect(controller.get()).toMatchObject({ phase: "ready", notice: "ready", progress: { downloaded: 20 } });
    await controller.install();
    expect(ports.install).not.toHaveBeenCalled();
    controller.dismiss();
    controller.show();
    await Promise.all([controller.install(), controller.install()]);
    expect(ports.install).toHaveBeenCalledTimes(1);
    expect(ports.install).toHaveBeenCalledWith("0.5.0");
  });

  it("checks only when requested in manual mode and never in safe mode", async () => {
    const { controller, ports } = fixture();
    controller.configure("auto", true);
    await controller.check();
    await controller.check(true);
    expect(controller.get().error).toContain("安全模式");
    controller.configure("manual", false);
    await controller.check();
    expect(ports.check).not.toHaveBeenCalled();
    await controller.check(true);
    expect(ports.check).toHaveBeenCalledTimes(1);
    expect(ports.download).not.toHaveBeenCalled();
  });

  it("offers the download in notify mode and lets the user retry a failed transfer", async () => {
    const { controller, ports } = fixture();
    controller.configure("notify", false);
    await controller.check();
    expect(controller.get().notice).toBe("available");
    controller.show();
    expect(ports.download).not.toHaveBeenCalled();
    vi.mocked(ports.download).mockRejectedValueOnce("签名错误");
    await controller.download();
    expect(controller.get()).toMatchObject({ phase: "available", error: "签名错误" });
    await controller.download();
    expect(controller.get().phase).toBe("ready");
  });

  it("protects running tasks, reuses verified cache and only reports actual upgrades once", async () => {
    let busy = true;
    const { controller, ports } = fixture({ active: () => busy, check: async () => ({ ...release, cached: true }) });
    await controller.check();
    controller.show();
    await controller.install();
    expect(controller.get().error).toContain("任务");
    expect(ports.install).not.toHaveBeenCalled();
    expect(ports.download).not.toHaveBeenCalled();
    busy = false;
    await controller.install();
    ports.version = async () => release.version;
    const after = new DesktopUpdates(ports);
    await after.initialize();
    expect(after.get()).toMatchObject({ notice: "updated", installedNotes: release.notes });
    const again = new DesktopUpdates(ports);
    await again.initialize();
    expect(again.get().notice).toBeUndefined();
  });

  it("distinguishes a cancelled installer and an older version from a successful update", async () => {
    const { controller, ports } = fixture();
    await controller.check();
    controller.show();
    await controller.install();
    const cancelled = new DesktopUpdates(ports);
    await cancelled.initialize();
    expect(cancelled.get().notice).toBe("interrupted");
    ports.version = async () => "0.3.0";
    const downgraded = new DesktopUpdates(ports);
    await downgraded.initialize();
    expect(downgraded.get().notice).toBeUndefined();
  });

  it("never claims to be up to date when the manifest is unavailable", async () => {
    const { controller, ports } = fixture();
    vi.mocked(ports.check).mockRejectedValueOnce("更新清单不可用").mockResolvedValueOnce(null);
    await controller.check();
    expect(controller.get()).toMatchObject({ phase: "error", error: "更新清单不可用", notice: undefined });
    expect(controller.get().checkedAt).toBeUndefined();
    await controller.check(true);
    expect(controller.get().phase).toBe("current");
    expect(ports.download).not.toHaveBeenCalled();
  });
});

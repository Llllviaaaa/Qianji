import { Context } from "@deepseek-ai/cordis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerService } from "../src/kernel/services/composerService";
import { NavigationService } from "../src/kernel/services/navigationService";
import { SessionService } from "../src/kernel/services/sessionService";
import { agent } from "../src/lib/agent";
import { useAppStore } from "../src/store";

const cwd = "D:/current";
const session = (id: string) => ({ sessionId: id, sessionFile: `harness:${id}`, cwd });
const original = useAppStore.getState();

describe("forget a removed conversation without replacing an unrelated route or draft", () => {
  let root: Context;
  beforeEach(async () => {
    useAppStore.setState({ ...session("old"), runtimeId: null, connection: "disconnected" });
    root = new Context();
    await root.plugin(NavigationService, { onSwitchSession: () => undefined });
    await root.plugin(ComposerService);
    root.composerService.setDraft("typing at home", "__draft__");
    root.composerService.setDraft("typed before archiving", "old");
  });
  afterEach(async () => {
    await root.fiber.dispose();
    vi.restoreAllMocks();
    useAppStore.setState(original, true);
  });

  it.each(["plugins", "plugin:tools"] as const)("keeps %s open then returns to a clean home", view => {
    const nav = root.navigationService;
    nav.setHubView(view);
    nav.forgetSessions(["harness:old"]);
    expect(nav.getSnapshot()).toMatchObject({ hubView: view, draftMode: true, canGoBack: false });
    expect(useAppStore.getState()).toMatchObject({ sessionId: null, sessionFile: null });
    nav.setHubView(null);
    expect(nav.getSnapshot().activeRoute.kind).toBe("home");
    expect(root.composerService.getDraft()).toBe("typing at home");
    expect(root.composerService.getDraft("old")).toBe("typed before archiving");
    expect(nav.goBack()).toBe(false);
  });

  it("replaces the active route in place and keeps the forward stack intact", () => {
    const nav = root.navigationService;
    nav.setHubView("plugins");
    nav.goBack({ syncStore: false });
    nav.forgetSessions(["harness:old"]);
    expect(nav.getSnapshot()).toMatchObject({
      activeRoute: { kind: "home", workspace: cwd }, canGoBack: false, canGoForward: true, draftMode: true,
    });
    expect(nav.goForward()).toBe(true);
    expect(nav.goBack()).toBe(true);
    expect(nav.getSnapshot().activeRoute.kind).toBe("home");
  });

  it("does not disconnect a task selected while the previous deletion awaits abort", async () => {
    await root.plugin(SessionService);
    const disconnect = vi.fn(async () => {});
    let done = () => {};
    const pending = new Promise<void>(resolve => { done = resolve; });
    useAppStore.setState({ runtimeId: "first", abort: () => pending, disconnect });
    vi.spyOn(agent, "deleteSession").mockResolvedValue(undefined);
    vi.spyOn(agent, "listSessions").mockResolvedValue([]);
    const deleting = root.sessionService.deleteSession("harness:old");
    useAppStore.setState({ ...session("new"), runtimeId: "second", connection: "running" });
    root.composerService.setDraft("not sent");
    done();
    await deleting;
    root.navigationService.forgetSessions(["harness:old"]);
    expect(disconnect).not.toHaveBeenCalled();
    expect(root.navigationService.getSnapshot().activeRoute).toEqual({ kind: "session", cwd, file: "harness:new" });
    expect(root.composerService.getDraft()).toBe("not sent");
    expect(useAppStore.getState().runtimeId).toBe("second");
  });
});

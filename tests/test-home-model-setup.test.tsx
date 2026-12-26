import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeModelSetup } from "../src/builtin-plugins/core-home/HomeModelSetup";

const client = vi.hoisted(() => ({
  navigation: vi.fn(), session: vi.fn(), rpc: vi.fn(), query: vi.fn(), openSettings: vi.fn(),
}));
vi.mock("@qianji/client", () => ({
  useFrontendService: () => ({ openSettings: client.openSettings }),
  useNavigationState: client.navigation,
  useSessionState: client.session,
  useRpcState: client.rpc,
  useHostRpcQuery: client.query,
}));

const empty = { data: { providers: [] }, loading: false, error: null };
const noModel = { model: null, availableModels: [], isSwitchingModel: false, connection: "running" };
const render = () => renderToStaticMarkup(<HomeModelSetup />);

beforeEach(() => {
  vi.resetAllMocks();
  client.navigation.mockReturnValue({ shellMode: "agent", settingsOpen: false });
  client.session.mockReturnValue(noModel);
  client.rpc.mockReturnValue({ connected: true, reconnectCount: 0 });
  client.query.mockReturnValue(empty);
});

describe("home model setup", () => {
  it("shows a setup action only after the host confirms both registries are empty", () => {
    expect(render()).toContain("连接模型，开始对话");
    expect(client.query.mock.calls.map(([method]) => method)).toEqual(["provider.list", "provider.configs"]);
    expect(client.openSettings).not.toHaveBeenCalled();
  });

  it.each([
    { loading: true },
    { error: "网络中断" },
    { data: undefined },
    { data: { providers: [{ id: "local", keySource: "none" }] } },
    { data: { providers: [{ id: "custom", keySource: "environment", models: [] }] } },
  ])("hides during inconclusive or configured responses %j", patch => {
    client.query.mockReturnValueOnce({ ...empty, ...patch }).mockReturnValueOnce(empty);
    expect(render()).toBe("");
    client.query.mockReturnValueOnce(empty).mockReturnValueOnce({ ...empty, ...patch });
    expect(render()).toBe("");
  });

  it("does not check other registries during startup, selection, disconnects or settings", () => {
    for (const patch of [
      { connection: "starting" }, { connection: "exited" }, { isSwitchingModel: true },
      { model: { id: "m" } }, { availableModels: [{ id: "local" }] },
    ]) {
      client.session.mockReturnValueOnce({ ...noModel, ...patch });
      expect(render()).toBe("");
    }
    client.rpc.mockReturnValueOnce({ connected: false });
    expect(render()).toBe("");
    client.navigation.mockReturnValueOnce({ shellMode: "agent", settingsOpen: true });
    expect(render()).toBe("");
    client.navigation.mockReturnValueOnce({ shellMode: "bot", settingsOpen: false });
    expect(render()).toBe("");
    expect(client.query).not.toHaveBeenCalled();
  });
});

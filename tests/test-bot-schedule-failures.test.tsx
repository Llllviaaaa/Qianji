import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botUiStore, botDataStore, patchBotUi } from "../src/builtin-plugins/bot-mode/botUiAtoms";
import { useBotScheduleManager } from "../src/builtin-plugins/bot-mode/botScheduleStore";

const rpc = vi.hoisted(() => ({ call: vi.fn(), showToast: vi.fn() }));
vi.mock("@qianji/client", () => ({
  useBotRpcService: () => rpc,
  useFrontendService: (name: string) => name === "navigationService" ? rpc : undefined,
}));

const initialUi = botUiStore.get();
const snapshot = botDataStore.get();
const task = { id: "sample", name: "检查", prompt: "检查", enabled: true, cronOrInterval: "工作日 09:00" };
const patrol = { ...task, id: "heartbeat", isHeartbeat: true };

function manager() {
  const captured: ReturnType<typeof useBotScheduleManager>[] = [];
  function Capture() {
    captured.push(useBotScheduleManager());
    return null;
  }
  renderToStaticMarkup(createElement(Capture));
  return captured[0];
}

afterEach(() => {
  botUiStore.set(initialUi);
  botDataStore.set(snapshot);
  vi.resetAllMocks();
});

describe("schedule actions wait for the host", () => {
  it("preserves the selected task and switches on rejected edits, deletion and runs", async () => {
    patchBotUi({ scheduledTasks: [task, patrol], selectedScheduledTaskId: task.id });
    rpc.call.mockRejectedValue(new Error("连接中断"));
    const api = manager();
    expect(await api.deleteTask(task.id)).toBe(false);
    await api.toggleTaskEnabled(task);
    await api.toggleTaskEnabled(patrol);
    expect(await api.saveTask({ name: "修改", prompt: "修改" })).toBeNull();
    await api.runTaskNow(patrol);
    await api.runTaskNow(task);
    expect(botUiStore.get().selectedScheduledTaskId).toBe(task.id);
    expect(botUiStore.get().scheduledTasks).toEqual([task, patrol]);
    expect(botDataStore.get().pacing).toEqual(snapshot.pacing);
    expect(rpc.showToast).toHaveBeenCalledTimes(6);
    expect(rpc.showToast.mock.calls.every(([text, kind]) => text.includes("连接中断") && kind === "error")).toBe(true);
  });

  it("does not show a successful patrol when the host declines it", async () => {
    rpc.call.mockResolvedValue({ triggered: false, summary: "专注模式中" });
    await manager().runTaskNow(patrol);
    expect(rpc.showToast).toHaveBeenCalledWith(expect.stringContaining("专注模式中"), "error");
  });

  it("only clears the row when deletion succeeds", async () => {
    patchBotUi({ scheduledTasks: [task], selectedScheduledTaskId: task.id });
    let finish = (_value: object) => {};
    rpc.call.mockImplementation(() => new Promise<object>((resolve) => { finish = resolve; }));
    const done = manager().deleteTask(task.id);
    expect(botUiStore.get().scheduledTasks).toEqual([task]);
    expect(rpc.showToast).not.toHaveBeenCalled();
    finish({});
    expect(await done).toBe(true);
    expect(botUiStore.get().scheduledTasks).toEqual([]);
    expect(rpc.showToast).toHaveBeenCalledWith("已删除预定任务", "info");
  });
});

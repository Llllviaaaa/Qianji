import { afterEach, describe, expect, it, vi } from "vitest";
import { agent } from "../src/lib/agent";
import { useWorkbenchLayoutStore as layout } from "../src/store/workbenchLayoutStore";
import { WorkbenchSessions } from "../src/store/workbenchSessions";
import { createSessionBuffers, useWorkbenchStore as wb } from "../src/store/workbenchStore";

const cwd = "D:/demo";
const path = "notes.txt";
const first = "D:/sessions/one.jsonl";
const second = "D:/sessions/two.jsonl";
const loaded = (text: string) => ({ text, path, fileName: path, size: text.length, truncated: false, isBinary: false });
function pending<T>() {
  let ready: (value: T) => void = () => {};
  const result = new Promise<T>(resolve => { ready = resolve; });
  return { result, ready };
}

afterEach(() => {
  wb.setState({ ...wb.getInitialState(), ...createSessionBuffers() }, true);
  layout.setState(layout.getInitialState(), true);
  vi.restoreAllMocks();
});

describe("workbench session ownership", () => {
  it("applies out-of-order reads to the original buffer, even for the same path in one workspace", async () => {
    const sessions = new WorkbenchSessions(cwd, first, 596);
    const earlier = pending<ReturnType<typeof loaded>>();
    vi.spyOn(agent, "readWorkspaceFile").mockReturnValueOnce(earlier.result).mockResolvedValueOnce(loaded("second"));
    const loading = wb.getState().openFile(cwd, path);
    const a = wb.getState().sessionScope;
    layout.getState().setFileDrawerOpen(false);
    expect(sessions.switchTo(cwd, second, 700, false)).toBe(596);
    expect(layout.getState().openPanes).toEqual([]);
    expect(wb.getState().sessionScope).not.toBe(a);
    await wb.getState().openFile(cwd, path);
    wb.getState().updateFileContent(path, "second changes", cwd);
    earlier.ready(loaded("first"));
    await loading;
    expect(wb.getState().openFiles[0]).toMatchObject({ content: "second changes", savedContent: "second" });
    expect(sessions.switchTo(cwd, first, 572, false)).toBe(700);
    expect(wb.getState().sessionScope).toBe(a);
    expect(wb.getState().openFiles[0]).toMatchObject({ content: "first", loading: false });
    expect(layout.getState().fileDrawerOpen).toBe(false);
    expect(sessions.switchTo(cwd, second, 685, false)).toBe(572);
    expect(wb.getState().openFiles[0].content).toBe("second changes");
  });

  it("preserves edits typed during an asynchronous save across a switch", async () => {
    const sessions = new WorkbenchSessions(cwd, first, 596);
    const write = pending<void>();
    vi.spyOn(agent, "readWorkspaceFile").mockResolvedValue(loaded("disk"));
    vi.spyOn(agent, "writeWorkspaceFile").mockReturnValueOnce(write.result);
    await wb.getState().openFile(cwd, path);
    wb.getState().updateFileContent(path, "save this", cwd);
    const saving = wb.getState().saveFile(cwd, path);
    wb.getState().updateFileContent(path, "keep editing", cwd);
    sessions.switchTo(cwd, second, 615, false);
    await wb.getState().openFile(cwd, path);
    write.ready(undefined);
    expect(await saving).toBe(true);
    expect(wb.getState().openFiles[0].savedContent).toBe("disk");
    sessions.switchTo(cwd, first, 600, false);
    expect(wb.getState().openFiles[0]).toMatchObject({ content: "keep editing", savedContent: "save this", saving: false });
  });

  it("adopts a new task on first send but never hands its draft to an existing conversation", () => {
    const sessions = new WorkbenchSessions("", null, 596);
    const scope = wb.getState().sessionScope;
    wb.getState().openPreview("http://localhost:8020/");
    sessions.switchTo(cwd, first, 596, false);
    expect(wb.getState().previewUrl).toBe("");
    sessions.switchTo("", null, 596, false);
    expect(wb.getState().sessionScope).toBe(scope);
    sessions.switchTo(cwd, null, 596, false);
    sessions.switchTo(cwd, second, 596, true);
    expect(wb.getState().sessionScope).toBe(scope);
    expect(wb.getState().previewUrl).toBe("http://localhost:8020/");
    sessions.switchTo(cwd, null, 596, false);
    expect(wb.getState().previewUrl).toBe("");
    expect(wb.getState().sessionScope).not.toBe(scope);
  });
});

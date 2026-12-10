import { describe, expect, it, vi } from "vitest";
import { handleDialogShortcut, submitOnFieldKey } from "../src/builtin-plugins/core-conversation/conversationHelpers";

const keyEvent = (key: string, extra: { ctrlKey?: boolean; shiftKey?: boolean; isComposing?: boolean } = {}) => ({
  key,
  altKey: false,
  ctrlKey: extra.ctrlKey ?? false,
  metaKey: false,
  shiftKey: extra.shiftKey ?? false,
  nativeEvent: { isComposing: extra.isComposing ?? false },
  preventDefault: vi.fn(),
});

describe("approval dialog shortcuts", () => {
  const choice = { method: "select", options: ["a", "b"] };

  const press = (request: { method: string; options?: string[] }, event: ReturnType<typeof keyEvent>) => {
    const cancel = vi.fn();
    const select = vi.fn();
    handleDialogShortcut(request, event, cancel, select);
    return { cancel, select, event };
  };

  it("cancels on Escape in any dialog", () => {
    const { cancel, event } = press({ method: "confirm" }, keyEvent("Escape"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it("picks an option by its number", () => {
    expect(press(choice, keyEvent("2")).select).toHaveBeenCalledWith("b");
  });

  it("leaves other keys alone", () => {
    for (const [request, event] of [
      [choice, keyEvent("3")],
      [choice, keyEvent("0")],
      [choice, keyEvent("1", { ctrlKey: true })],
      [{ method: "input" }, keyEvent("1")],
    ] as const) {
      const { cancel, select } = press(request, event);
      expect(cancel).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
  });
});

describe("approval text field submit key", () => {
  const submits = (method: string, event: ReturnType<typeof keyEvent>) => {
    const submit = vi.fn();
    submitOnFieldKey(method, event, submit);
    return submit.mock.calls.length === 1;
  };

  it("is Enter in a one-line field and Ctrl+Enter in the editor", () => {
    expect(submits("input", keyEvent("Enter"))).toBe(true);
    expect(submits("input", keyEvent("Enter", { shiftKey: true }))).toBe(false);
    expect(submits("editor", keyEvent("Enter"))).toBe(false);
    expect(submits("editor", keyEvent("Enter", { ctrlKey: true }))).toBe(true);
  });

  it("waits while an input method is composing", () => {
    expect(submits("input", keyEvent("Enter", { isComposing: true }))).toBe(false);
  });
});

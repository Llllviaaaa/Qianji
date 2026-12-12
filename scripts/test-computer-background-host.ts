/** Called by test-computer-background.ps1 with a dedicated non-activating form. */
import { readFileSync } from "node:fs";
import { Context } from "@deepseek-ai/cordis";
import * as computer from "@qianji/computer";
import { Sessions } from "@qianji/session";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";

const fixture = JSON.parse(readFileSync(0, "utf8")) as computer.WindowTarget & { helper: string; title: string };
if (!/^Qianji fixture [a-f0-9]{32}$/.test(fixture.title)) throw new Error("Expected the test form");
const ctx = new Context();
const timings: Record<string, number[]> = {};
try {
  await ctx.plugin(Sessions);
  await ctx.plugin(Ui);
  await ctx.plugin(Tools);
  await ctx.plugin(computer, { helper: fixture.helper, confirmActions: false });
  const cwd = process.cwd();
  const session = ctx.sessions.create({ cwd });
  let seq = 0;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const start = performance.now();
    const output = await ctx.tools.execute({ id: String(++seq), name: "computer_" + name, args },
      { sessionId: session.id, cwd, signal: AbortSignal.timeout(5_000) });
    (timings[name] ??= []).push(Math.round(performance.now() - start));
    if (output.isError) throw new Error(`computer_${name} failed: ${JSON.stringify(output.content[0])}`);
    return output.details as { processId: number; windowTitle: string; elements: computer.ElementInfo[] };
  };
  const state = await call("start", { sourceId: "window:" + fixture.windowHandle, mode: "control" });
  if (state.processId !== fixture.processId || state.windowTitle !== fixture.title) throw new Error("Wrong test window");
  let finalText = "";
  for (let i = 0; i < 5; i++) {
    const { elements } = await call("inspect");
    const field = elements.find((element) => element.name === "Fixture input");
    const button = elements.find((element) => element.name === "Copy to label");
    if (!field || !button) throw new Error("Missing fixture controls");
    finalText = `后台输入 ✓ ${i}`;
    await call("type", { ref: field.ref, text: finalText });
    await call("click", { ref: button.ref });
  }
  const { elements } = await call("inspect");
  if (!elements.some((element) => element.name === finalText)) throw new Error("Expected updated label");
  await call("stop");
  console.log(JSON.stringify({ ok: true, timings, finalText }));
} finally {
  await ctx.fiber.dispose();
}

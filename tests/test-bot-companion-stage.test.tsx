/**
 * The companion on the Bot's stage: which task phase the choreographer resolves, which avatar
 * state that shows, how the stage and hero render it, and the avatar settings.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { BotAvatarPresetId } from "@qianji/protocol";
import { normalizeAvatarPreset } from "../packages/bot/src/defaults.ts";
import { BotAvatarSettings } from "../src/builtin-plugins/bot-mode/avatar/BotAvatarSettings";
import {
  HALFBEAT_CHARACTER_IDS,
  HALFBEAT_COAT_IDS,
  presetOfCharacter,
  presetOfLook,
  resolveHalfbeatCharacter,
  resolveHalfbeatLook,
  stateOfTaskPhase,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatLook";
import {
  HALFBEAT_STATE_LABELS,
  type HalfbeatCharacterId,
  type HalfbeatCoatId,
} from "../src/builtin-plugins/bot-mode/avatar/halfbeatData";
import { BotChatHeroStage } from "../src/builtin-plugins/bot-mode/BotCharacterStage";
import { BotCompanionPanel } from "../src/builtin-plugins/bot-mode/BotCompanionPanel";
import { triggerCharacterPoke } from "../src/builtin-plugins/bot-mode/botCharacterState";
import {
  botDataStore,
  botUiStore,
  FALLBACK_BOT_SNAPSHOT,
  INITIAL_BOT_UI_STATE,
  patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import {
  extractLiveSessionToolActivity,
  nextJustReplied,
  resolveTaskCompanionPresence,
  setHoveredHeroTaskPreview,
  type CompanionTaskPhaseId,
} from "../src/builtin-plugins/bot-mode/botTaskChoreographer";

const EMOJI_RE = /\p{Extended_Pictographic}/u;
const PLUSHIE_SLOP_RE = /毛茸茸|耳朵都要被揉热|绒偶|玩偶/;

/** The preset ids and the avatar's looks are one list: this fails to compile when they drift apart. */
type PresetLooks = Exclude<BotAvatarPresetId, "custom">;
type LookPresets = HalfbeatCharacterId | `${HalfbeatCharacterId}-${HalfbeatCoatId}`;
const presetsAreLooks: [PresetLooks] extends [LookPresets]
  ? [LookPresets] extends [PresetLooks]
    ? true
    : false
  : false = true;

const APPROVAL = {
  id: "ap-1",
  title: "发送周报草稿",
  summary: "向频道同步进展",
  commandSignature: "slack.post",
  createdAt: 1_700_000_000,
  expiresAt: 1_800_000_000,
};

describe("Bot companion stage", () => {
  afterEach(() => {
    setHoveredHeroTaskPreview(null);
    botUiStore.set(INITIAL_BOT_UI_STATE);
    botDataStore.set(FALLBACK_BOT_SNAPSHOT);
  });

  it("maps live session tool calls, pending approvals and hover previews to task phases", () => {
    const readAct = extractLiveSessionToolActivity([
      { role: "user", content: "检查依赖" },
      { role: "assistant", toolCalls: [{ name: "read_file", status: "running", args: { Path: "D:/repo/package.json" } }] },
    ]);
    expect(readAct.toolPhase).toBe("tool-reading");
    expect(readAct.activeToolLabel).toBe("正在查阅 · package.json");
    expect(readAct.isRunningTool).toBe(true);

    const editAct = extractLiveSessionToolActivity([
      { role: "assistant", toolCalls: [{ name: "edit_file", status: "running", args: { path: "src/BotStage.tsx" } }] },
    ]);
    expect(editAct.toolPhase).toBe("tool-editing");
    expect(editAct.activeToolLabel).toBe("正在编写 · BotStage.tsx");

    const cmdDoneAct = extractLiveSessionToolActivity([
      {
        role: "assistant",
        toolCalls: [
          { name: "edit_file", status: "completed", args: { path: "src/a.ts" } },
          { name: "run_command", status: "completed", args: { CommandLine: "npm test" } },
        ],
      },
    ]);
    expect(cmdDoneAct.toolPhase).toBe("tool-command");
    expect(cmdDoneAct.completedToolCount).toBe(2);

    const streamPresence = resolveTaskCompanionPresence({
      ui: INITIAL_BOT_UI_STATE, snapshot: FALLBACK_BOT_SNAPSHOT, isStreaming: true, toolActivity: editAct,
    });
    expect(streamPresence.phase).toBe("tool-editing");
    expect(streamPresence.expression).toBe("focused");

    const donePresence = resolveTaskCompanionPresence({
      ui: INITIAL_BOT_UI_STATE, snapshot: FALLBACK_BOT_SNAPSHOT, justReplied: true, toolActivity: cmdDoneAct,
    });
    expect(donePresence.phase).toBe("task-completed");
    expect(donePresence.action).toBe("celebrate");
    expect(donePresence.speechText).toContain("2 步工具操作");

    const approvalSnapshot = { ...FALLBACK_BOT_SNAPSHOT, pendingApprovals: [APPROVAL] };
    const approvalPresence = resolveTaskCompanionPresence({ ui: INITIAL_BOT_UI_STATE, snapshot: approvalSnapshot });
    expect(approvalPresence.phase).toBe("awaiting-approval");
    expect(approvalPresence.quickActions[0]?.id).toBe("approve-first");

    setHoveredHeroTaskPreview({
      id: "patrol", expression: "patrol", action: "scan",
      badgeLabelZh: "准备执行 · 主动巡检", speechText: "现在扫描工作区变更、待办与环境健康吗？",
    });
    const hoverPresence = resolveTaskCompanionPresence({ ui: INITIAL_BOT_UI_STATE, snapshot: approvalSnapshot });
    expect(hoverPresence.phase).toBe("hover-preview");
    expect(hoverPresence.expression).toBe("patrol");
  });

  it("shows a finished task only in the session whose reply just ended", () => {
    const a = (isStreaming: boolean) => ({ sessionFile: "bot-a.jsonl", isStreaming });
    const b = (isStreaming: boolean) => ({ sessionFile: "bot-b.jsonl", isStreaming });
    expect(nextJustReplied(a(true), { ...a(false), paused: false })).toBe("enter");
    expect(nextJustReplied(a(false), { ...a(false), paused: false })).toBe("keep");
    expect(nextJustReplied(a(false), { ...a(true), paused: false })).toBe("clear");
    expect(nextJustReplied(a(true), { ...a(false), paused: true })).toBe("clear");
    // Switching Bots drops the last Bot's finished task, and is not itself a reply ending
    expect(nextJustReplied(a(false), { ...b(false), paused: false })).toBe("clear");
    expect(nextJustReplied(a(true), { ...b(false), paused: false })).toBe("clear");
    expect(nextJustReplied(b(false), { ...b(false), paused: false })).toBe("keep");
  });

  it("shows the avatar state the task phase asks for, and leaves the rest to the expression", () => {
    const expected: ReadonlyArray<readonly [CompanionTaskPhaseId, string]> = [
      ["awaiting-approval", "waiting"],
      ["task-error", "blocked"],
      ["task-completed", "done"],
      ["tool-editing", "working"],
      ["tool-command", "working"],
      ["tool-reading", "clue"],
      ["tool-web", "clue"],
      ["patrol-running", "working"],
      ["thinking-stream", "thinking"],
      ["listening-draft", "thinking"],
    ];
    for (const [phase, state] of expected) expect(stateOfTaskPhase(phase, "calm")).toBe(state);

    // A phase that says nothing about the work lets a poke (a happy expression) through.
    expect(stateOfTaskPhase("idle-ready", "happy")).toBe("wink");
    expect(stateOfTaskPhase("idle-ready", "calm")).toBe("idle");
    expect(stateOfTaskPhase(undefined, undefined)).toBe("idle");
    // A pending approval is not covered up by the happy face the choreographer gives it.
    expect(stateOfTaskPhase("awaiting-approval", "happy")).toBe("waiting");
    for (const [, state] of expected) expect(Object.keys(HALFBEAT_STATE_LABELS)).toContain(state);
  });

  it("keeps the preset ids, the looks and the older preset names in step", () => {
    expect(presetsAreLooks).toBe(true);
    for (const character of HALFBEAT_CHARACTER_IDS) {
      // every character the picker can store survives the host's normalisation unchanged
      const stored = presetOfCharacter(character);
      expect(normalizeAvatarPreset(stored)).toBe(stored);
      expect(resolveHalfbeatCharacter(stored)).toBe(character);
      for (const coat of HALFBEAT_COAT_IDS) {
        const look = presetOfLook({ character, coat });
        expect(normalizeAvatarPreset(look)).toBe(look);
      }
    }
    expect(normalizeAvatarPreset("custom")).toBe("custom");
    // What earlier versions stored reads as the same look in both places.
    for (const legacy of ["alabaster-felt", "warm-felt", "plush-ears", "flare", "candy", "kite-tide", "bell-ube"]) {
      const host = normalizeAvatarPreset(legacy);
      expect(host).not.toBe("custom");
      expect(presetOfLook(resolveHalfbeatLook(legacy))).toBe(host);
    }
    for (const odd of ["nonsense", "kite-", "comet-felt", "KITE-tide", ""]) {
      expect(normalizeAvatarPreset(odd)).toBe("comet");
    }
    expect(normalizeAvatarPreset(undefined)).toBe("comet");
  });

  it("consolidates status into one pill and shows the avatar on the stage", () => {
    const idlePanelHtml = renderToStaticMarkup(createElement(BotCompanionPanel));
    expect(idlePanelHtml).toContain('data-testid="bot-vserver-pill"');
    expect(idlePanelHtml).toContain('data-task-phase="idle-ready"');
    expect(idlePanelHtml).toContain("已连接");
    expect(idlePanelHtml).toContain('class="qj-halfbeat"');
    expect(idlePanelHtml).toContain('data-state="idle"');
    expect(idlePanelHtml).not.toContain('data-testid="bot-companion-task-chip"');
    expect(idlePanelHtml).not.toContain('data-testid="bot-companion-speech-bubble"');

    setHoveredHeroTaskPreview({
      id: "patrol", expression: "patrol", action: "scan",
      badgeLabelZh: "准备执行 · 主动巡检", speechText: "现在扫描工作区变更、待办与环境健康吗？",
    });
    const hoverPanelHtml = renderToStaticMarkup(createElement(BotCompanionPanel));
    expect(hoverPanelHtml).toContain('data-task-phase="hover-preview"');
    expect(hoverPanelHtml).toContain("准备执行 · 主动巡检");
    expect(hoverPanelHtml).toContain('data-state="thinking"');
    expect(hoverPanelHtml).not.toContain('data-testid="bot-companion-speech-bubble"');
    setHoveredHeroTaskPreview(null);

    botDataStore.set({
      ...FALLBACK_BOT_SNAPSHOT,
      pendingApprovals: [{ ...APPROVAL, id: "ap-9", title: "提交巡检修复补丁", summary: "修改 2 个文件", commandSignature: "git.commit" }],
    });
    const approvalPanelHtml = renderToStaticMarkup(createElement(BotCompanionPanel));
    expect(approvalPanelHtml).toContain('data-testid="bot-character-stage"');
    expect(approvalPanelHtml).toContain('data-testid="bot-companion-speech-bubble"');
    expect(approvalPanelHtml).toContain('data-testid="companion-action-approve-first"');
    expect(approvalPanelHtml).toContain('data-task-phase="awaiting-approval"');
    expect(approvalPanelHtml).toContain('data-state="waiting"');
    expect(approvalPanelHtml).toContain("待批准 · 提交巡检修复补丁");
    expect(approvalPanelHtml).not.toContain('data-testid="bot-companion-task-chip"');
    expect(EMOJI_RE.test(approvalPanelHtml)).toBe(false);
    expect(PLUSHIE_SLOP_RE.test(approvalPanelHtml)).toBe(false);

    const heroOpenPanelHtml = renderToStaticMarkup(
      createElement(BotChatHeroStage, { isMain: true, topTitle: "主对话", isStreaming: false }),
    );
    expect(heroOpenPanelHtml).not.toContain('data-testid="bot-hero-character"');
    expect(heroOpenPanelHtml).toContain('data-testid="bot-hero-task-deck"');
    expect(heroOpenPanelHtml).toContain('data-testid="hero-task-status-callout"');
    expect(heroOpenPanelHtml).toContain('data-testid="hero-approve-first-btn"');
    expect(heroOpenPanelHtml).toContain('data-testid="hero-task-patrol"');
    expect(heroOpenPanelHtml).toContain('data-testid="hero-task-goals"');

    patchBotUi({ rightPanelOpen: false });
    const heroCollapsedHtml = renderToStaticMarkup(
      createElement(BotChatHeroStage, { isMain: true, topTitle: "主对话", isStreaming: false }),
    );
    expect(heroCollapsedHtml).toContain('data-testid="bot-hero-character"');
    expect(heroCollapsedHtml).toContain('class="qj-halfbeat"');
  });

  it("answers a poke with a face, not with a speech bubble", () => {
    triggerCharacterPoke(0);
    expect(botUiStore.get().characterSpeech).toBeNull();
    const pokedPanelHtml = renderToStaticMarkup(createElement(BotCompanionPanel));
    expect(pokedPanelHtml).not.toContain('data-testid="bot-companion-speech-bubble"');
    expect(pokedPanelHtml).toContain('data-action="wave"');
    expect(pokedPanelHtml).toContain('data-state="wink"');
  });

  it("offers every character and colour pair and shows every state in the avatar settings", () => {
    const html = renderToStaticMarkup(createElement(BotAvatarSettings));
    for (const character of HALFBEAT_CHARACTER_IDS) expect(html).toContain(`data-character="${character}"`);
    expect(html).toContain('aria-label="头像形象"');
    expect(html).toContain('aria-label="头像配色"');
    expect(html.match(/role="radio"/g)).toHaveLength(HALFBEAT_CHARACTER_IDS.length + HALFBEAT_COAT_IDS.length);
    for (const coat of HALFBEAT_COAT_IDS) expect(html).toContain(`data-coat="${coat}"`);
    // The default character in its own colours is chosen, and nothing else.
    expect(html.match(/aria-checked="true"/g)).toHaveLength(2);
    for (const label of Object.values(HALFBEAT_STATE_LABELS)) expect(html).toContain(label);
    expect(html).toContain("使用自己的头像图片");
    expect(html).not.toContain("Live2D");
    expect(html).not.toContain("zip");
  });
});

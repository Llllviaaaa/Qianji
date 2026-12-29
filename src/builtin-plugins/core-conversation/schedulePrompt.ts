import { containsSensitivePreference, parseSlashCommandText } from "@qianji/protocol";

interface ScheduleSeed {
  prompt: string;
  cwd: string;
  model: { provider: string; model: string };
}

// Only the specific visit to the scheduled page can pick up this in-memory
// draft. Back/forward recreates the active route, so it cannot replay a prompt.
export const scheduleSeeds = new WeakMap<object, ScheduleSeed>();

export function schedulePromptWarning(prompt: string, linkedContext = false): string {
  if (linkedContext || /^[^\S\r\n]*(?:>|附加的本地文件[：:]|\[已关联连接器上下文[：:])/m.test(prompt)) {
    return "定时任务只带入纯文字，请先移除附件、引用或连接器信息。";
  }
  if (containsSensitivePreference(prompt)) return "检测到可能的密钥，请移除后再设为定时任务。";
  if (parseSlashCommandText(prompt)) return "定时任务需要独立的任务说明，请先把命令改写成文字。";
  if (prompt.length > 100_000) return "任务说明过长，请缩短到 10 万字以内。";
  return "";
}

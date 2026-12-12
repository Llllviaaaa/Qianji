import type { Context } from "@deepseek-ai/cordis";

export const name = "bot-entry";
export const inject = ["composerService", "navigationService"];

// The Vite companion owns the lazy Bot views. Both contributions follow the same Agent-side switch.
export function apply(ctx: Context): void {
  ctx.composerService.registerSlashInterceptor({
    id: "bot-entry:open",
    order: 25,
    onSlashCommand(command, args) {
      if (command.toLowerCase() !== "bot" || args.trim()) return false;
      if (typeof ctx.navigationService.setShellMode !== "function") return false;
      ctx.navigationService.setShellMode("bot");
      return true;
    },
  });
}

export default { name, inject, apply };

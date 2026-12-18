/**
 * The Bot's plugin sharing, drawn as a section of the app's 插件 page (`BotPluginsSettingsSection.tsx`),
 * so plugins are managed in one place instead of on a second page under 分身.
 */
import { useEffect, useRef, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import type { SettingsSectionSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { BotPluginsSettingsPane } from "./BotPluginsSettingsPane";
import { takeBotSectionReveal } from "./botSettingsNavigator";
import { useBotRuntimeSync } from "./useBotRuntimeSync";

export function BotPluginsSettingsSection({
  ctx,
  page,
}: SlotComponentProps<SettingsSectionSlotProps, "root">): ReactElement | null {
  return page === "plugins" ? <BotPluginsSection ctx={ctx as Context | undefined} /> : null;
}

function BotPluginsSection({ ctx }: { readonly ctx?: Context }): ReactElement {
  // Settings can open on this page before the Bot's stage has been shown.
  useBotRuntimeSync(ctx);
  // Opened from the Bot (its 分身插件 menu, say), the page starts at this section, not at the app's list.
  const sectionRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const section = sectionRef.current;
    if (section === null || !takeBotSectionReveal("plugins")) return undefined;
    return keepInViewWhileLoading(section);
  }, []);
  return (
    <section ref={sectionRef} className="settings-layered-section settings-plugin-section" data-testid="bot-plugins-settings-section">
      <h2>在分身中使用</h2>
      <div className="qj-bset-page">
        <BotPluginsSettingsPane ctx={ctx} />
      </div>
    </section>
  );
}

/**
 * Scrolls a section to the top of the page, and keeps it there while what is above it is still
 * loading (the app's plugin list), until the person scrolls themself or a few seconds pass.
 */
function keepInViewWhileLoading(section: HTMLElement): () => void {
  const page = section.closest(".settings-page");
  const reveal = () => section.scrollIntoView({ block: "start" });
  reveal();
  if (page === null || typeof ResizeObserver === "undefined") return () => undefined;
  const observer = new ResizeObserver(reveal);
  observer.observe(page);
  const events = ["wheel", "pointerdown", "keydown"] as const;
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const type of events) window.removeEventListener(type, stop, true);
  };
  const timer = window.setTimeout(stop, 4000);
  for (const type of events) window.addEventListener(type, stop, true);
  return stop;
}

import { setTimeout as delay } from "node:timers/promises";
import type { CdpClient } from "./cdp-client.ts";

// Give a visible page two quiet frames to paint framework updates. Bound the
// wait on animated pages and don't rely on requestAnimationFrame in hidden tabs.
const readyExpression = `(() => {
  if (document.readyState === "loading") return false;
  if (document.hidden) return true;
  return new Promise(resolve => {
    let frames = 0, quiet = 0, animation;
    const observer = new MutationObserver(() => { quiet = 0; });
    const finish = () => {
      observer.disconnect();
      cancelAnimationFrame(animation);
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", finish);
      resolve(true);
    };
    const tick = () => {
      if (++frames >= 6 || ++quiet >= 2) finish();
      else animation = requestAnimationFrame(tick);
    };
    const timeout = setTimeout(finish, 150);
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    document.addEventListener("visibilitychange", finish);
    animation = requestAnimationFrame(tick);
  });
})()`;

/** The old document is still "complete" while a slow navigation is in flight. */
export class PageReadiness {
  private mainFrame = "";
  private navigating = false;
  private revision = 0;

  reset(frameId: string) {
    this.mainFrame = frameId;
    this.navigating = false;
    this.revision++;
  }

  observe(method: string, params: unknown) {
    const event = params as { frameId?: string; frame?: { id?: string; parentId?: string } } | undefined;
    if (method === "Page.frameNavigated" && event?.frame?.id && !event.frame.parentId) {
      this.reset(event.frame.id);
    } else if (event?.frameId === this.mainFrame) {
      if (method === "Page.frameStartedLoading") {
        this.navigating = true;
        this.revision++;
      } else if (method === "Page.frameStoppedLoading" || method === "Page.navigatedWithinDocument") {
        this.navigating = false;
      }
    }
  }

  async wait(cdp: Pick<CdpClient, "send" | "connected">, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    do {
      if (!cdp.connected) throw new Error("Browser connection closed");
      if (!this.navigating) {
        const revision = this.revision;
        try {
          const response = await cdp.send<{ result?: { value?: boolean } }>("Runtime.evaluate", {
            expression: readyExpression, returnByValue: true, awaitPromise: true,
          }, Math.max(1, deadline - Date.now()));
          if (response.result?.value === true && revision === this.revision) return;
        } catch (error) {
          // A navigation can invalidate the probe. Retry only the observation,
          // never the click/keystroke that initiated the navigation.
          if (!/execution context was destroyed|cannot find context|inspected target navigated/i.test(String(error))) throw error;
        }
      }
      await delay(20);
    } while (Date.now() < deadline);
    throw new Error("Timed out waiting for the page to become interactive");
  }
}

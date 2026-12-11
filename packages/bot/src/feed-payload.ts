/** Reads the rich parts of a feed item from untrusted input: RPC params and model tool arguments. */
import type { BotFeedAttachment, BotFeedMetricRow, BotFeedMetricsCard, BotFeedSourceLink } from "@qianji/protocol";

export function parseFeedAttachment(raw: unknown): BotFeedAttachment | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  if (rec.kind === "none") return { kind: "none" };
  if (rec.kind === "hero_image" && typeof rec.heroImageUrl === "string" && rec.heroImageUrl.trim() !== "") {
    return {
      kind: "hero_image",
      heroImageUrl: rec.heroImageUrl.trim(),
      ...(typeof rec.imageAlt === "string" ? { imageAlt: rec.imageAlt } : {}),
      ...(typeof rec.aspectRatio === "number" ? { aspectRatio: rec.aspectRatio } : {}),
    };
  }
  if (rec.kind === "carousel" && Array.isArray(rec.imageUrls)) {
    const imageUrls = rec.imageUrls.filter((u): u is string => typeof u === "string" && u.trim() !== "");
    return imageUrls.length > 0 ? { kind: "carousel", imageUrls } : undefined;
  }
  if (rec.kind === "widget" && typeof rec.widgetHtml === "string" && rec.widgetHtml.trim() !== "") {
    return {
      kind: "widget",
      ...(typeof rec.widgetTitle === "string" ? { widgetTitle: rec.widgetTitle } : {}),
      widgetHtml: rec.widgetHtml,
    };
  }
  return undefined;
}

export function parseFeedSourceLinks(raw: unknown): BotFeedSourceLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const links: BotFeedSourceLink[] = [];
  for (const item of raw) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (typeof rec.label === "string" && typeof rec.url === "string" && rec.url.trim() !== "") {
        links.push({ label: rec.label.trim() || rec.url.trim(), url: rec.url.trim() });
      }
    }
  }
  return links.length > 0 ? links : undefined;
}

export function parseFeedMetricsCard(raw: unknown): BotFeedMetricsCard | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const card = raw as Record<string, unknown>;
  if (typeof card.title !== "string" || !Array.isArray(card.rows)) return undefined;
  const rows: BotFeedMetricRow[] = [];
  for (const row of card.rows) {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const r = row as Record<string, unknown>;
      if (typeof r.label === "string" && typeof r.value === "string") {
        rows.push({
          label: r.label,
          value: r.value,
          ...(typeof r.sublabel === "string" ? { sublabel: r.sublabel } : {}),
          ...(typeof r.badge === "string" ? { badge: r.badge } : {}),
          ...(typeof r.highlight === "boolean" ? { highlight: r.highlight } : {}),
        });
      }
    }
  }
  return rows.length > 0 ? { title: card.title, rows } : undefined;
}

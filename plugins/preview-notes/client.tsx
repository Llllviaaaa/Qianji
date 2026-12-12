import type { Context } from "@deepseek-ai/cordis";
import { clearSnapshotReviews, SnapshotReview } from "./SnapshotReview.tsx";

export const name = "preview-notes";
export const inject = ["slots"];

export function apply(ctx: Context) {
  ctx.effect(() => clearSnapshotReviews);
  ctx.slots.register("webPreview.review", {
    id: "preview-notes:review",
    component: SnapshotReview,
  });
}

export default { name, inject, apply };

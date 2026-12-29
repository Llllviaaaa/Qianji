import { rewindController } from "./rewindController";

/** Explicit insert actions keep the active draft verbatim. Rewind still replaces it. */
export function insertComposerText(text: string, kind: "prompt" | "skill" = "prompt") {
  const { text: current } = rewindController.getComposerDraft();
  if (!text || current === text) return "unchanged";
  let next = text;
  if (current) {
    if (kind === "skill") {
      if (current.startsWith(text)) return "unchanged";
      next = text + current;
    } else {
      if (current.endsWith("\n\n" + text)) return "unchanged";
      next = current + "\n\n" + text;
    }
  }
  rewindController.setComposerDraft({ text: next, focus: true });
  return current ? "merged" : "filled";
}

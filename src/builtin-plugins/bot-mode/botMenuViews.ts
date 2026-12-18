/** The views a Bot has besides its chat, as listed in its menu. */
import { Lightbulb, Newspaper, Search, Shapes, SquareCheck, SquarePlus } from "lucide-react";
import { viewAvailable, type featuresOf } from "./botFeatures";
import type { BotRailView } from "./botUiAtoms";

export interface BotMenuView {
  readonly id: Exclude<BotRailView, "chat"> | "search";
  readonly label: string;
  readonly Icon: typeof Search;
}

const MENU_VIEWS: readonly BotMenuView[] = [
  { id: "search", label: "搜索", Icon: Search },
  { id: "feed", label: "动态", Icon: Newspaper },
  { id: "ideas", label: "点子", Icon: Lightbulb },
  { id: "goals", label: "目标", Icon: SquareCheck },
  { id: "library", label: "资源库", Icon: Shapes },
  { id: "spaces", label: "创建空间", Icon: SquarePlus },
];

export function botMenuViews(features: ReturnType<typeof featuresOf>): readonly BotMenuView[] {
  return MENU_VIEWS.filter(({ id }) => viewAvailable(features, id)).map((item) =>
    item.id === "library" && !features.files ? { ...item, label: "空间" } : item,
  );
}

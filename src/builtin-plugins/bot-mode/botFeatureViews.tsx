import type { Context } from "@deepseek-ai/cordis";
import { SlotHost } from "@qianji/client-slots";
import { BOT_FEATURE_VIEW_ROUTES, type BotFeatureViewKey } from "@qianji/protocol";
import { BotCreateSpaceView } from "./BotCreateSpaceView";
import { BotPersonalizationEditor } from "./BotPersonalizationEditor";
import { BotFeedView, BotGoalsView, BotIdeasView } from "./BotDiscoveryViews";
import { BotScheduledModal } from "./BotScheduledModal";
import { botFeatureIds, featuresOf } from "./botFeatures";
import { botDataStore, patchBotUi, useBotSnapshot, useBotUiState } from "./botUiAtoms";
import { closeActiveBotModal } from "./botUiModals";
import { BotLibraryView } from "./BotLibraryAndSpaces";
import { BotFilePreviewModal } from "./BotFilePreviewModal";
import { BotCompanionInboxTab } from "./BotCompanionIdentityAndInbox";
import { BotLiveViewModal } from "./BotLiveViewModal";
import { BotLiveScreenCard } from "./computer-studio/BotLiveScreenCard";
import { BotDesktopViewerModal } from "./computer-studio/BotDesktopViewerModal";
import { patchComputerStudioUi } from "./computer-studio/computerStudioStore";

function LiveView({ ctx }: { readonly ctx?: Context }) {
  return <BotLiveViewModal ctx={ctx} onClose={closeActiveBotModal} />;
}

function LiveCard({ ctx }: { readonly ctx?: Context }) {
  return <BotLiveScreenCard ctx={ctx} displayName={useBotSnapshot().profile.displayName} />;
}

function FilePreview({ ctx }: { readonly ctx?: Context }) {
  const ui = useBotUiState();
  const doc = ui.activeDoc;
  const target = ui.modal === "doc-preview" && doc ? {
    path: doc.path || doc.name, title: doc.name, inlineText: doc.content,
    sizeLabel: doc.sizeLabel, updatedLabel: doc.updatedLabel,
  } : ui.activeFilePreview;
  return target && <BotFilePreviewModal ctx={ctx} target={target} modalKey={`file-${target.path}-${ui.modalNonce}`} />;
}

const views = {
  inbox: BotCompanionInboxTab,
  "live-view": LiveView,
  "live-card": LiveCard,
  "desktop-viewer": BotDesktopViewerModal,
  soul: BotPersonalizationEditor,
  memory: BotPersonalizationEditor,
  feed: BotFeedView,
  ideas: BotIdeasView,
  goals: BotGoalsView,
  spaces: BotCreateSpaceView,
  schedule: BotScheduledModal,
  patrol: BotScheduledModal,
  files: BotLibraryView,
  "file-preview": FilePreview,
  "space-list": BotLibraryView,
} as const satisfies Record<BotFeatureViewKey, unknown>;
type View = BotFeatureViewKey;
const slot = "bot.feature.views";

export function returnFromUnavailableView() {
  patchComputerStudioUi({ expandedDesktop: false });
  patchBotUi({
    activeView: "chat", modal: null, returnModal: null, splitChatOpen: false,
    rightTab: "activity", liveViewTargetUrl: null,
  });
}

function Unavailable({ view }: { readonly view: unknown }) {
  if (view === "live-card") return <div role="alert">实时画面暂不可用</div>;
  return <div role="alert" className="qj-bot-dialog">
    分身插件暂不可用
    <button type="button" className="qj-soft-btn" onClick={returnFromUnavailableView}>返回主聊</button>
  </div>;
}

/** The Bot Host has its own plugin registry and can change independently of the Agent Host. */
export function installBotFeatureViews(ctx: Context) {
  const mounted = new Map<View, () => void>();
  const keys = Object.keys(views) as View[];
  ctx.slots.defineSlot(slot, { kind: "keyed", scope: "root" });
  ctx.slots.register(slot, {
    id: "bot-entry:unavailable", key: keys, pluginId: "bot-entry", tier: "builtin",
    priority: -1000, component: props => <Unavailable view={props.view} />,
  });
  const sync = () => {
    const flags = featuresOf(botDataStore.get());
    for (const route of keys) {
      const feature = BOT_FEATURE_VIEW_ROUTES[route];
      if (mounted.has(route) === flags[feature]) continue;
      if (!flags[feature]) {
        mounted.get(route)?.();
        mounted.delete(route);
        continue;
      }
      const pluginId = botFeatureIds[feature];
      const Component = views[route];
      const id = pluginId + ":view:" + route;
      ctx.slots.registry.abdication.clearSlotCrash(slot, id, pluginId);
      mounted.set(route, ctx.slots.register(slot, {
        id, key: route, tier: "builtin", pluginId,
        component: props => <Component ctx={props.ctx} cwd={typeof props.cwd === "string" ? props.cwd : ""} />,
      }));
    }
  };
  ctx.effect(() => botDataStore.subscribe(sync));
  sync();
}

export function BotFeatureView({ ctx, view, cwd }: {
  readonly ctx?: Context; readonly view: View; readonly cwd?: string;
}) {
  return <SlotHost slotKey={slot} kind="keyed" scope="root" routeKey={view} fallback={<Unavailable view={view} />}
    rootCtx={ctx} registry={ctx?.slots.registry} props={{ view, cwd }} />;
}

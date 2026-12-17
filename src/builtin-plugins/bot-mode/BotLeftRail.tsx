/**
 * The Bots section of the sidebar (`bot.rail` factory), modelled on Orca's: every
 * Bot has a row, and the one on screen lists its channels and sessions beneath
 * it. It sits above the workspaces.
 */
import { useEffect, useState, type ReactElement } from "react";
import { ChevronRight, Plus, Search } from "lucide-react";
import { useFrontendService, useNavigationState } from "@qianji/client";
import type { SlotComponentProps } from "@qianji/client-slots";
import type { BotRosterEntry } from "@qianji/protocol";
import { botAvatarState, freshPreset, rosterAvatarState } from "./avatar/botAvatarStatus";
import { useHalfbeatCelebration } from "./avatar/halfbeatHooks";
import { BotDeleteDialog, BotEditDialog, BotFormDialog } from "./BotRosterDialog";
import { BotRosterRow } from "./BotRosterRow";
import { BotSidebarChannels, menuTop } from "./BotSidebarChannels";
import { BotMenuItems, ChannelMenu } from "./BotSidebarMenus";
import { BotViewsMenu } from "./BotViewsMenu";
import { featuresOf } from "./botFeatures";
import { isChannelUnread, markChannelSeen } from "./botChannelsModel";
import { botMenuViews } from "./botMenuViews";
import { rosterEntryOf, useBotRoster } from "./botRoster";
import { patchBotUi, useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { useBotRosterActions } from "./useBotRosterActions";
import { useCloseOnScroll, useDismissMenu } from "./useDismissMenu";

type RosterDialog = { readonly kind: "create" } | { readonly kind: "edit" | "delete"; readonly bot: BotRosterEntry };

export function BotLeftRail(
  props: SlotComponentProps<{ readonly active?: boolean }, "root">,
): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const roster = useBotRoster();
  const { refresh } = useBotController(props.ctx);
  const actions = useBotRosterActions(props.ctx, refresh);
  const navigationService = useFrontendService("navigationService", props.ctx);
  const navState = useNavigationState(props.ctx);
  const onStage = props.active === true || navState?.shellMode === "bot";
  const [menuAt, setMenuAt] = useState(0);
  const [rowMenu, setRowMenu] = useState<{ readonly id: string; readonly top: number } | null>(null);
  const [dialog, setDialog] = useState<RosterDialog | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const closeMenu = () => patchBotUi({ moreMenuOpen: false });
  useDismissMenu(ui.moreMenuOpen, ".qj-bot-rail-more-anchor", closeMenu);
  useCloseOnScroll(ui.moreMenuOpen, ".qj-bot-rail-more-anchor .qj-bot-more-popover", closeMenu);
  useDismissMenu(rowMenu !== null, ".qj-chan-menu, .qj-chan-menu-trigger", () => setRowMenu(null));
  useCloseOnScroll(rowMenu !== null, ".qj-chan-menu", () => setRowMenu(null));

  /** Everything the section opens is drawn on the Bot stage. */
  const showStage = () => {
    navigationService?.emitSidebarCommand({ type: "close-popovers" });
    navigationService?.emitSidebarCommand({ type: "close-preview" });
    navigationService?.setShellMode("bot");
  };

  // Reading a channel clears its unread dot.
  const openThread =
    onStage && ui.activeView === "chat"
      ? snapshot.sideThreads.find((th) => th.sessionId === ui.activeSessionId)
      : undefined;
  useEffect(() => {
    if (openThread && isChannelUnread(openThread, ui.channelView)) {
      patchBotUi({ channelView: markChannelSeen(ui.channelView, openThread) });
    }
  }, [openThread, ui.channelView]);

  // Without an answer from the Host the Bot on screen is the only one known.
  const currentId = rosterEntryOf(snapshot).id;
  const current = rosterEntryOf(snapshot, roster?.find((bot) => bot.id === currentId));
  const bots = roster?.map((bot) => (bot.id === currentId ? current : bot)) ?? [current];
  const needle = (query ?? "").trim().toLowerCase();
  const inUse = bots.filter((bot) => !bot.archived && bot.displayName.toLowerCase().includes(needle));
  const archived = bots.filter((bot) => bot.archived);
  const menuBot = rowMenu ? bots.find((bot) => bot.id === rowMenu.id) : undefined;

  const row = (bot: BotRosterEntry) => (
    <BotRosterRow
      key={bot.id}
      bot={bot}
      avatarState={rosterAvatarState(bot)}
      sub={bot.loadError ? "数据无法读取" : (bot.snippet ?? "还没有动态")}
      expanded={false}
      active={false}
      menuOpen={rowMenu?.id === bot.id}
      onOpen={() => {
        showStage();
        actions.open(bot);
      }}
      onMenu={(trigger) => {
        const top = menuTop(trigger);
        setRowMenu((open) => (open?.id === bot.id ? null : { id: bot.id, top }));
      }}
    />
  );

  return (
    <section className="qj-chan-sidebar" aria-label="Bots" data-testid="bot-left-rail">
      {roster && (
        <div className="qj-chan-head qj-bot-roster-head">
          <span className="qj-chan-head-title">Bots</span>
          <button
            type="button"
            className="qj-chan-action"
            aria-label="搜索 Bot"
            aria-pressed={query !== null}
            onClick={() => setQuery((open) => (open === null ? "" : null))}
          >
            <Search size={13.5} />
          </button>
          <button
            type="button"
            className="qj-chan-action"
            aria-label="新建 Bot"
            onClick={() => {
              // The stage reads the models; from the workbench they may not be there yet.
              if (ui.availableModels.length === 0) void refresh();
              setDialog({ kind: "create" });
            }}
          >
            <Plus size={14} />
          </button>
        </div>
      )}
      {query !== null && (
        <input
          type="search"
          className="qj-input qj-chan-search"
          aria-label="按名称筛选 Bot"
          placeholder="搜索 Bot"
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQuery(null)}
        />
      )}

      {inUse.map((bot) =>
        bot.id === currentId ? (
          <BotSidebarChannels
            key={bot.id}
            ctx={props.ctx}
            lead={
              <CurrentBotRow
                key={bot.id}
                bot={bot}
                onStage={onStage}
                menuAt={menuAt}
                onMenu={(trigger) => {
                  setMenuAt(menuTop(trigger));
                  patchBotUi({ moreMenuOpen: !ui.moreMenuOpen });
                }}
                showStage={showStage}
                onEdit={() => setDialog({ kind: "edit", bot })}
                onArchive={() => void actions.setArchived(bot, true)}
                onDelete={() => setDialog({ kind: "delete", bot })}
              />
            }
            onStage={onStage}
            onShow={showStage}
            open={!ui.sidebarCollapsed}
            onToggle={() => patchBotUi({ sidebarCollapsed: !ui.sidebarCollapsed, moreMenuOpen: false })}
          />
        ) : (
          row(bot)
        ),
      )}
      {inUse.length === 0 && <p className="qj-chan-empty">没有匹配的 Bot</p>}

      {archived.length > 0 && (
        <div className="qj-chan-head">
          <button
            type="button"
            className="qj-chan-head-title"
            aria-expanded={showArchived}
            onClick={() => setShowArchived((open) => !open)}
          >
            <span>已归档 {archived.length}</span>
            <ChevronRight size={12} aria-hidden="true" />
          </button>
        </div>
      )}
      {showArchived && archived.map(row)}

      {rowMenu && menuBot && (
        <ChannelMenu key={menuBot.id} label={`${menuBot.displayName} 操作菜单`} top={rowMenu.top}>
          <BotMenuItems
            bot={menuBot}
            onEdit={() => {
              setRowMenu(null);
              setDialog({ kind: "edit", bot: menuBot });
            }}
            onArchive={(next) => {
              setRowMenu(null);
              void actions.setArchived(menuBot, next);
            }}
            onDelete={() => {
              setRowMenu(null);
              setDialog({ kind: "delete", bot: menuBot });
            }}
          />
        </ChannelMenu>
      )}

      {dialog?.kind === "create" && (
        <BotFormDialog
          initial={{ displayName: "", avatarPreset: freshPreset(bots), purpose: "" }}
          onClose={() => setDialog(null)}
          onSubmit={async ({ model, ...details }) => {
            const created = await actions.create({ ...details, ...(model ? { model } : {}) });
            if (created) showStage();
            return created;
          }}
        />
      )}
      {dialog?.kind === "edit" && (
        <BotEditDialog
          bot={dialog.bot}
          read={actions.readDetails}
          onClose={() => setDialog(null)}
          onSubmit={(before, after) => actions.edit(dialog.bot, before, after)}
        />
      )}
      {dialog?.kind === "delete" && (
        <BotDeleteDialog
          bot={dialog.bot}
          onClose={() => setDialog(null)}
          onArchive={() => void actions.setArchived(dialog.bot, true)}
          onDelete={() => void actions.remove(dialog.bot)}
        />
      )}
    </section>
  );
}

/** The row of the Bot on screen, with the menu of its views. Remounted on a switch, so no other Bot's work is celebrated. */
function CurrentBotRow(props: {
  readonly bot: BotRosterEntry;
  readonly onStage: boolean;
  readonly menuAt: number;
  readonly onMenu: (trigger: HTMLButtonElement) => void;
  readonly showStage: () => void;
  readonly onEdit: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const { bot, onStage, showStage } = props;
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const avatarState = useHalfbeatCelebration(botAvatarState(snapshot));
  const items = botMenuViews(featuresOf(snapshot));
  const openView = onStage ? items.find((item) => item.id === ui.activeView) : undefined;
  return (
    <div className="qj-bot-rail-more-anchor">
      <BotRosterRow
        bot={bot}
        avatarState={avatarState}
        sub={openView ? openView.label : "主聊天"}
        expanded
        active={
          onStage && ui.activeView === "chat" &&
          (ui.activeSessionId === null || ui.activeSessionId === snapshot.mainSessionId)
        }
        menuOpen={ui.moreMenuOpen}
        onOpen={() => {
          showStage();
          patchBotUi({ activeSessionId: null, activeView: "chat", modal: null, moreMenuOpen: false });
        }}
        onMenu={props.onMenu}
      />
      {ui.moreMenuOpen && (
        <BotViewsMenu
          top={props.menuAt}
          items={items}
          activeView={ui.activeView}
          onStage={() => {
            patchBotUi({ moreMenuOpen: false });
            showStage();
          }}
          onEdit={props.onEdit}
          onArchive={bot.isPrimary ? undefined : props.onArchive}
          onDelete={bot.isPrimary ? undefined : props.onDelete}
        />
      )}
    </div>
  );
}

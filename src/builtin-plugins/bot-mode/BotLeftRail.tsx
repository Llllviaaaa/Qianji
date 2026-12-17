/**
 * The Bots section of the sidebar (`bot.rail` factory), modelled on Orca's: every Bot has a
 * row, with its main chat and its recent chats beneath it. It sits above the workspaces.
 */
import { useState, type ReactElement } from "react";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Plus, Search } from "lucide-react";
import { useFrontendService, useNavigationState } from "@qianji/client";
import type { SlotComponentProps } from "@qianji/client-slots";
import type { BotRosterEntry } from "@qianji/protocol";
import { botAvatarState, freshPreset, rosterAvatarState } from "./avatar/botAvatarStatus";
import { useHalfbeatCelebration } from "./avatar/halfbeatHooks";
import { BotDeleteDialog, BotEditDialog, BotFormDialog } from "./BotRosterDialog";
import { BotCurrentSessions } from "./BotCurrentSessions";
import { BotRosterRow } from "./BotRosterRow";
import { BotSessionRows } from "./BotSessionRows";
import { BotMenuItems, menuTop, SidebarMenu } from "./BotSidebarMenus";
import { BotViewsMenu } from "./BotViewsMenu";
import { featuresOf } from "./botFeatures";
import { botMenuViews } from "./botMenuViews";
import { allBotsFolded } from "./botFoldsModel";
import { buildSessionList } from "./botSessionsModel";
import { rosterEntryOf, toggleAllBotFolds, useBotRoster, useBotRosterDamage } from "./botRoster";
import { foldBots, patchBotUi, useBotController, useBotSnapshot, useBotUiState } from "./botStore";
import { useBotRosterActions } from "./useBotRosterActions";
import { BotGroupSection } from "./BotGroupSection";
import { useCloseOnScroll, useDismissMenu } from "./useDismissMenu";

type RosterDialog = { readonly kind: "create" } | { readonly kind: "edit" | "delete"; readonly bot: BotRosterEntry };

export function BotLeftRail(
  props: SlotComponentProps<{ readonly active?: boolean }, "root">,
): ReactElement {
  const ui = useBotUiState();
  const snapshot = useBotSnapshot();
  const roster = useBotRoster();
  const damage = useBotRosterDamage();
  const { refresh, createSideChat } = useBotController(props.ctx);
  const actions = useBotRosterActions(props.ctx, refresh);
  const navigationService = useFrontendService("navigationService", props.ctx);
  const navState = useNavigationState(props.ctx);
  const onStage = props.active === true || navState?.shellMode === "bot";
  const [menuAt, setMenuAt] = useState(0);
  const [rowMenu, setRowMenu] = useState<{ readonly id: string; readonly top: number } | null>(null);
  const [dialog, setDialog] = useState<RosterDialog | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  /** The Bot whose chats are all listed; only the Bot on screen lists them all. */
  const [showAllFor, setShowAllFor] = useState<string | null>(null);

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

  // Without an answer from the Host the Bot on screen is the only one known.
  const currentId = rosterEntryOf(snapshot).id;
  const current = rosterEntryOf(snapshot, roster?.find((bot) => bot.id === currentId));
  const bots = roster?.map((bot) => (bot.id === currentId ? current : bot)) ?? [current];
  const needle = (query ?? "").trim().toLowerCase();
  const inUse = bots.filter((bot) => !bot.archived && bot.displayName.toLowerCase().includes(needle));
  const archived = bots.filter((bot) => bot.archived);
  const menuBot = rowMenu ? bots.find((bot) => bot.id === rowMenu.id) : undefined;
  const foldable = inUse.filter((bot) => bot.loadError === undefined).map((bot) => bot.id);
  const allFolded = allBotsFolded(ui.foldedBots, foldable);
  /** The switch on a Bot's row that folds its chats away, as Orca has it. */
  const foldOf = (bot: BotRosterEntry) => {
    if (bot.archived || bot.loadError !== undefined) return undefined;
    const open = ui.foldedBots[bot.id] !== true;
    return { open, onToggle: () => foldBots([bot.id], open) };
  };

  /** Bring a Bot up, at its main chat; `then` runs once it is the one on screen. */
  const openBot = (bot: BotRosterEntry, then?: () => void) => {
    showStage();
    actions.open(bot);
    then?.();
  };
  const newSession = (bot: BotRosterEntry) => openBot(bot, () => void createSideChat());

  const row = (bot: BotRosterEntry) => (
    <BotRosterRow
      key={bot.id}
      bot={bot}
      avatarState={rosterAvatarState(bot)}
      sub={bot.loadError ? "数据无法读取" : (bot.snippet ?? "还没有动态")}
      current={false}
      fold={foldOf(bot)}
      menuOpen={rowMenu?.id === bot.id}
      onOpen={() => openBot(bot)}
      onNewSession={bot.archived ? undefined : () => newSession(bot)}
      onMenu={(trigger) => {
        const top = menuTop(trigger);
        setRowMenu((open) => (open?.id === bot.id ? null : { id: bot.id, top }));
      }}
    />
  );

  /** Another Bot's recent chats, from its roster row; opening one brings the Bot up. */
  const otherSessions = (bot: BotRosterEntry) => {
    const list = buildSessionList(bot.sessions ?? [], ui.sessionView, { showAll: false, limit: 3 });
    return (
      <BotSessionRows
        botName={bot.displayName}
        mainUpdatedAt={bot.mainUpdatedAt ?? 0}
        mainActive={false}
        shown={list.shown}
        hidden={Math.max(0, (bot.sessionCount ?? 0) - list.shown.length)}
        showAll={false}
        activeSessionId={null}
        view={ui.sessionView}
        onOpenMain={() => openBot(bot)}
        onOpen={(thread) => openBot(bot, () => patchBotUi({ activeSessionId: thread.sessionId, activeView: "chat" }))}
        onToggleAll={() => openBot(bot, () => setShowAllFor(bot.id))}
      />
    );
  };

  const tree = (bot: BotRosterEntry) => {
    const isCurrent = bot.id === currentId;
    const listed = foldOf(bot)?.open === true;
    return (
      <div key={bot.id} className="qj-bot-tree" data-testid="bot-tree" data-bot-id={bot.id}>
        {isCurrent ? (
          <CurrentBotRow
            bot={bot}
            onStage={onStage}
            menuAt={menuAt}
            onMenu={(trigger) => {
              setMenuAt(menuTop(trigger));
              patchBotUi({ moreMenuOpen: !ui.moreMenuOpen });
            }}
            showStage={showStage}
            fold={foldOf(bot)}
            onNewSession={() => newSession(bot)}
            onEdit={() => setDialog({ kind: "edit", bot })}
            onArchive={() => void actions.setArchived(bot, true)}
            onDelete={() => setDialog({ kind: "delete", bot })}
          />
        ) : (
          row(bot)
        )}
        {listed && isCurrent && (
          <BotCurrentSessions
            ctx={props.ctx}
            botName={bot.displayName}
            mainUpdatedAt={bot.mainUpdatedAt ?? 0}
            onStage={onStage}
            onShow={showStage}
            showAll={showAllFor === bot.id}
            onToggleAll={() => setShowAllFor((open) => (open === bot.id ? null : bot.id))}
          />
        )}
        {listed && !isCurrent && !bot.archived && otherSessions(bot)}
      </div>
    );
  };

  return (
    <section className="qj-chan-sidebar" aria-label="Bots" data-testid="bot-left-rail">
      {roster && (
        <div className="qj-chan-head qj-bot-roster-head">
          <span className="qj-chan-head-title">Bots</span>
          {foldable.length > 0 && (
            <button
              type="button"
              className="qj-chan-action"
              aria-label={allFolded ? "展开所有 Bot" : "折叠所有 Bot"}
              title={allFolded ? "展开所有 Bot（Ctrl+J）" : "折叠所有 Bot（Ctrl+J）"}
              onClick={() => toggleAllBotFolds(foldable)}
            >
              {allFolded ? <ChevronsUpDown size={13.5} /> : <ChevronsDownUp size={13.5} />}
            </button>
          )}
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

      {damage !== null && (
        <p className="qj-chan-empty qj-bot-roster-damaged" role="alert" title={damage}>
          roster.json 无法读取，新加的 Bot 暂时不显示。修复或删除该文件后重启千机。
        </p>
      )}
      {inUse.map(tree)}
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

      <BotGroupSection ctx={props.ctx} onStage={onStage} showStage={showStage} />

      {rowMenu && menuBot && (
        <SidebarMenu key={menuBot.id} label={`${menuBot.displayName} 操作菜单`} top={rowMenu.top}>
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
        </SidebarMenu>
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
  readonly fold?: { readonly open: boolean; readonly onToggle: () => void };
  readonly onNewSession: () => void;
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
        sub={openView ? openView.label : (bot.snippet ?? "还没有动态")}
        current
        menuOpen={ui.moreMenuOpen}
        onOpen={() => {
          showStage();
          patchBotUi({ activeSessionId: null, activeView: "chat", modal: null, moreMenuOpen: false });
        }}
        onNewSession={props.onNewSession}
        onMenu={props.onMenu}
        fold={props.fold}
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

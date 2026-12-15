/**
 * The one header the Bot's pages share (`BotPageHeader.tsx`): the title at the
 * left, optional view tabs beside it, and the page's actions at the right, with
 * the same 48px hairline row the plugin and scheduled-task pages use. The button
 * that opens the chat beside a page lives here, with the other actions, rather
 * than floating over the page's corner.
 */
import type { ReactElement, ReactNode } from "react";
import { BotDiscoverySplitToggle } from "./BotFeedModals";

export function BotPageHeader(props: {
  readonly title: string;
  readonly splitChatOpen?: boolean;
  readonly tabs?: ReactNode;
  readonly children?: ReactNode;
}): ReactElement {
  const { title, splitChatOpen, tabs, children } = props;
  return (
    <header className="qj-bot-page-header">
      <h1 className="qj-bot-page-title">{title}</h1>
      {tabs !== undefined && (
        <nav className="qj-bot-page-tabs" aria-label={`${title}分类`}>
          {tabs}
        </nav>
      )}
      <div className="qj-bot-page-actions">
        {children}
        {splitChatOpen !== undefined && <BotDiscoverySplitToggle splitChatOpen={splitChatOpen} />}
      </div>
    </header>
  );
}

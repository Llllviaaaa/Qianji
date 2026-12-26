import type { ReactNode } from "react";
import type { SidebarSessionItem } from "./sidebarHelpers";
import { handleSidebarSearchKey } from "./sidebarSearch";

/** Pinned conversations from every project, shown once above the project list. */
export function CoreSidebarPinnedSection({
  sessions,
  displayProjectName,
  renderSessionRow,
}: {
  readonly sessions: readonly SidebarSessionItem[];
  readonly displayProjectName: (workspace: string) => string;
  readonly renderSessionRow: (session: SidebarSessionItem, projectLabel?: string) => ReactNode;
}) {
  if (sessions.length === 0) return null;
  return (
    <div className="thread-list-recent thread-list-pinned" onKeyDown={handleSidebarSearchKey}>
      <section className="thread-bucket-section" aria-label="置顶会话">
        <div className="thread-bucket-label">置顶</div>
        <div className="thread-list">
          {sessions.map((session) => renderSessionRow(session, displayProjectName(session.cwd)))}
        </div>
      </section>
    </div>
  );
}

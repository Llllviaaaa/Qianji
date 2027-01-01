import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SettingsDirectoryContext } from "../../builtin-plugins/core-settings/settingsDirectory";

/** Keep the control in its page's React tree, including event handlers and form state.
 * Standalone panels without the settings shell keep their local toolbar. */
export function SettingsTools({ children }: { children: ReactNode }) {
  const directory = useContext(SettingsDirectoryContext);
  if (directory?.toolbar) return createPortal(children, directory.toolbar);
  return directory ? null : <>{children}</>;
}

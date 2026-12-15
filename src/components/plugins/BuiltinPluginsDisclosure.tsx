import { AnimatePresence, motion } from "motion/react";
import { Boxes, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import type { PluginInfo } from "@qianji/protocol";

/** Plugins that ship with the app, folded away until opened or searched for. */
export function BuiltinPluginsDisclosure({
  features,
  system,
  open,
  onToggle,
  renderCard,
}: {
  readonly features: readonly PluginInfo[];
  readonly system: readonly PluginInfo[];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly renderCard: (plugin: PluginInfo, compact: boolean) => ReactNode;
}) {
  const count = features.length + system.length;
  if (count === 0) return null;
  return (
    <section className="plugins-group">
      <button type="button" className="plugins-disclosure-btn" aria-expanded={open} onClick={onToggle}>
        <span>
          <Boxes size={13.5} />
          <span>内置插件（{count} 项）</span>
        </span>
        <ChevronDown size={14} className={open ? "open" : ""} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="plugins-group"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
          >
            {features.length > 0 && (
              <div className="plugins-bento-grid">{features.map((plugin) => renderCard(plugin, false))}</div>
            )}
            {system.length > 0 && (
              <div className="plugins-bento-grid is-system">{system.map((plugin) => renderCard(plugin, true))}</div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

import { PluginsSettingsPanel } from "./PluginsSettingsPanel";

export interface PluginsHubPageProps {
  cwd: string;
  onReturnToChat?: () => void;
}

export function PluginsHubPage({ cwd, onReturnToChat }: PluginsHubPageProps) {
  return (
    <section className="plugins-hub-page">
      <div className="plugins-hub-inner">
        <PluginsSettingsPanel hub cwd={cwd} onDismissHub={onReturnToChat} />
      </div>
    </section>
  );
}

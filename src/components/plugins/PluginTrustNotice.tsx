import { ShieldAlert } from "lucide-react";

export function PluginTrustNotice() {
  return (
    <div className="plugin-market-trust">
      <ShieldAlert aria-hidden="true" size={17} />
      <div>
        <strong>只启用你完全信任的插件</strong>
        <p>插件可在千机主窗口或宿主进程中运行代码，访问文件与网络。没有沙箱或权限隔离，请先核对来源和版本。</p>
      </div>
    </div>
  );
}

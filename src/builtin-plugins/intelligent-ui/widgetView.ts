/** Text interpolation, source export and the sandbox document of the plugin's fallback canvas. */
import type { IntelligentUiArtifact, IntelligentUiStateMap } from "@qianji/protocol";

/** Zero-eval simple arithmetic/variable interpolation for declarative stats and prompt templates. */
export function interpolateWidgetText(template: string, state: IntelligentUiStateMap): string {
  return template.replace(/\{(=?)([^{}]+)\}/g, (full, _eq: string, keyRaw: string) => {
    const key = keyRaw.trim();
    if (key in state) return String(state[key]);
    return full;
  });
}

export function serializeWidgetArtifact(artifact: IntelligentUiArtifact): string {
  if (artifact.engine === "html") return artifact.html ?? "";
  return JSON.stringify(
    {
      id: artifact.id,
      title: artifact.title,
      ...(artifact.subtitle === undefined ? {} : { subtitle: artifact.subtitle }),
      engine: "declarative",
      spec: artifact.spec,
    },
    null,
    2,
  );
}

export function buildSandboxedWidgetHtml(artifact: IntelligentUiArtifact, isDark: boolean): string {
  const escapedTitle = artifact.title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const bg = isDark ? "#141619" : "#ffffff";
  const fg = isDark ? "#e6e8ec" : "#181a1e";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none';" />
<title>${escapedTitle}</title>
<style>html,body{margin:0;padding:12px;background:${bg};color:${fg};font:13px/1.5 system-ui,sans-serif;}</style>
</head>
<body><div id="pi-widget-root">${artifact.html ?? ""}</div></body>
</html>`;
}

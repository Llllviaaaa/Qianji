/**
 * Scoped CSS (`@layer plugin-ui` / `@scope`) and global skin (`@layer plugin-skin`)
 * module code generation for compiled plugin client bundles (ADR 0016, ADR 0023).
 */

import { sanitizePluginCss } from "@qianji/protocol";

export function isGlobalCssPath(filePath: string): boolean {
  return /\.global\.css$/i.test(filePath);
}

export function buildCssModuleSnippet(
  pluginId: string,
  styleKey: string,
  cssText: string,
  isGlobal = false,
): string {
  const pidJson = JSON.stringify(pluginId);
  const keyJson = JSON.stringify(styleKey);
  const cssJson = JSON.stringify(cssText);
  const safeFallbackJson = JSON.stringify(sanitizePluginCss(cssText));
  const hookName = isGlobal ? "__qianjiInjectPluginGlobalStyle" : "__qianjiInjectPluginStyle";
  const styleAttr = isGlobal ? "data-qj-plugin-global-style" : "data-qj-plugin-style";
  const assignCssLines = isGlobal
    ? [`  __el.textContent = '@layer plugin-skin {\\n' + ${safeFallbackJson} + '\\n}';`]
    : [
        `  const __escapedId = ${pidJson}.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"');`,
        `  __el.textContent = '@layer plugin-ui { @scope ([data-qj-plugin="' + __escapedId + '"]) {\\n' + ${safeFallbackJson} + '\\n} }';`,
      ];
  return [
    `const __css = ${cssJson};`,
    `if (typeof globalThis !== "undefined" && typeof globalThis.${hookName} === "function") {`,
    `  globalThis.${hookName}(${pidJson}, __css, ${keyJson});`,
    `} else if (typeof document !== "undefined" && document.head) {`,
    `  const __attr = ${JSON.stringify(`${pluginId}:${styleKey}`)};`,
    `  let __el = document.head.querySelector('style[${styleAttr}="' + __attr.replace(/"/g, '\\\\"') + '"]');`,
    `  if (!__el) {`,
    `    __el = document.createElement("style");`,
    `    __el.setAttribute("${styleAttr}", __attr);`,
    `    __el.setAttribute("data-qj-plugin-owner", ${pidJson});`,
    `    document.head.appendChild(__el);`,
    `  }`,
    ...assignCssLines,
    `}`,
    `export default __css;`,
  ].join("\n");
}

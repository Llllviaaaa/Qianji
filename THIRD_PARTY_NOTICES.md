# Third-Party Notices

Qianji installers include the Harness Host as one executable compiled with Bun, so users do not need a global Node.js or npm installation for the core agent workflow.

## Pi coding agent

- Package: `@earendil-works/pi-coding-agent` (no longer bundled or depended on since 0.3)
- Upstream: https://github.com/earendil-works/pi
- License: MIT
- Copyright: Mario Zechner and contributors
- Used for: nothing at run time since 0.3; the Harness Host neither runs Pi nor reads its files. The theme file format follows Pi's.

## Bun runtime

- Package: `bun`
- Upstream: https://github.com/oven-sh/bun
- License: MIT
- Copyright: Jarred Sumner and contributors

## Playwright Core

The Harness Host uses [Playwright Core](https://github.com/microsoft/playwright) by Microsoft Corporation under Apache-2.0 for background browser actions. The single-file build inlines the package and browser metadata. The installer includes the upstream notices and licenses in `harness/playwright-notices.txt`. The browser executable is supplied by the user’s system.

## TypeScript

The bundled `code-insights` plugin includes the [TypeScript](https://github.com/microsoft/TypeScript) language service and standard library declarations from Microsoft Corporation, distributed under Apache-2.0. The plugin's `vendor` directory includes the upstream `LICENSE.txt` and `ThirdPartyNoticeText.txt`.

## Open Vetta

- Upstream: https://github.com/openvetta/open-vetta
- License: Apache-2.0
- Copyright: 2026 Vetta
- Used for: the desktop visual design. The palette values, tree-branch list styling, work-log gutters and the user-bubble entry spring in `src/styles/` and `src/components/Message.tsx` are adapted from Open Vetta's `apps/desktop` and `packages/theme-ui` sources.

This product includes software developed at Vetta (https://www.openvetta.com).

## dsh-claude-style

- Package: `dsh-claude-style`
- Upstream: https://github.com/Nwflower/dsh-claude-style
- License: MIT
- Copyright: Nwflower
- Used for: Claude Code Desktop warm ivory/dark palettes, clay accent tokens, composer card/popover geometry, turn navigator rail, file-change row merging, and transcript disclosure styling in `src/styles/` and `src/components/`.

## DeepSeek Harness client UI

- Packages: `@deepseek-ai/dsh-client-ui-chat`, `@deepseek-ai/dsh-client-ui-tool`, `@deepseek-ai/dsh-client-ui-primitives`
- License: MIT
- Copyright: 2026 DeepSeek
- Used for: the transcript's structure and geometry — the user bubble, message icon actions and clocks, the turn-process divider, process groups, reasoning and tool disclosure rows, text shimmer, result cards and Markdown rhythm in `src/components/Message.tsx`, `src/components/ToolCall.tsx`, `src/components/TranscriptPrimitives.tsx`, `src/styles/skin-messages.css`, and the outline icon artwork in `src/components/DshIcons.tsx`.

## picomatch

- Package: `picomatch` (`vendor/picomatch`)
- Upstream: https://github.com/micromatch/picomatch
- License: MIT
- Copyright: 2017-present Jon Schlinkert
- Used for: build/test/lint glob matching via `vite`, `vitest`, `fdir`, and `tinyglobby` (vendored locally with the `CVE-2026-112366` / `GHSA-fc5q-39xc-vjpf` single-branch repeated extglob ReDoS fix while upstream `picomatch <= 4.0.7` remains unpatched on npm).

## noVNC

- Package: `@novnc/novnc`
- Upstream: https://github.com/novnc/noVNC
- License: MPL-2.0
- Copyright: The noVNC authors (Joel Martin, Samuel Mannehed, Pierre Ossman, Cendio AB, and contributors)
- Used for: HTML5 RFB VNC desktop streaming canvas, clipboard forwarding, and Unicode X11 keysym input in Bot Mode Computer View (`src/builtin-plugins/bot-mode/computer-studio/BotVncCanvas.tsx`, `src/builtin-plugins/bot-mode/computer-studio/vncConnection.ts`). Unmodified MPL-2.0 source code is available at https://github.com/novnc/noVNC.

## Fonts

- Inter (`@fontsource-variable/inter`) — SIL Open Font License 1.1, Copyright The Inter Project Authors
- Noto Serif (`@fontsource-variable/noto-serif`) — SIL Open Font License 1.1, Copyright The Noto Project Authors
- JetBrains Mono (`@fontsource-variable/jetbrains-mono`) — SIL Open Font License 1.1, Copyright The JetBrains Mono Project Authors

## Core Bundled Libraries

When `scripts/prepare-harness-host.mjs` bundles the Harness Host for compilation with Bun, `esbuild` preserves third-party license banners (`legalComments: "eof"`). Core runtime and UI libraries bundled into Qianji include:

- `@deepseek-ai/cordis` & `@deepseek-ai/schemastery` — MIT License (microkernel IoC runtime and schema validation)
- CodeMirror 6 (`@codemirror/*`) — MIT License (code editor surface and language modes)
- xterm.js (`@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-web-links`) — MIT License (integrated terminal emulator)
- noVNC (`@novnc/novnc`) — MPL-2.0 License (HTML5 RFB VNC desktop client; unmodified source at https://github.com/novnc/noVNC)
- Mermaid (`mermaid`) & PlantUML (`@plantuml/core`) — MIT License (diagram rendering)
- DOMPurify (`dompurify`) — Dual-licensed under MPL-2.0 OR Apache-2.0 (selected under Apache-2.0 / permissive compatibility for HTML sanitization)
- Lucide (`lucide-react`) — ISC License (UI icon set)
- `ws` — MIT License (WebSocket server/client transport in Harness Host)
- PixiJS (`pixi.js`) — MIT License, Copyright 2013-2026 Mathew Groves, Chad Engler, and contributors (2D/2.5D WebGL rendering engine for Bot Mode Live2D stage)
- pixi-live2d-display (`pixi-live2d-display-lipsyncpatch`) — MIT License, Copyright Guansss, RaSan147, and contributors (Live2D Cubism 4 PixiJS integration and lip-sync bridge)
- JSZip (`jszip`) — MIT License, Copyright 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso (in-memory `.zip` Live2D package unpacking)

## Live2D Cubism Core & Sample Character Models

- Assets: `public/live2d/live2dcubismcore.min.js` and official Cubism 4 sample characters `Mao` (`public/live2d/Mao/`), `Hiyori` (`public/live2d/Hiyori/`), and `Rice` (`public/live2d/Rice/`)
- Upstream: https://www.live2d.com/ and https://github.com/Live2D/CubismWebSamples
- License: Live2D Proprietary Software License Agreement & Live2D Free Material License Agreement (https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html, https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html)
- Copyright: Live2D Inc. (`Hiyori Momose` character illustration by Kani Biimu)
- Used for: Built-in Bot Mode 2.5D Live2D companion stage, expressions, motions, and Cubism 4 `.moc3` WebGL runtime evaluation.

## MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

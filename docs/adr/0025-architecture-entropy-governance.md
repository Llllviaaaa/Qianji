# 0025 架构熵减治理与机械化约束基线

- 状态：已接受（扩展 [0005](0005-repository-layout.md)、[0016](0016-dynamic-plugins-and-hmr.md)、[0023](0023-frontend-microkernel-and-core-pluginization.md)、[0024](0024-agent-loop-v2-architecture.md)）；RPC 参数解析的归口位置由 [0026](0026-canonical-implementation-ledger.md) 修订为 `@qianji/rpc`
- 日期：2026-12-03

## 背景

在完成三平面拆分（[0005](0005-repository-layout.md)）、动态插件内核与热重载（[0016](0016-dynamic-plugins-and-hmr.md)）、前端微内核与核心插件化（[0023](0023-frontend-microkernel-and-core-pluginization.md)）以及 Agent Loop V2（[0024](0024-agent-loop-v2-architecture.md)）等连续大规模演进后，Qianji 已具备清晰的目标架构，但在全仓库 12 个工程治理域的 Day-1 全量基线审计中暴露出明显的历史演进熵增（详见证据账本 [ARCHITECTURE_MAP.md](../architecture/ARCHITECTURE_MAP.md)）：

1. **死代码与僵尸测试滞留**：微内核切换完成后，旧版单体组件（`src/components/shell/*`、`src/components/Sidebar.tsx` + `sidebar/*`、`SettingsModal.tsx` 等约 46 个文件、~9,000 行）在生产入口 `src/main.tsx` 中已完全不可达，却仍被 10 个遗留测试文件及 `src/dev/tauriStub.ts` 引用，持续制造双份心智负担与维护漂移。
2. **跨包与跨插件基础工具碎片化**：`isRecord` 存在 17 份实现、`writeJsonAtomic` / `writeFileAtomically` 存在 13+ 份实现（部分缺少防并发碰撞的唯一后缀或失败临时文件清理）、Host RPC 参数解析器（`asObject` / `reqString` / `rethrowRpcError`）跨 12+ 个文件重复拷贝、Bot OAuth 连接器重复实现 PKCE/回调/HTML 转义、`bindCallerEffect` 在 3 个契约包逐字复制、`LegacyContributionHost` 在 3 个核心插件中各复制一份。
3. **超大文件与隐式边界**：`tests/test-file-size-ratchet.test.ts` 中仍有 13 个超 500 行豁免上限未清零，且 `plugins/`（最高 1,434 行）与 `src-tauri/src/`（最高 1,627 行）尚未纳入文件规模棘轮；Rust 桌面壳中 9 个文件依赖 `lib.rs` 的 `use crate::*;` 全局通配引入，掩盖真实模块依赖图。
4. **渲染层松耦合全局通道蔓延**：微内核服务网格之外仍并存 16 个无类型 `window` `CustomEvent("qianji:*")` 通道与分散在多处的 `localStorage` 字面量键名，以及 `src/store/` 与 `src/stores/` 并立的目录命名。
5. **外部兼容边界需要显式防护**：部分历史兼容层（`@pid/*` 别名、`ctx.contributions` 镜像、`dsh-better-sidebar`、`PID_*` 环境变量回退等）已被 [0023](0023-frontend-microkernel-and-core-pluginization.md) 与 [ADR 索引](README.md) 承诺对外部插件与历史工作区保持兼容，重构中必须严防误伤。

## 决策

建立以“零并行权威、深度模块与删减纪律、机械化门禁、显式兼容边界、类型化服务网格”为核心的架构熵减治理基线，并通过 Wave 1–7 分阶段 PR（目标分支 `master`）落地，治理文档沉淀于 [`docs/architecture/`](../architecture/ARCHITECTURE_MAP.md)：

### 1. 单一权威实现原则（Zero Parallel Systems）
- 仓库内每项通用基础设施与领域契约只保留**唯一权威实现**：
  - 跨 Host 与 Renderer 的纯契约工具（如 `isRecord`、`normalizeWidgetId`）归口至 `@qianji/protocol`（严守 [0005](0005-repository-layout.md) 的 `src/` 仅允许从 `packages/*` 导入 `@qianji/protocol` 红线）。
  - Host 侧契约原语（`bindCallerEffect`、带唯一 nonce 与失败清理的 `writeFileAtomic` / `writeJsonAtomic`）归口至契约包 `@qianji/kernel`，使所有实现包无需新增 `IMPLEMENTATION_EDGES` 即可复用。
  - Host RPC 参数解析与错误映射归口至 `packages/host/src/rpc-params.ts`，Bot OAuth 公共原语归口至 `packages/host/src/bot/connectors/oauth-shared.ts`。
  - 前端遗留贡献隔离宿主 `LegacyContributionHost` 统一收敛至 `@qianji/client-slots` 并同步生成离线 `plugin-types/`。
- 任何迁移完成后必须执行**闭环清理**：同步迁移所有调用方与测试并删除被取代的旧实现，禁止保留仅由历史测试维持存活的死代码。

### 2. Ousterhout 深度模块与删减测试（Deletion Test）
- 每次新增抽象或拆分超大文件均须通过 **Ousterhout 删减测试**：拒绝 2–5 行透传包装（如仅转发 `describeError` 的 `errorText`、无实质封装的薄门面）与机械按行数切碎；每个模块应围绕清晰职责与稳定边界封装真实复杂度。
- 全仓库所有源码平面逐步统一受控文件规模预算：
  - `src/` 与 `packages/*/src/`：维持 500 物理行上限，通过 Wave 4–5 将 [`tests/test-file-size-ratchet.test.ts`](../../tests/test-file-size-ratchet.test.ts) 的 `OVERSIZED_CEILINGS` 从 13 项清零至 0。
  - `src-tauri/src/`：Wave 6 拆解超大模块并建立 Rust 卫生门禁（单文件物理行上限受控，禁止 `use crate::*;`）。
  - `plugins/`：Wave 7 拆解超大官方内置插件并将 `plugins/` 纳入文件规模棘轮。

### 3. 机械化门禁优先于文档口头约定
所有治理不变量必须固化为 CI / Vitest / ESLint / Cargo 自动化检查（并在 `.github/workflows/ci.yml` 与 `.github/workflows/secret-scan.yml` 中同步覆盖 `master` 与 `develop` 分支）：
- **ESLint 升级**：将当前已为 0 告警的 `@typescript-eslint/no-explicit-any` 与 `no-console` 从 `"warn"` 提升为 `"error"`；将禁止直接调用槽位 `.render()` 的规则扩展至 `src/builtin-plugins/**`（显式豁免非槽位渲染器如 `mermaid.render` / Pixi `renderer.render`）。
- **静态可达性门禁**：新增基于 TypeScript AST 的可达性测试，从 `src/main.tsx` 与 `src/dev/tauriStub.ts` 出发断言 `src/` 下不存在孤立死文件。
- **Rust 显式导入门禁**：新增 Rust 卫生测试，断言 `src-tauri/src/**/*.rs` 中 `use crate::*;` 为 0 且无超限单体文件。
- **三端配置单一真源**：`DEFAULT_SETTINGS` 统一源自 `@qianji/protocol` 的 `DEFAULT_APP_SETTINGS`（经 `src/types.ts` 导出），解除 `tauriStub.ts` 与 `test-appsettings-alignment.test.ts` 对已废弃 `SettingsModal.tsx` 的反向依赖。

### 4. 显式兼容边界与待决台账
- 凡涉及已公开外部插件契约、历史数据路径或产品功能存废的破坏性变更（包括 `@pid/*` 映射、`ctx.contributions` 22 个方法与 `dsh-better-sidebar` 兼容层、`PID_*` 环境变量与 `<workspace>/.pid/` 回退、双 UI `host.*` 工厂与独立 fallback 去向、11 个未在前端调用的 Rust `#[tauri::command]`、`packages/host/src/bot/` 独立成包、`.pid-*` CSS 选择器退场等），一律登记于 [PENDING_DECISIONS.md](../architecture/PENDING_DECISIONS.md)，**禁止在熵减重构中静默破坏**；必须经产品决策确认并通过后续 ADR 显式排期退场。

### 5. 类型化服务网格替代隐式全局通道
- 渲染层内建核心插件与宿主外壳之间的跨区域交互（导航、侧栏折叠/切换、工作区切换、退出确认、Markdown 导出等）统一收敛至 `src/kernel/services/` 中的类型化 Cordis 服务接口，逐步消除 16 个无类型 `window` `CustomEvent("qianji:*")` 通道，并将分散的 `localStorage` 键名收敛至统一存储键常量模块。

## 后果

### 正面影响
- 删除约 9,000 行不可达历史单体代码与僵尸测试，显著缩小新贡献者与编码 Agent 的上下文噪声。
- 消除 40+ 处重复工具实现与潜在文件写入竞态（原子写入缺唯一后缀/泄漏 `.tmp`），所有安全、错误映射与持久化行为集中在单一可测模块中。
- 将 `OVERSIZED_CEILINGS`、死代码、Rust 全局通配导入、`any`/`console` 等漂移风险转化为 CI 硬阻断，确保架构熵不会在后续迭代中回弹。
- 完整记录当前架构映射、分波任务池与待决清单（[`ARCHITECTURE_MAP.md`](../architecture/ARCHITECTURE_MAP.md)、[`TASK_POOL.md`](../architecture/TASK_POOL.md)、[`ENTROPY_REDUCTION_PROGRESS.md`](../architecture/ENTROPY_REDUCTION_PROGRESS.md)、[`PENDING_DECISIONS.md`](../architecture/PENDING_DECISIONS.md)），为持续治理提供可审计账本。

### 成本与权衡
- 治理周期跨越 Wave 1–7 多个独立 PR，要求每个波次保持严格闭环验证与分支隔离（统一基于 `master` 开分支并经独立审查后 squash 合并）。
- 出于外部插件向后兼容承诺，部分历史兼容桥接层（如 `@pid/*`、`ctx.contributions`、`host.*` 工厂回退）在获得正式退场批准前仍会短期并存，需通过 [PENDING_DECISIONS.md](../architecture/PENDING_DECISIONS.md) 持续跟踪。

## 备选方案

1. **一次性大爆炸式重写（Big-Bang Rewrite）**：在单一长分支上同步清理死代码、重构 Host/Renderer/Rust 并移除所有兼容层。**拒绝理由**：变更面过大、难以验证回归、极易误伤外部插件契约，且与渐进式可审计的 PR 治理目标冲突。
2. **仅做文档规范而不加 CI 门禁**：只输出架构地图与编码指南，不引入可达性检查、Rust 卫生检查或 ESLint 升级。**拒绝理由**：历史实践已证明缺乏机械化门禁的规范会在高速迭代中迅速失效；本 ADR 坚持将每条核心约束落盘为自动化测试或 Lint 规则。
3. **立即删除所有 `@pid/*` 与 `ctx.contributions` 兼容代码**：追求最短代码行数。**拒绝理由**：直接违背 [0023](0023-frontend-microkernel-and-core-pluginization.md) 与 [ADR 索引](README.md) 中对既有用户插件与工作区的兼容承诺，必须先通过 [PENDING_DECISIONS.md](../architecture/PENDING_DECISIONS.md) 明确版本退场窗口。

# 0026 熵减第二轮：规范实现账本、克隆棘轮与契约下沉

- 状态：已接受（修订 [0025](0025-architecture-entropy-governance.md) 中 RPC 参数解析的归口位置）
- 日期：2026-12-10

## 背景

[0025](0025-architecture-entropy-governance.md) 的 Wave 0–7 把死代码、超大文件、`use crate::*;` 和前端 `CustomEvent` 通道都清零了。此后又有 10 个提交进入 `master`（Bot 本机执行、审批卡片队列、工作台面板等）。在 `68aa613` 上重新做全量扫描，得到下面几类剩余熵：

1. **同一语义多份实现，且没有机器检查。** 0025 只为 `isRecord` 等少数工具做了一次性归并，没有阻止新的复制。用 TypeScript AST 比对函数体，`src/`、`plugins/`、`packages/*/src` 里还有 55 组逐字相同（≥ 5 行）的函数体，即 68 份多余副本。另有一批同名但已经分叉的实现，比如 Bot 日历日程摘要在 REST、MCP、ICS 三处各写了一遍，工作时段和空闲块阈值各不相同。
2. **契约放在实现包里。** RPC 参数校验（`asObject`、`reqString` …）归口在 `packages/host/src/rpc-params.ts`，但 `memory`、`prompt-context`、`mcp`、`tool-bash` 和官方插件都不能依赖 `@qianji/host`，只好各自再写一份 `recordOf`/`optionalCwd`/`requiredStr`。按 `sessionId` 查会话再抛 `SessionNotFound` 的写法也有 7 份。
3. **安全相关逻辑重复。** 子 agent 与 swarm worker 的“写入限定在工作区内”守卫是两份逐字复制的 `tools/pre-execute` 钩子和路径解析。
4. **服务契约被结构化断言复制。** `@qianji/permissions` 是实现包，功能包不能依赖它。于是 browser、computer、mcp、checkpoints、schedule、subagents、swarm 各自写 `ctx.get("permissions") as { modes(...): ... }`，Host 里对 `mcp`、`credentials`、`connectors`、`schedule` 等已有类型声明的服务也有同样的断言，共 41 处。这些副本会和真实接口逐渐分叉，编译器也就看不到破坏性改动。
5. **遗留兼容读取分散。** `QIANJI_COMPUTER_HELPER || PID_COMPUTER_HELPER` 在 3 处重复。PD-03 的退场因此需要改多个文件。

## 决策

### 1. 规范实现账本 + 克隆棘轮（机械化）

新增 [`tests/test-canonical-implementations.test.ts`](../../tests/test-canonical-implementations.test.ts)：

- `CANONICAL_HOMES` 为每个共享工具登记唯一的定义文件。同名的自由函数（声明，或绑定到变量的函数表达式）如果出现在其他文件里，测试就失败，并提示应从哪里导入。值为 `null` 表示该名字已退役，比如 `recordOf`、`boundPort`、`fmtHm`。
- 克隆棘轮：任意两个文件之间出现逐字相同（忽略空白）且 ≥ 5 行的函数体即视为克隆。`KNOWN_CLONES` 只登记棘轮引入前已有的克隆组，只能减不能增：新克隆直接失败，已消除的条目也必须删掉。
- 少数克隆是边界本身的代价：它们分处不同平面，或位于不能互相导入的官方插件中。这类克隆登记在 `ALLOWED_CLONES`，每条都写明理由；不允许把可消除的克隆塞进这里。

新增共享逻辑时，要么复用账本里的规范实现，要么把新实现登记进账本；不允许再复制一份。

同一规则还有一种隐蔽的第二份实现：经过测试的函数没有任何生产调用方，线上跑的是另一份没有测试的拷贝。[`tests/test-dead-exports.test.ts`](../../tests/test-dead-exports.test.ts) 因此要求每个导出的函数、类和常量都有生产代码引用；测试钩子、公共 API 等例外登记在它的 `ALLOWED` 名单里，每条写明理由，只能减不能增。

### 2. 契约下沉到契约包

- **RPC 参数校验归 `@qianji/rpc`**（[`packages/rpc/src/params.ts`](../../packages/rpc/src/params.ts)），取代 0025 的 `packages/host/src/rpc-params.ts`。新增 `optCwd`、`reqExistingCwd`、`optScope`、`reqSession`。Host、功能包和官方插件都从同一处导入。`@qianji/host` 的 `rpc.ts` 不再转发 `RpcError`/`RpcCall`，避免同一符号有两条导入路径。
- **会话日志派生 `finalAssistantText` 归 `@qianji/session`**，子 agent、协作代理和定时任务共用。
- **子会话写入限定归 `@qianji/subagents`**（[`workspace-guard.ts`](../../packages/subagents/src/workspace-guard.ts)）。每个 Host 根上只挂一个 pre-execute 钩子，各功能通过 `WorkspaceWriteGuardMessages` 保留自己的拒绝措辞；swarm 直接复用（`swarm → subagents` 是既有的 `IMPLEMENTATION_EDGES`）。

### 3. 服务契约只声明一次

- **权限服务契约归 `@qianji/agent`**（[`permissions.ts`](../../packages/agent/src/permissions.ts)），因为 agent 模式与权限模式本身就是 agent 的运行策略。它包括 `PermissionsService`、`SessionModes`、确认处理器类型和 `ctx.permissions` 的 Cordis 声明。`@qianji/permissions` 中的 `Permissions` 实现这个接口，不再自己声明 `Context.permissions`；模式词汇统一使用 `@qianji/protocol` 的 `PermissionModeName` / `AgentModeName`。“工具调用所在会话的生效模式”收敛为 `sessionEffectiveMode`。
- 外部插件的离线类型（`plugin-types/`）因此也能拿到有类型的 `ctx.permissions`。这只是新增类型，不改变运行时行为。
- [`tests/test-typed-service-access.test.ts`](../../tests/test-typed-service-access.test.ts) 从各包的 `declare module "@deepseek-ai/cordis"` 中收集已声明的服务名，禁止对这些服务做 `ctx.get("name") as ...` 断言；确有理由的例外登记在 `ALLOWED_CASTS` 中，并写明理由。

### 4. 深模块优先于转发与复制

- `WebServer.boundPort()` 取代 4 处读取 `server.address()` 的拷贝。
- MCP 的 stdio 与 Streamable HTTP 两个客户端共用抽象基类 `McpClientBase`（握手、分页列举、工具/资源/提示调用），传输层只提供 `request`/`notify`/`connect`/`close`。
- Bot 账户型连接器（Google REST 与 MCP）共用 `normalizeGmailMessage` 和 `summarizeCalendarDay`。
- 渲染层服务管线集中在 [`src/kernel/services/shared.ts`](../../src/kernel/services/shared.ts)：`trackContextEffect`（把可幂等释放的句柄绑定到调用方 fiber）、`ServiceEmitter`（监听者集合）、`publishSnapshot`（浅比较后发布快照）、`combineDisposers`。工具调用名与参数的读取集中在 [`src/lib/toolArgs.ts`](../../src/lib/toolArgs.ts)。
- Host 进程环境变量集中在 [`host-env.ts`](../../packages/host/src/host-env.ts) 读取。`PID_*` 回退仍然保留（PD-03），以后退场只需改这一个文件。

### 5. 行为差异先登记，不静默合并

几处实现之间的业务规则差异属于产品决策，先登记到 [PENDING_DECISIONS.md](../architecture/PENDING_DECISIONS.md)，不在熵减中改写。例如 ICS 日历曾用 09:00–19:00 和 60 分钟空闲块，REST/MCP 用 09:00–18:00 和 30 分钟；PD-11 确认后统一为后者。

### 6. 领域定义归 `@qianji/protocol`，文件之间无环

协议类型、模式与频率清单，以及 Host 与渲染层必须判断一致的规则（Bot 文件类型、配额错误识别、effort 标识）只在 `@qianji/protocol` 定义。机械约束：

- `tests/test-protocol-types.test.ts`：协议之外不得再声明与协议导出类型同形的类型或字符串联合，也不得手写权限模式 / agent 模式 / 调度频率清单。
- `tests/test-import-cycles.test.ts`：`src/`、`packages/*/src`、`plugins/` 内不允许文件级运行时循环依赖（含 `@qianji/client*` 别名）。
- `tests/test-design-tokens.test.ts`：无回退值使用的 `--qj-*` 令牌必须有定义。

### 7. 宿主界面与内置插件共用的代码放在插件里

内置插件不能导入宿主代码（ADR 0023），反方向没有这个限制。所以两边都需要的界面辅助放在对应内置插件的无副作用叶子模块里（如 `diagram-viewer/diagramEngine.ts`、`core-composer/composerKeys.ts`），宿主的旧版界面导入它。这样不需要扩大公开插件 SDK，也不预设 PD-04 最终保留哪套界面。

只有宿主界面（`src/components/`、`src/kernel/primitives/`）和插件注册器可以这样导入；内核服务、store 与 `src/lib/` 不得依赖任何插件，由 `tests/test-builtin-plugin-imports.test.ts` 检查。因此面板分屏算法（内核服务与 `core-workbench` 各一份）不适用；PD-13 已决定不为此扩大公开 SDK，两份保留到 PD-04 去掉其中一套界面为止。

## 后果

- 新增共享工具有了唯一的放置规则，Agent 也有可执行的检查。复制粘贴会在 CI 中失败，并给出规范实现的位置。
- `KNOWN_CLONES` 就是第二轮治理的待办清单，每消除一组删一条。
- 少量错误文本收敛为规范措辞。例如 MCP 参数类型错误统一为 `<key> must be a non-empty string`，分页溢出统一为 `MCP <method> exceeded 50 pages`。错误码不变。

## 备选方案

1. **只用比例阈值（如 jscpd 的重复率百分比）。** 拒绝：百分比允许新增复制被删除抵消，也定位不到“应该用哪个规范实现”。
2. **把 RPC 参数工具放进 `@qianji/protocol`。** 拒绝：`protocol` 同时被渲染层导入，应保持纯数据契约，不依赖 `RpcError` 与 Node 文件系统；`@qianji/rpc` 本来就是“Host 插件注册 RPC 方法”的契约包。
3. **把三套日历摘要直接合并成一套。** 拒绝：三套的工作时段与阈值不同，合并会改变用户可见的结果，需要先做产品决策（PD-11，已于 2026-12-11 确认并合并）。

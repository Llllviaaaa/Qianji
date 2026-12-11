# @qianji/bot

Bot 模式的 Host 端：独立的执行循环（`harness/`）、连接器（`connectors/`）、虚拟电脑与远程执行节点（`computer/`）、状态存储和 `bot.*` RPC 方法。从 `@qianji/host` 拆出，见 [ADR 0027](../../docs/adr/0027-retire-compatibility-layers.md)。

- 包的默认导出面是 cordis 插件（`apply`），`@qianji/host` 把它挂进独立的 Bot cordis 运行时。
- 对宿主进程的要求写在 [`src/host-ports.ts`](src/host-ports.ts)：一个插件目录和一个能接管 WebSocket upgrade 的 HTTP 服务。本包不依赖 `@qianji/host`。
- `ctx.connectors` 服务（`HostConnectorsService`）和 MCP OAuth 令牌存储（`McpOAuthTokenStore`）也在这里，Agent 侧通过本包使用它们。

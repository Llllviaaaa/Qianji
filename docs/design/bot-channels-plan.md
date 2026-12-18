# Bot 频道第一步：侧栏、分组、频道说明

> 已被取代：有了多个 Bot 之后，频道和分组已删除，每个 Bot 下直接是主聊天和会话，见 [ADR 0028](../adr/0028-several-bots.md)。下文只作历史记录，提到的 `store-channels.ts`、`BotSidebarChannels` 等文件已不存在。

状态：三步都已在 `feat/bot-channels` 分支实现。交互参照画板《千机 Agent 与 Bot 页面设计稿》的 Bot 屏。

与下文方案的差别：

- 主对话入口叫“主聊天”而不是“全部”，因为它现在还读不到各频道。
- 侧栏固定宽度 260px，不再支持拖动调宽；收起后是一条窄栏。
- 主聊天行不再显示“正在思考与回复”。
- `store-channels.ts` 之外，前端拆成 `BotSidebarChannels`、`BotSidebarMenus`、`BotSidebarDialog` 和 `botChannelsModel`。

## 范围

| 做 | 不做（第二步） |
|---|---|
| 左侧纯图标栏改为带文字的侧栏 | 任务页、制作页 |
| 旁聊以“频道”呈现在侧栏，可分组 | 主聊天读取所有频道 |
| 每个频道有说明和图标颜色 | 任务移到频道、按频道归属任务 |
| 移除旁聊抽屉 | 侧栏里的 Agent 会话列表 |

## 现状

- 旁聊已经是独立会话，支持新建、改名、置顶、归档和删除（[bot-threads-rpc.ts](../../packages/bot/src/bot-threads-rpc.ts)）。
- 左栏是 72px 图标栏（[BotLeftRail.tsx](../../src/builtin-plugins/bot-mode/BotLeftRail.tsx)），旁聊列表在抽屉里（`BotSideChatDrawer.tsx`，本次已删除）。
- 系统提示词由 [bot-harness.ts](../../packages/bot/src/harness/bot-harness.ts) 调 `buildBotSystemPrompt` 生成，调用处拿得到当前会话 id。
- 代码里的 “Channel” 已经指飞书等外部渠道（[BotChannelSections.tsx](../../src/builtin-plugins/bot-mode/BotChannelSections.tsx)）。所以代码继续用 `sideChat` 命名，只有界面叫“频道”。

## 数据与接口

`BotSideThreadInfo` 增加三个可选字段：

```ts
instructions?: string; // 频道说明，上限 1000 字
color?: string;        // 图标颜色
groupId?: string;      // 所属分组，空表示不分组
```

持久化状态增加 `sideGroups?: { id: string; name: string }[]`，快照一并返回。字段都可选，旧的 `state.json` 不用迁移。分组的折叠状态只存在前端。

| RPC | 改动 |
|---|---|
| `bot.sideChat.update` | 多接收 `instructions`、`color`、`groupId` |
| `bot.sideGroup.create` / `update` / `delete` | 新增。删除分组时，组内频道移出分组，不删频道 |

频道说明的生效方式：`buildBotSystemPrompt` 增加 `channel?: { name, instructions }`，当前会话是某个频道时拼进一段。主聊天不受影响。

新逻辑放进新文件 `packages/bot/src/store-channels.ts`，因为 [store.ts](../../packages/bot/src/store.ts) 已有 497 行，上限是 500。

## 界面

- **侧栏**（约 260px）：顶部“全部”，接着是频道区，底部“更多”收起搜索、动态、点子、目标、资源库、创建空间。任务页和制作页做出来之前不放入口。
- **频道区**：搜索、新建频道或分组、筛选（最近活动、名称、只看未读、显示已归档）。分组可折叠，收起时显示数量。
- **频道菜单**：重命名、频道说明、更换颜色、置顶、移到分组、归档、删除（保留现有的二次确认）。
- **抽屉的去向**：搜索、置顶、归档都搬到侧栏，`Ctrl+B` 改为收起和展开侧栏。
- **定时任务生成的旁聊**（`source: "scheduled"`）：不混进频道，归到一个默认收起的“定时任务记录”分组。
- 样式写在 [bot-sidebar.css](../../src/styles/bot-sidebar.css)，不动 `src/styles.css`。

“未读”目前没有对应数据。第一步用前端记录的“上次查看时间”和 `updatedAt` 比较，重装或换机器后会清零。

## 实施顺序

1. **后端与协议**：新字段、分组接口、提示词注入、单元测试，运行 `node scripts/generate-plugin-types.mjs`。
2. **侧栏**：新增 `BotSidebarChannels.tsx`，改造左栏。
3. **移除抽屉**并更新测试。

受影响的现有测试：[test-bot-sidebar-and-schedule.test.tsx](../../tests/test-bot-sidebar-and-schedule.test.tsx)、[test-bot-mode-ui.test.tsx](../../tests/test-bot-mode-ui.test.tsx)、[bot-mode.spec.ts](../../e2e/bot-mode.spec.ts)（断言了图标栏尺寸和抽屉）、[bot-ux-recovery.spec.ts](../../e2e/bot-ux-recovery.spec.ts)。

验收：

- 旧状态文件能正常打开，原有旁聊都出现在频道区。
- 频道说明出现在该频道的系统提示词里，主聊天和其他频道里没有。
- 删除分组不丢频道。
- `npm run typecheck`、`npm run lint`、`npm test`、`npm run test:doc-links` 和上述两个端到端测试通过。

## 动手前

工作区的 `master` 上还有未提交的改动（侧栏置顶、样式等）。建议先把它们提交到单独分支，再开新分支做这一步，避免两批改动混在一起。

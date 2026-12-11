# 0027 清除旧兼容层，并确认四项结构调整

- 状态：已接受（已实施）
- 日期：2026-12-11
- 修订：[0023](0023-frontend-microkernel-and-core-pluginization.md) §2.6（`ctx.contributions` 向后兼容的承诺）

## 背景

熵减第二轮结束后，待确认清单里剩下的事项都需要产品决定。项目负责人于 2026-12-11 逐项确认了下列决定。

## 决策

1. **删除旧兼容层，不设弃用期**（PD-01、PD-02、PD-03）。依赖旧写法的外部插件和脚本会直接失效。
   - `@pid/*` 模块别名，以及插件清单里的 `pid` 字段；
   - `ctx.contributions`。内置分发的插件（`plugins/*`）、脚手架模板和开发文档先迁到 `ctx.slots`，再删除旧接口；
   - 环境变量回退 `PID_HARNESS_TOKEN`、`PID_COMPUTER_HELPER`；
   - 对 `<workspace>/.pid/` 的读取（`harness.json`、`plugins/`、`skills/`、`memory.md`、项目根标记）。
2. **两套界面缩成一套**（PD-04）。宿主版是唯一实现。内置插件里的独立备用实现删除，插件组件只把属性交给宿主视图。宿主视图渲染出错时，由槽位内核已有的错误卡片（带“重试”）顶上，不另写提示组件。
3. **执行节点网关做成可运行的命令**（PD-14），并附[使用说明](../EXECUTION_NODE.md)。
4. **结构调整**：
   - JSON-RPC 方法的参数和返回值在 `@qianji/protocol` 里声明类型（PD-12）；
   - `bot-mode`、`swarm` 两个大型内置插件按需加载（PD-09）；
   - `packages/host/src/bot/` 拆成独立的 `@qianji/bot` 包（PD-06）。

## 保留不删

下列名字带旧前缀，但不在本次决定范围内：

- `~/.pid/` 到 `~/.qianji/` 的一次性数据迁移：删掉会让从旧版升级的用户丢失数据；
- `PID_SECRET_` 前缀过滤（`packages/tool-bash/src/sandbox.ts`）：它阻止密钥进入命令环境，删掉会削弱保护；
- hooks 拿到的 `PIDESKTOP_HOOK_EVENT`、`PIDESKTOP_WORKSPACE`：目前没有其他名字可用；
- `.pid-*` CSS 类名（PD-07 仍待确认）；
- `dsh-better-sidebar` 适配（[0006](0006-better-sidebar-in-host.md)），除非它只能依附于 `ctx.contributions`。

## 后果

- 用旧写法的插件需要改用 `@qianji/*`、`qianji` 清单字段和 `ctx.slots`。
- 仍把配置放在 `<workspace>/.pid/` 的项目需要把目录改名为 `.qianji/`。
- 原先用 `registerKeybinding` 的快捷键改用 `shortcutService` 后，会先于焦点元素处理按键（旧接口排在内置快捷键之后）。输入框、代码编辑器和终端里默认仍不触发。
- 旧接口里 ID 为 `code` 的工作台标签不再能抢占 `code` 别名；`code` 始终指向内置的代码工作区。要替换它，用 `workbench.panes` 注册 `files`、`editor`、`code` 三个 key。
- 宿主视图渲染失败时，用户看到带“重试”的错误卡片，而不是功能较少的替代界面。
- 新增 Host 方法要先写进 `@qianji/protocol` 的某张 `*RpcMethodMap`，否则 `tests/test-rpc-method-map.test.ts` 失败。第三方插件自己注册的方法不受影响。

## 备选方案

- **先加弃用提示，下一版本再删**：负责人选择直接删除。
- **反过来保留插件版、删除宿主版**：宿主版功能更全（见 PD-04 的对照审计），迁移量和行为变化风险都大得多。

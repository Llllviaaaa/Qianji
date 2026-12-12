# 千机 0.4.1

- 在「扩展插件 → 插件市场」搜索 14 款官方插件。可在 Agent 模式按需安装「文本工坊」和「便笺板」，整理文本、格式化 JSON 或按项目记录想法。
- 在「设置 → 通用 → 应用更新」选择自动下载、仅提醒或手动检查。下载完成后由你决定何时重启，更新后可以查看本次改动。
- 重新打开会话时恢复未发送的草稿。还原文件前可以预览变动，载入画布示例时可以保留原稿。
- 修复定时任务的间隔、执行时间和提醒识别问题。Bot 还可以从本地 ICS 日历查看会议和时间冲突。

## 安装与升级

推荐 Windows x64 用户下载 [Qianji_0.4.1_x64-setup.exe](https://github.com/Llllviaaaa/Qianji/releases/download/v0.4.1/Qianji_0.4.1_x64-setup.exe)。已安装带更新功能的 0.4.0 可直接在「帮助 → 检查更新」里升级。没有该入口的旧版需要手动安装一次。

使用 MSI 部署的用户建议继续用 MSI 手动升级。单独的 qianji.exe 依赖配套的 harness 目录，首次安装请使用安装包。

## 文件校验

应用内更新使用 Tauri 更新签名。Windows 安装包和程序未使用 Authenticode 代码签名，系统可能提示发布者未知。手动下载时，可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 对照附件 `SHA256SUMS.txt` 核验文件。

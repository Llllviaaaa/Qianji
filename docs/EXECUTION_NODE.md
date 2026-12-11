# 远程执行节点

Bot 模式的「远程桌面」可以把命令、文件读写和屏幕操作放到另一台机器上执行。`gateway` 命令就是跑在那台机器上的入口：它只开一个端口，校验访问密钥后，把请求转给本机的服务。

## 前提：网关后面的服务

网关本身不执行任何命令。远程机器上需要先有下列服务在监听（本仓库**不包含**这些服务）：

| 服务 | 默认端口 | 网关路径 | 用途 |
| --- | --- | --- | --- |
| exec | 1337 | `/exec/*` | 执行命令、读写和传输文件 |
| windows | 1339 | `/windows/*` | 截图、窗口列表、键鼠操作 |
| desktop | 6080 | `/vnc/desktop/*` | 实时屏幕（websockify） |
| fork | 6081 | `/vnc/fork/*` | 第二路屏幕，可选 |

`exec`、`windows`、`desktop` 都在监听时，节点才算就绪。

## 启动

1. 在仓库里打包出单个 JS 文件（需要先 `npm install`）：

   ```bash
   node scripts/prepare-harness-host.mjs --bundle-only
   ```

   产物是 `node_modules/.cache/qianji-harness-host/host.mjs`。把它复制到远程机器即可，那边只需要 Node.js 22 或更高版本。安装版 Windows 客户端自带的 `qianji-harness.exe` 支持同样的 `gateway` 子命令。

2. 生成一个访问密钥（32–256 位，只含字母、数字、`_`、`-`）：

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

3. 用环境变量传入密钥并启动。密钥不接受命令行参数，避免出现在进程列表里。

   ```bash
   export QIANJI_EXECUTION_NODE_KEY='<上一步生成的密钥>'

   # 对外提供 HTTPS
   node host.mjs gateway --bind 0.0.0.0 --tls-cert cert.pem --tls-key key.pem

   # 或：只在 Tailscale / 局域网地址上提供 HTTP
   node host.mjs gateway --bind 100.64.0.10

   # 或：只监听本机（默认），由 SSH 隧道或反向代理接入
   node host.mjs gateway
   ```

   按 `Ctrl+C` 停止。

## 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--port` | `8443` | 网关监听端口 |
| `--bind` | `127.0.0.1` | 监听地址。不带证书时只能是本机或私网地址 |
| `--tls-cert` / `--tls-key` | 无 | PEM 证书和私钥，两个一起给 |
| `--box-host` | `127.0.0.1` | 上表四个服务所在的主机 |
| `--exec-port` / `--windows-port` / `--desktop-port` / `--fork-port` | `1337` / `1339` / `6080` / `6081` | 各服务端口 |

## 在千机里连接

打开 Bot 模式的设置 →「电脑」→「远程桌面」，填写：

- **执行节点地址**：例如 `https://box.example.com:8443`；
- **节点访问密钥**：启动时用的同一个密钥；
- 用 HTTP 连接局域网或 Tailscale 地址时，打开「专用网络允许 HTTP」。

点「测试连接」会显示 exec、windows、desktop 三项是否可用，然后「保存并启用节点」。

## 安全

拿到密钥就能在那台机器上执行任意命令。请把网关放在专用机器或虚拟机上；经过公网时必须使用 HTTPS；密钥泄露后换一个新密钥并重启网关。

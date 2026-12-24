# ShellX

[English](./README.md) · **简体中文**

一个小巧、精致的终端 + 文件传输客户端 —— 跨平台（Windows / macOS / Linux），开源，基于 Tauri + Rust + React。

当前版本：**v0.37.4** —— 见 [`docs/release-notes/`](docs/release-notes/) 了解本版本变更。

> **正在用 v1.0.0 ~ v1.3.0？** 版本号从 v0.37.0 起回到了 0.x 线，所以应用内更新永远不会提示你：按 semver，0.37.0 比 1.3.0 旧，更新器会说"已是最新版本"。[手动安装一次最新版](https://github.com/Clarence404/shellx/releases/latest)，之后更新就恢复正常了。没有别的问题，也不会丢任何数据。

<p align="center">
  <img src="docs/images/hosts.png" alt="侧边栏按分组展示的主机列表" width="49%">
  <img src="docs/images/tunnels.png" alt="一个视图里的所有端口转发" width="49%">
</p>
<p align="center"><sub>主机列表可分组、可搜索 · 所有主机的端口转发汇总在一个视图
</sub></p>

---

## 1. ShellX 是什么

ShellX 是一个桌面应用，提供：

- **SSH 终端**（多 tab）—— 连接 Linux / BSD / macOS 服务器，主题、字体、光标样式全可定制；支持公钥（Ed25519/RSA/ECDSA）或密码认证（包括只通过 keyboard-interactive 接受密码的服务器），连接时对照 `~/.ssh/known_hosts` 验证 host key。Ctrl+Shift+C/V 复制粘贴，多行粘贴先预览再执行，右键菜单提供复制 / 粘贴 / 全选。Ctrl+Shift+F 搜索回滚缓冲，带匹配计数、全部高亮，以及区分大小写 / 全字 / 正则三个开关。保存主机的会话掉线后会在原 tab 内自动退避重连（回滚内容与布局保留），重连放弃后显示手动「重新连接」按钮
- **标签可拖动** —— 按住标签横向拖即可调整顺序：被拖的标签抬起跟手，其余的让开位置。选中态是在标签之间滑过去的，不是从一个闪到另一个
- **本地终端** —— 在 SSH 会话旁边直接打开本机 shell（Windows 默认 PowerShell，可在设置里换任意 shell）
- **串口终端** —— 串口视图实时列出 COM 口（USB 转串口带芯片名）和已保存的连接；一键 115200 8N1 快速连接，或保存完整线路参数（波特率、数据位/停止位、校验、流控）。会话直接在视图内打开，每个会话可单独切换本地回显、选择回车发送的行结束符（CR / LF / CRLF / 无），方便对接不回显的设备
- **SSH 隧道（端口转发）** —— 全新的「隧道」总览页在一个视图里列出所有主机的所有转发规则；直接点启动即可开通（主机若未连接，shellx 会在后台悄悄开一条 SSH 传输），断线自动退避重连、开机自动启动指定隧道、行内拖拽排序、跨主机移动规则免删除重建、局域网共享（绑定 0.0.0.0），点复制按钮弹出菜单，本地地址和等价的 `ssh -L` 命令两项都带真实值一眼可选；也能粘贴 `ssh -L …` 命令批量导入
- **结构化日志** —— 「设置 → 日志」实时查看所有隧道、会话、文件传输、SFTP、监控、Host key、钥匙串、更新子系统的事件；按级别/类别/关键字筛选、点行看完整 JSON、一键导出 jsonl 用于反馈 bug；日志文件按天轮转在 `~/.shellx/logs/` 下，保留 7 天
- **SFTP 文件浏览器** —— WinSCP 风格的双面板（本地 ↔ 远程），支持拖拽上传下载、目录传输、暂停/继续/取消，还能把文件直接拖出窗口放到桌面或资源管理器。传输条按"一次拖拽一行"展示——两万个文件的文件夹也只占一行，带自己的进度、速度和剩余时间，不会刷出一长串文件列表。远程文件可用自己的编辑器打开（右键，或在「编辑」模式下双击），每次保存自动上传回服务器；编辑器和双击行为都可在设置里指定。从终端切到文件视图时，会直接定位到 shell 当前所在的目录——服务器端不需要任何配置；头部的链条按钮可以钉住当前目录，不跟随
- **FTP 视图** —— 专门的 SFTP / FTP / FTPS 连接视图，同样的双面板、传输队列和拖拽。为老设备而生：文件名编码（自动 / UTF-8 / GBK）、被动/主动模式、显式/隐式 TLS——明文 FTP 会被明确标出。已保存的 SSH 主机一键导入为 SFTP 连接。目录列表带缓存，目录树在专属连接上后台预热——连上远处的服务器之后，到处点都是瞬时的
- **命令补全** —— 在任意提示符下输入即弹出下拉：`h` 是你在这台主机敲过的命令历史，`c` 是内置常用命令词典。↑/↓ 选、Tab 上屏；直接回车永远执行你敲的原文。纯本地实现——服务器上不装任何东西，疑似携带密码的命令不会被记录
- **命令片段** —— 把值得少敲一遍的命令存起来，任何终端里 Ctrl+Shift+K 调用：筛选、回车，命令落在终端输入行上（可按片段开启"选中即执行"）。命令里的 `${名称}` 会在使用时变成待填的空、实时预览最终命令；片段库随配置导入导出走
- **会话监控** —— 通过同一条 SSH 连接排查 Linux 主机的诊断面板。概览页四张实时卡片（CPU / 内存 / 网络 / 磁盘 I/O）各自点进专属页：CPU 分解为用户态 / 内核态 / 等待 IO / 被抢占，带每核占用、压力阻塞与负载；内存看「可用」而不是「空闲」，并给出换入换出速率；磁盘给出每设备的 %util、await、IOPS、inode 占用，以及整机真实文件系统的总容量；网络按网卡列出错误与丢包计数、TCP 连接状态分布。进程表含状态（D 为卡在 IO）、RSS、运行时长和完整命令行，可排序可筛选。图表保留一小时历史，可选 1m / 5m / 15m / 1h 窗口。探测到时还有 Docker 容器 tab（每容器 CPU / 内存 / 网络 / 块设备；被监控用户只能通过免密 sudo 访问守护进程时也能用）和红色「异常」tab（列出失败的 systemd 单元，附一键复制的 journalctl / 重启命令）。刷新间隔 1–30 秒可调
- **阈值告警** —— 在「设置 → 告警」设定 CPU、内存、磁盘、交换分区、每核负载的阈值，还可以监视进入 `systemctl --failed` 的单元。已连接的主机在监控面板关闭时仍每 10 秒采样，告警会通过右下角提示、系统通知、侧边栏角标和监控面板的告警页签找到你。超标要连续几次采样才报，报过之后有静默期，回落到阈值以下一段才算恢复。默认关闭
- **保存主机 + 系统密钥链** —— 存一次主机信息，从侧边栏或 `+` 菜单一键连接；密码存在 OS 的 keychain 里，不会明文写配置。主机可以归入分组（生产 / 测试 / 家里…），分组可折叠并显示在线台数；列表支持按名称、地址、用户或分组搜索，回车直接连接第一个匹配项。Ctrl 点选 / Shift 选一段可以多选，一次确认批量删除
- **导入导出** —— 直接从 `~/.ssh/config` 导入主机（通配符、`Match` 块、`Include` 行会列为已跳过并说明原因，而不是悄悄丢掉），也能把整套配置打包成一个 JSON 文件带到另一台电脑：主机、隧道规则，设置可选。密码和密钥口令留在系统钥匙串里，永远不写进文件 —— 文件里只记录哪些主机曾经存过密码，导入时会告诉你哪几台需要重新输入。也能直接从 **FinalShell、PuTTY、Xshell、SecureCRT、MobaXterm** 把保存的会话搬过来——主机、文件夹（变成分组）和认证设置都带过来，被客户端自家加密锁住密码的那几台，首次连接时再填密码
- **亮色 / 深色主题** —— 默认亮色；在设置里切换后整个应用（包括终端配色）联动
- **双语界面** —— 在设置里一键切换整个界面的中英文，实时生效
- **分栏** —— 把 tab 拖到某个窗格的边缘即可分栏，拖到中间是两格互换，拖到主区最外圈则整行置顶/置底、整列靠左/靠右。同方向再分保持等分；拖分隔条改比例，双击拉平。每个窗格右边缘有一条带文字的活动栏，各自切换终端 / 文件 / 隧道 / 监控；想把宽度拿回去就把它收起，收起后在窗格内任意位置右键、或按 Ctrl+Shift+1 ~ Ctrl+Shift+4 照样能切
- **高级设置** —— 「设置 → 高级」可调 SSH 连接超时与 keepalive、SFTP 并发数、终端回滚缓冲、会话与隧道重连间隔及重试上限，以及日志记录到多细
- **自动更新** —— 启动时静默检查新版本（可关闭）；发现新版本会弹出"更新内容"对话框，展示这版改了什么，一键下载并重启，也可以忽略该版本（标题栏的下载按钮会打开「更新中心」，在其中检查并把结果留在界面上）；也可以随时在「设置 → 关于」手动检查；发布包用 Minisign 签名

单个 ~7 MB 的安装包，无运行时依赖（Tauri 打包一个小的 Rust 二进制，复用 OS 自带的 WebView 而不是打包 Chromium —— 这就是为什么这么小）。

---

## 2. 架构

ShellX 分成前后端两半，中间隔着一层清晰的 IPC 边界。

<img src="docs/architecture.zh-CN.svg" alt="ShellX 架构图" width="100%">

### 前端

`src/` 是 TypeScript 写的 React 应用，Vite 打包。里面**不直接**访问网络 —— 所有远程/本地 IO 都走一层薄的 `ipc/*.ts` 包装，通过 Tauri 的 `invoke()` 调后端。状态放在 Zustand store（`src/state/`）：会话列表、保存的主机、正在进行的传输、外观设置。

### 后端

`src-tauri/src/` 是一个 Tauri 包裹的 Rust binary crate。它暴露一组 `#[tauri::command]` 函数（`src-tauri/src/ipc/`）供前端调用。层次结构：

- **transport/** —— 网络连接的字节传输。目前只有 TCP，trait 留了扩展空间。串口走的是完全独立的路径（见下面的 `protocol/serial.rs`），根本不经过这个 trait。
- **protocol/** —— SSH（用 [`russh`](https://github.com/warp-tech/russh)）、SFTP、FTP/FTPS（`ftp/`）、串口（`protocol/serial.rs`，基于 `serialport` crate）。认证、PTY、channel、resize、文件传输。
- **session::SessionManager** —— 用 UUID 索引每个活跃连接。每个会话跑一个专门的 `tokio` 任务，双向搬运字节（通过 `session:data` / `session:closed` 这样的 Tauri 事件给前端）。
- **monitor/** —— 通过独立的 SSH 会话轮询已连接的 Linux 主机，采集 CPU/内存/网络/磁盘指标、进程、Docker 容器和失败的 systemd 单元，把快照流式推给前端。
- **transfer/** —— 以后台 `tokio` 任务跑上传/下载：进度、暂停/继续、取消。
- **local/** —— 本机文件系统：list、mkdir、rename、copy、磁盘枚举（给磁盘选择器用）。
- **store/**、**settings/** —— sqlite 存储的保存主机 / 串口配置 / 命令历史，以及 JSON 设置文件。
- **hostkeys/**、**keys/** —— 基于 `known_hosts` 的 host-key TOFU 验证，以及磁盘上私钥的发现。
- **sshconfig/**、**bundle/**、**clients/** —— 读取 `~/.ssh/config` 用于导入；主机/隧道/设置打包成单个 JSON 文件的导出导入；以及扫描其他 SSH 客户端（FinalShell、PuTTY、Xshell、SecureCRT、MobaXterm）保存的会话用于导入。
- **logs/** —— 上面每个子系统写入的结构化事件日志，支撑「设置 → 日志」。

### 前后端通信

- **命令 → 响应**：前端 `invoke("sftp_upload", args)`，Rust 跑对应 handler，返回可 JSON 序列化的结果或错误。
- **后端主动推流**：Rust `emit` Tauri 事件（`session:data`、`transfer:progress`、`transfer:done`、`connection:closed` 等）；前端 `listen` 更新 store。

新增一个文件操作？在 `src-tauri/src/ipc/` 写一个 command，`src/ipc/` 写一层包装。新增一个传输层？在 `src-tauri/src/transport/` 实现 trait。

---

## 3. 本地跑起来

这一节是给想从源码构建 ShellX 的开发者的。**你不用懂 Rust 或 Tauri** —— 工具链处理了绝大部分事。只需要装一次几个东西。

### 3.1 装工具链（只装一次）

**全平台：Node.js + pnpm**（前端要用）：

1. 从 [nodejs.org](https://nodejs.org/) 装 Node.js 20 LTS 或以上。验证：

   ```bash
   node --version
   ```

2. 全局装 pnpm：

   ```bash
   npm install -g pnpm
   pnpm --version
   ```

**全平台：Rust**（后端要用）。Rust 自带一个叫 `cargo` 的工具，相当于 Rust 界的 `npm`。两个东西一起装，通过 `rustup`：

- **Windows / macOS / Linux 一键安装**：

  访问 [rustup.rs](https://rustup.rs/) 按指引装。就一条命令：

  ```bash
  # macOS / Linux
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
  ```

  ```powershell
  # Windows —— 从 https://rustup.rs/ 下载并运行 rustup-init.exe
  ```

  一路默认。装完关掉终端重开，验证：

  ```bash
  cargo --version    # 类似 cargo 1.83.0
  rustc --version    # 类似 rustc 1.83.0
  ```

**分平台的额外依赖**：

| 系统    | 还需要装                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------- |
| Windows | **Visual Studio Build Tools**（C++ 工作负载）。首次运行 `rustup` 会主动提示你装 —— 接受即可。**WebView2** Windows 11 已内置；Windows 10 装一次 [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。 |
| macOS   | **Xcode Command Line Tools** —— `xcode-select --install`。                                          |
| Linux   | `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`（Debian/Ubuntu；其他发行版参考 [Tauri prerequisites](https://tauri.app/start/prerequisites/)）。 |

### 3.2 拉代码 + 装前端依赖

```bash
git clone <this-repo>
cd shellx
pnpm install
```

这一步把前端依赖（React、xterm.js、Zustand 等）下载到 `node_modules/`。

Rust 依赖在第一次编译时自动下载，**不用你手动 `cargo install` 任何东西**。

### 3.3 开发模式运行

```bash
pnpm tauri:dev
```

发生的事：

1. Vite 在 1420 端口启动开发服务器（前端文件改动自动 HMR）。
2. Cargo 编译 Rust 后端。**第一次编译 5–15 分钟**，会下载约 2 GB Rust 依赖到 `src-tauri/target/`。之后都是增量编译，几秒钟。
3. 弹出 ShellX 的原生窗口。改 React 文件 → HMR 热更新；改 Rust 文件 → Tauri 自动重编译并重启窗口。

关掉窗口就退出开发服务器。

开发构建使用独立的配置目录 `~/.shellx-dev/`（主机、设置、日志、隧道规则），标题栏会显示
**DEV** 标记，因此可以和已安装的 ShellX 同时运行：不会共用数据库、不会互相覆盖设置，
也不会抢同一个隧道端口。该目录初始为空，需要主机数据时用「设置 → 导入导出」搬过来。
`SHELLX_CONFIG_DIR` 的优先级仍然最高。

> **crates.io 慢 / GFW 用户**：仓库自带 `src-tauri/.cargo/config.toml` 指向 `rsproxy.cn`，不用你配置。

### 3.4 打 release 安装包

```bash
pnpm tauri:build
```

产物在 `src-tauri/target/release/bundle/` 下：

- **Windows**：`bundle/msi/shellx_<version>_x64_en-US.msi` 和 `bundle/nsis/shellx_<version>_x64-setup.exe`
- **macOS**：`bundle/dmg/shellx_<version>_universal.dmg`
- **Linux**：`bundle/appimage/shellx_<version>_amd64.AppImage`、`bundle/deb/shellx_<version>_amd64.deb`、`bundle/rpm/shellx-<version>-1.x86_64.rpm`

Release 构建 5–15 分钟（开了 LTO）。

### 3.5 测试

```bash
# 前端测试（Vitest + Testing Library）
pnpm test --run

# Rust 单元测试
cd src-tauri && cargo test --lib

# Rust 集成测试（进程内 SSH / SFTP fixture —— 不需要 Docker）
cd src-tauri && cargo test --features test-fixtures --test ssh_integration
cd src-tauri && cargo test --features test-fixtures --test sftp_integration
```

TypeScript 类型检查：

```bash
pnpm tsc --noEmit
```

---

## 快捷键

| 动作                    | Windows / Linux                  | macOS                            |
| ----------------------- | -------------------------------- | -------------------------------- |
| 新建 tab                | `Ctrl+Shift+T`                   | `Cmd+T`                          |
| 关闭 tab                | `Ctrl+Shift+W`                   | `Cmd+W`                          |
| 上一个 / 下一个 tab     | `Ctrl+Tab` / `Ctrl+Shift+Tab`    | `Ctrl+Tab` / `Ctrl+Shift+Tab`    |
| 命令面板                | `Ctrl+K`                         | `Cmd+K`                          |
| 侧边栏抽屉开关          | `Ctrl+Shift+B`                   | `Cmd+B`                          |
| 终端内搜索              | `Ctrl+Shift+F`                   | `Ctrl+Shift+F`                   |
| 命令片段                | `Ctrl+Shift+K`                   | `Cmd+Shift+K`                    |
| 终端复制 / 粘贴         | `Ctrl+Shift+C` / `Ctrl+Shift+V`  | `Ctrl+Shift+C` / `Ctrl+Shift+V`  |
| 切换左侧活动栏          | `Ctrl+1` … `Ctrl+5`              | `Cmd+1` … `Cmd+5`                |
| 切换窗格视图            | `Ctrl+Shift+1` … `Ctrl+Shift+4`  | `Cmd+Shift+1` … `Cmd+Shift+4`    |
| 收起 / 展开活动栏       | `Ctrl+Shift+A`                   | `Cmd+Shift+A`                    |

Windows/Linux 上用 `Ctrl+Shift+T` / `Ctrl+Shift+W`（不是 `Ctrl+T` / `Ctrl+W`），避免和终端里的常用绑定冲突（bash / tmux 通常都用 `Ctrl+T` 和 `Ctrl+W`）。

---

## 常见问题

**刚装完发布的安装包，不是从源码构建的？** 下面这两条是给你的；再往下都是给从源码构建 ShellX 的开发者的。

**Windows 提示"Windows 已保护你的电脑"（SmartScreen）** —— 安装包还没做代码签名（签名在 v1.0 路线图上）。点 **更多信息**，再点 **仍要运行**。

**macOS 提示应用"已损坏，无法打开" / "无法验证开发者"**（Gatekeeper）—— 同样是没签名。打开 **系统设置 → 隐私与安全性**，往下翻能看到被拦截的提示，点 **仍要打开**。如果没看到这一栏，改用命令行手动清掉隔离标记：`xattr -cr /Applications/ShellX.app`，再重新打开。

**`error: Missing manifest in toolchain 'stable-…'`** —— Rust toolchain 安装中途被打断（Windows Defender 经常干这事）。修：

```bash
rustup toolchain uninstall stable
rustup toolchain install stable --profile minimal --force
rustup component add cargo rust-std
cargo --version && rustc --version
```

**下载老是失败，报 `os error 2`（文件在传输中被重命名）** —— Defender 在跟 rustup 抢文件。设 `RUSTUP_DIST_SERVER=https://rsproxy.cn` 和 `RUSTUP_UPDATE_ROOT=https://rsproxy.cn/rustup` 再试。

**`warning: output filename collision at ... shellx.pdb`** —— 无害。`[lib]` 和 `[[bin]]` 共享 crate 名。构建正常，二进制能跑。详见 [rust-lang/cargo#6313](https://github.com/rust-lang/cargo/issues/6313)。

**Windows Defender 拦截你本地构建出来的 `target/debug` 或 `target/release` exe**（不是上面说的安装包——同一个根因，不同的二进制）—— 右键 → 属性 → **解除阻止**。

---

## 许可证

MIT —— 见 [`LICENSE`](LICENSE)。

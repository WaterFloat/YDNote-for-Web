<p align="center">
  <img src="docs/assets/banner.svg" alt="YDNote for Web — 有道云笔记非官方原生桌面壳">
</p>

<p align="center">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2.x-24C8DB?style=flat-square">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-stable-000000?style=flat-square&logo=rust&logoColor=white">
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android%20%7C%20HarmonyOS-4B5563?style=flat-square">
  <img alt="Status" src="https://img.shields.io/badge/status-macOS%20%26%20HarmonyOS%20verified-2EA043?style=flat-square">
</p>

<p align="center">
  把有道云笔记网页版装进一个轻量原生窗口。
</p>

> [!WARNING]
> **非官方项目。** 本项目与网易有道及其关联公司无任何关联。
> “有道云笔记”名称、Logo 及相关素材归权利人所有，本项目仅用于个人学习与技术研究。
> 本项目全程使用 **DeepSeek Harness** 完成，作者本人未亲手编写任何一行代码。
> 本项目**仅用于个人学习**，不构成任何商业用途，作者**不承担任何法律责任**。
> 签到等操作通过网页版同源接口完成，可能随官方策略调整失效，也可能触发风控；
> 请自行评估账号风险，并遵守有道云笔记的服务条款。使用本项目即表示你已知悉并自行承担后果。

## 项目简介

YDNote for Web 是一个基于 **Tauri 2** 的桌面套壳：Rust 创建原生窗口，直接加载
`https://note.youdao.com/web/`，再通过 `initialization_script` 注入一小段原生 JavaScript，
在不修改网页源码、不重写编辑器的前提下增强使用体验。

它只做三件事：

- **原生窗口**：用系统 WebView 承载网页版，不捆绑 Chromium；
- **页面增强**：补上网页版缺少的签到、界面精简和 Markdown 预览锁定；
- **跨端复用**：窗口、注入脚本和签到逻辑集中在一套 Tauri 工程里，目标覆盖 5 端。

笔记内容、登录态和同步仍然完全发生在有道云笔记官方网页端，本项目不代理、不存储你的笔记数据。

## 功能

| 功能 | 说明 |
|---|---|
| **原生窗口** | 窗口由 Rust 创建，顶层加载网页版；桌面端按 URL 自动切换登录页 / 主界面尺寸，启动时先隐藏再显示，避免窗口闪跳。 |
| **签到 + 空间状态** | 头像菜单顶部展示昵称、VIP 标识、已用 / 总空间、进度条和签到按钮；每 60 秒刷新签到状态；深浅色主题自动适配。 |
| **界面精简** | 隐藏「开通会员 / 官网 / 客户端下载 / 云协作」及紧凑侧栏的 VIP 图标；移除「账号设置 / 账号信息」菜单项。展开型与紧凑型侧栏均适配。 |
| **增强功能设置** | 侧栏回收站后注入设置入口，可开关「锁定 Markdown 预览模式」与「额外签到入口」；展开型与紧凑型侧栏均可用。 |
| **Markdown 默认预览** | 劫持 `localStorage.md_mode`，打开 `.md` 文件时不再沿用上次的编辑模式，默认进入预览。 |
| **登录页改造** | 登录页只保留中间白卡片：隐藏云朵背景、顶部导航和版权区，卡片顶部补上「图标 + 有道云笔记」。手机号、邮箱、扫码、第三方登录、注册全部保留。 |
| **第三方登录独立窗口** | 网页 `window.open` 的 OAuth 页面弹成独立 Tauri 窗口，复用父窗口 WebView 配置，Cookie 共享，授权完成后父页面可正常收到登录态。 |
| **后退 / 刷新** | 左下角视图切换栏新增两个按钮，与官方按钮同风格，展开型和紧凑型侧栏都可用。 |
| **无闪烁** | 用 `MutationObserver` + `requestAnimationFrame` 合帧处理 Angular 重渲染；登录页外围元素用早注入 CSS 隐藏，避免“先显示再消失”。 |

## 界面预览

**主窗口**——左侧栏提供展开型与紧凑型两种布局：

<p align="center">
  <img src="docs/assets/screenshots/img1.webp" alt="主窗口整体界面 - 非紧凑型" width="100%">
  <br>
  <em>展开型（非紧凑型）侧栏</em>
</p>

<p align="center">
  <img src="docs/assets/screenshots/img2.webp" alt="主窗口整体界面 - 紧凑型" width="100%">
  <br>
  <em>紧凑型侧栏</em>
</p>

**原生头像菜单**——签到入口与笔记空间状态：

<p align="center">
  <img src="docs/assets/screenshots/img3.webp" alt="原生头像菜单：签到 + 空间状态" width="100%">
</p>

**登录页**——仅保留中间登录卡片：

<p align="center">
  <img src="docs/assets/screenshots/img4.webp" alt="登录页" width="38%">
</p>

## 平台支持

| 平台 | 渲染内核 | 状态 |
|---|---|---|
| macOS | WKWebView | ✅ 已跑通（Apple Silicon） |
| Windows | WebView2 | 🚧 待真机验证（代码/配置就绪，含 CI） |
| Linux | WebKitGTK 4.1 | 🚧 待真机验证（代码/配置/CI 就绪，含 deb + AppImage） |
| Android | Android System WebView | 🚧 待真机验证（工程与 APK 就绪） |
| HarmonyOS | ArkWeb | ✅ 已真机验证（ArkTS 原生壳 + ArkWeb，完整交互通过） |

> 目前 **macOS** 经过真机验证（登录、笔记列表、编辑器、签到、登录页改造）。
> **HarmonyOS** 已完成真机验证：ArkTS + ArkWeb 原生壳在 HarmonyOS 平板上部署运行，ArkWeb 加载有道网页，登录、笔记列表、编辑器等完整交互均已跑通。
> **Windows** 已完成打包配置（WebView2 + NSIS）、注入脚本平台感知与 CI 构建，产物生成与交互验证待真机完成（详见 [docs/windows-porting.md](docs/windows-porting.md)）。
> **Linux** 已完成打包配置（WebKitGTK 4.1 + deb / AppImage）、本机打包脚本与 CI 构建；**本期不需要改任何 Rust 代码**（Linux 分支在 v6.7 已就位），真机构建与交互待验证（详见 [docs/linux-porting.md](docs/linux-porting.md)）。
> **Android** 已完成工程结构、构建脚本与注入脚本集成，本机已产出 debug / release（未签名）APK，真机交互验证待完成（详见 [docs/android-porting.md](docs/android-porting.md)）。
> 本项目不规划 iOS，也不发布应用商店版本。

## 架构

主窗口由 `src-tauri/src/lib.rs` 用 `WebviewWindowBuilder` 创建，加载网页版入口；
Tauri 的 `initialization_script` 会在文档创建时注入 `src-tauri/inject/signin-panel.js`。
脚本运行在 `note.youdao.com` 同源上下文里，只操作 DOM 和调用页面已有接口。

```mermaid
flowchart TB
    A["Tauri 2 / Rust"] --> B["原生窗口 WebviewWindow"]
    B --> C["系统 WebView"]
    C --> D["note.youdao.com/web"]
    A -.->|"initialization_script 注入"| C
    D --> E["签到 / 空间状态"]
    D --> F["界面精简"]
    D --> G["Markdown 预览锁定"]
    A --> H["窗口尺寸策略 / OAuth 子窗口"]
```

几个关键取舍：

- **顶层导航，不用 iframe**：避免 WKWebView 对第三方 iframe 的 Cookie 限制，登录态更接近 Safari 实测环境。
- **窗口由 Rust 创建**：`initialization_script` 只能通过 Rust API 设置，`tauri.conf.json` 的 `windows` 保持为空。
- **注入脚本不依赖框架**：纯原生 JS，直接运行在页面里，方便在 WKWebView / WebView2 / ArkWeb 之间复用。
- **登录页不是重写**：保留官方登录组件的全部能力，只隐藏外围元素、补 logo，降低风控和兼容风险。

## 快速开始

### 环境要求

- **Node.js** 20.19+ 或 22.12+
- **pnpm** 10（`corepack enable` 后按 `packageManager` 字段自动切换）
- **Rust** stable
- 对应平台的 Tauri 2 系统依赖：Xcode Command Line Tools、WebView2、`webkit2gtk`、Android SDK / NDK 等

完整的平台依赖见 [Tauri 官方文档](https://tauri.app/start/prerequisites/)。

### 开发

```bash
pnpm install
pnpm dev
```

### 打包

```bash
pnpm build
```

产物位于 `src-tauri/target/release/bundle/`。当前仓库**不提供预编译安装包**，请自行构建。

> [!NOTE]
> `scripts/dev.sh` 和 `scripts/build.sh` 是维护者本机（macOS arm64）的便利脚本，
> 内固化了 `/tmp` 下的隔离 Cargo / pnpm 缓存路径。其他平台或普通环境请直接使用上面的 `pnpm` 命令。

## 使用

1. 首次启动进入登录页，手机号、邮箱、扫码或第三方登录均可。
2. 进入主界面后点击右上角头像，菜单顶部即为签到区；签到成功后按钮变为「已签到」，并提示奖励空间。
3. 左下角 `←` / `⟳` 分别是后退和刷新。
4. 打开 `.md` 文件默认进入预览模式；手动切换编辑模式后，下次打开仍会回到预览。

## 目录结构

```text
YDNote-for-Web/
├── src-tauri/
│   ├── src/lib.rs                  # 窗口创建、尺寸切换、OAuth 子窗口、注入入口
│   ├── inject/signin-panel.js      # 页面增强：签到 / 精简 / 登录页 / 导航
│   ├── capabilities/               # 桌面端权限
│   ├── ohos/                       # 鸿蒙权限占位
│   └── tauri.conf.json
├── apps/harmony/                   # HarmonyOS 原生壳（ArkTS + ArkWeb）
│   ├── entry/src/main/ets/entryability/EntryAbility.ets   # 窗口模式判定 + 卡片式窗口
│   ├── entry/src/main/ets/pages/Index.ets                 # ArkWeb 承载 + 注入脚本
│   ├── entry/src/main/resources/rawfile/inject/signin-panel.js  # 与桌面共用的增强脚本
│   └── build-profile.json5         # 签名配置
├── app/                            # Vite + TS 渲染层（Stage 0 PoC 壳，当前运行时未使用）
├── docs/                           # 逆向、方案与 PoC 记录
│   ├── assets/banner.svg
│   ├── windows-porting.md          # Windows 版开发记录（WebView2 + NSIS + CI）
│   ├── linux-porting.md            # Linux 版开发记录（WebKitGTK 4.1 + deb/AppImage + CI）
│   └── poc/                        # macOS PoC / 签到集成记录
├── scripts/                        # 构建脚本（含 build-windows.ps1、build-linux.sh、build-linux-multi.sh、assemble-linux-multi.py、build-harmony.sh、deveco.sh）
├── .github/workflows/windows.yml   # Windows CI 构建（NSIS 安装包）
├── .github/workflows/linux.yml     # Linux CI 构建（deb + AppImage）
├── PLAN.md                         # 完整技术方案与决策记录（v6.8）
└── README.md
```

## 文档

| 文档 | 内容 |
|---|---|
| [PLAN.md](PLAN.md) | 总体方案、平台路线、风险与变更记录 |
| [docs/project-structure.md](docs/project-structure.md) | 目录结构与文件职责 |
| [docs/windows-porting.md](docs/windows-porting.md) | Windows 版开发记录（WebView2 + NSIS + CI） |
| [docs/linux-porting.md](docs/linux-porting.md) | Linux 版开发记录（WebKitGTK 4.1 + deb/AppImage + CI） |
| [docs/harmony-porting.md](docs/harmony-porting.md) | HarmonyOS 原生壳开发记录（ArkTS + ArkWeb） |
| [docs/poc/macos-desktop.md](docs/poc/macos-desktop.md) | macOS 桌面 PoC 记录 |
| [docs/poc/checkin-integration-plan.md](docs/poc/checkin-integration-plan.md) | 签到 + 空间状态集成方案 |
| [docs/browser-requirements.md](docs/browser-requirements.md) | 有道网页版的浏览器 / 内核要求 |
| [docs/tauri-revisit.md](docs/tauri-revisit.md) | Tauri 重新评估与最终路线 |

## HarmonyOS 版

HarmonyOS 版采用 **ArkTS + ArkWeb 原生壳**（不依赖 Tauri `feat/open-harmony` 分支），工程位于 [`apps/harmony/`](apps/harmony/)。**已在 HarmonyOS 平板真机验证通过**（登录、笔记列表、编辑器等完整交互）。

- **渲染**：ArkWeb（Chromium 内核，系统提供）承载 `https://note.youdao.com/web/`。
- **增强**：通过 `javaScriptOnDocumentStart` 注入与桌面端**同一份** `signin-panel.js`（签到 / 界面精简 / 登录页改造 / Markdown 预览锁定）。
- **登录形态**：按窗口模式自适应——2in1 / Pad 自由多窗等**窗口式**用卡片式登录（窗口缩到卡片尺寸并居中）；手机 / 折叠屏 / Pad 全屏用默认网页登录。
- **站外链接**：`onLoadIntercept` 拦截主框架导航，非有道域拉起系统默认浏览器。

**构建**（需 DevEco Studio 已生成匹配 `com.dudu.ydnote` 的签名材料）：

```bash
scripts/build-harmony.sh              # 签名构建
scripts/build-harmony.sh --unsigned   # 无签名构建
```

产物：`apps/harmony/entry/build/default/outputs/default/entry-default-signed.hap`。
详细开发记录见 [docs/harmony-porting.md](docs/harmony-porting.md)。

## Windows 版

Windows 版仍走 **Tauri 2 原生壳**（系统 WebView2，无需 Electron），与 macOS 共用同一份 `src-tauri/` 工程与 `signin-panel.js` 注入脚本。

- **渲染**：WebView2（Evergreen，Chromium，系统提供）承载 `https://note.youdao.com/web/`；未装运行时由 NSIS 安装包 `downloadBootstrapper` 自动下载。
- **打包**：NSIS 安装包（当前用户安装，中英双语），`bundle.windows` 已在 `src-tauri/tauri.conf.json` 配置；按架构各出一个（x86 / x64 / arm64）。
- **签到参数**：注入脚本按运行平台自动切换 `device_type/_platform/_system`（Windows/macOS/Linux），macOS 行为不变。
- **构建**：Windows 本机用 `scripts/build-windows.ps1`（`-Arch x86|x64|arm64`），或推送后由 `.github/workflows/windows.yml` 矩阵在 GitHub 上构建并产出三个架构的安装包。

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Arch x64
```

产物：`src-tauri\target\<triple>\release\bundle\nsis\YDNote-for-Web_1.0.1_<arch>-setup.exe`。
> MSI / NSIS 均为单平台安装包，一个文件不能内置多套原生二进制；本方案按架构分发（x86 / x64 / arm64 各一）。
> 若接受恒以 32 位运行，单个 x86 安装包即可装遍 x86 / x64 / ARM64（WOW64 / x86 模拟）。
详细开发记录见 [docs/windows-porting.md](docs/windows-porting.md)。

## Linux 版

Linux 版同样走 **Tauri 2 原生壳**（系统 **WebKitGTK 4.1**，不捆绑 Chromium），与 macOS / Windows
共用同一份 `src-tauri/` 工程与 `signin-panel.js` 注入脚本。窗口尺寸常量与注入脚本平台探测在 v6.7 已就位；
v6.16 起 Linux / Windows 也支持系统托盘小图标（登录后显示，关窗驻留托盘，见 `src-tauri/src/tray.rs`）。

- **渲染**：系统 WebKitGTK 4.1（WebKit 系，与 macOS WKWebView 同源）承载 `https://note.youdao.com/web/`。
- **打包**：`deb`（Debian / Ubuntu / Deepin / UOS）+ `AppImage`（免安装、跨发行版通用）；
  **不做 rpm**（Fedora / Arch 等非 deb 系用 AppImage 覆盖）。
  `bundle.linux` 已在 `src-tauri/tauri.conf.json` 配置（deb 依赖由 `dpkg-shlibdeps` 按真实动态库自动生成）。
- **签到参数**：沿用 v6.7 的注入脚本平台感知，Linux 桌面自动走 `device_type=Linux` / `_platform=linux`
  （服务端若拒绝可回退 Mac 参数）。
- **构建**：Linux 本机用 `scripts/build-linux.sh`（含系统依赖预检），或推送后由
  `.github/workflows/linux.yml` 在 GitHub 上构建 deb + AppImage。

```bash
scripts/build-linux.sh                       # x64，出 deb + AppImage
scripts/build-linux.sh -Arch arm64           # arm64
scripts/build-linux.sh -Bundles appimage     # 只出 AppImage
```

产物：`src-tauri/target/<triple>/release/bundle/{deb,appimage}/`。

> [!IMPORTANT]
> **最低版本门槛：需要 WebKitGTK 4.1（libsoup3 版）**。Ubuntu 24.04+ / Debian 13+ / Fedora 40+ 可用；
> **Ubuntu 22.04 / Debian 12 只有 4.0，无法构建也运行不了产物**。构建依赖见
> [docs/linux-porting.md](docs/linux-porting.md) §四.1。

**多架构**：Linux 的 ELF 是单架构的（没有 macOS Universal 那样的通用二进制，也没有 Windows
式的 x86→ARM 模拟），所以**一个原生二进制无法同时跑 x86_64 和 aarch64**。本项目提供两种分发：

1. **按架构单包**（`x86_64` / `aarch64` 各一个 deb + AppImage）——最稳，各跑各的架构。
2. **混合架构包**（`scripts/build-linux-multi.sh`）——**一个 deb + 一个 AppImage 内嵌双架构可执行文件**，
   入口是**架构无关的 shell 启动器**，运行时按 `uname -m` 选择对应架构执行：

   ```bash
   scripts/build-linux-multi.sh --build   # 先构建 x64 + arm64，再组装混合包
   ```

   - 混合 deb：`Architecture: all`，装 `/usr/bin/ydnote-for-web`（shell 启动器）+ `/usr/lib/ydnote-for-web/{x86_64,aarch64}/ydnote-for-web`（双架构二进制），`Conflicts/Replaces` 按架构单包。
   - 混合 AppImage：`[shell 脚本头部] + [tar.gz 数据段]`——头部由系统原生 `/bin/sh` 解析（任意架构可跑），数据段内含各架构**原始二进制**（`bin/ydnote.x86_64` / `bin/ydnote.aarch64`）；运行时按 `uname -m` 提取对应二进制到缓存并 `exec`（只物化一次），首次运行顺带安装 `.desktop` 桌面菜单项，支持 `--install` / `--uninstall`。**它**不是** FUSE 型标准 AppImage**（标准 AppImage 的 runtime 是单架构 ELF，无法跨架构）。

详细开发记录见 [docs/linux-porting.md](docs/linux-porting.md)。

## 路线图

- [x] macOS 桌面 PoC：登录、笔记列表、编辑器
- [x] 签到 + 空间状态嵌入原生头像菜单
- [x] 推广入口 / 账号项清理，展开型与紧凑型侧栏适配（含紧凑侧栏设置入口）
- [x] Markdown 默认预览
- [x] 增强功能设置面板（Markdown 预览锁定 / 额外签到入口开关）
- [x] 登录页白卡片 + 第三方登录独立窗口
- [x] 启动、菜单、登录页无闪烁
- [x] HarmonyOS（ArkTS + ArkWeb 原生壳）开发与真机部署验证
- [x] Linux（WebKitGTK 4.1）打包配置 + 构建脚本 + CI（deb / AppImage，代码零改动）
- [ ] Linux（WebKitGTK）真机验证：配置/CI 就绪，产物生成与交互待完成
- [ ] Windows（WebView2）真机验证：配置/CI 就绪，产物生成与交互待完成
- [ ] Android（System WebView）真机验证：工程与 debug APK 就绪，交互待验证
- [x] 站外链接改用系统默认浏览器打开（HarmonyOS `onLoadIntercept`、Android `shouldOverrideUrlLoading`；**桌面端待实现**）
- [ ] 桌面端站外链接拦截：macOS / Windows / Linux 尚未做 `on_navigation` + opener
- [ ] 正式签名发布：Windows 代码签名 / macOS 公证 / 版本 tag（当前产物均未签名）

## 隐私

- 本项目**不包含统计、遥测或第三方分析**，不会向自建服务器上传数据。
- 登录 Cookie 由系统 WebView 持久化；增强脚本只在页面内存中读取昵称、空间用量等信息用于展示。
- 笔记、账号和签到请求直接发往 `note.youdao.com`；第三方登录请求发往对应的 OAuth 提供方。

## 贡献

欢迎提交 Issue / PR，尤其是 Windows、Linux、Android、HarmonyOS 的真机验证结果。

提交前请确认：

- 不要提交 `node_modules/`、`dist/`、`src-tauri/target/`、Cookie、签名证书或真实笔记内容；
- UI 问题请附平台、系统版本、截图和复现步骤；
- 修改注入脚本时，请说明选择器依据，避免误伤笔记正文或其他页面元素。

## 致谢

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — 本项目全程由该智能开发环境完成，作者本人未亲手编写任何一行代码
- [Tauri](https://tauri.app/) — 跨平台原生应用框架
- [有道云笔记网页版](https://note.youdao.com/web/) — 被承载的 Web 应用
- [cc-switch HarmonyOS 移植](https://atomgit.com/qq8864/cc-switch-harmonyos) — 鸿蒙路线参考
- [Shields.io](https://shields.io/) — README 徽章

## 许可证与素材

本项目源代码以**非商业用途许可**发布（[LICENSE](LICENSE)）：允许自由使用、复制、修改、分发，但**仅限非商业目的**；任何商业使用须事先取得作者书面授权。该许可**不是 OSI 标准开源许可**，属于「源码公开、限非商业用途」。

- 项目代码：非商业用途许可，版权归作者所有。
- 「有道云笔记」名称、Logo、登录页图形等：版权归网易有道及其关联公司所有，仅用于界面还原与项目说明，不构成任何授权；本项目不授予其任何商标或权益。
- 第三方开源依赖遵循各自许可证。

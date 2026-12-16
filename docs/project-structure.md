# 目录结构与文件职责

状态：骨架已建立（2026-12-03），对应方案 v4.3。仅建立结构与占位，功能实现待确认。

## 顶层

```
YDNote/
├── PLAN.md                     主方案（变更记录到 v4.3）
├── README.md                   项目入口与导航
├── package.json                前端依赖 + Tauri CLI 脚本（pnpm）
├── pnpm-workspace.yaml         pnpm workspace（包含 app）
├── rust-toolchain.toml         Rust 工具链（1.95，与参考项目一致）
├── .gitignore                  忽略 node_modules/target/凭据等
├── app/                        前端工程
├── src-tauri/                  Tauri Rust 后端
├── docs/                       方案、验证、PoC 文档
├── scripts/                    构建/辅助脚本（build-windows.ps1、build-linux.sh、build-linux-multi.sh、assemble-linux-multi.py、build-harmony.sh、deveco.sh 等）
└── .github/workflows/          CI/CD（windows.yml、linux.yml 已建）
```

## 前端 `app/`

| 路径 | 职责 | 状态 |
|---|---|---|
| `app/index.html` | HTML 入口 | 占位 |
| `app/vite.config.ts` | Vite 配置，dev 端口 1420 与 tauri.conf 对齐 | 已建 |
| `app/tsconfig.json` | TypeScript 配置 | 已建 |
| `app/src/main.tsx` | 应用入口，加载有道网页 + 注入签到 UI | 骨架 |
| `app/src/api/checkin.ts` | 签到 API 协议封装（参数拼接） | 骨架（协议已验证） |
| `app/src/components/SignInButton.tsx` | 签到按钮组件 | 占位 |
| `app/src/assets/` | 静态资源 | 空 |
| `app/public/` | 公共文件 | 空 |

**关键设计决策（待 PoC 定）**：签到请求在前端 `fetch` 还是 Rust 侧发。
- 前端 fetch：简单，但要验证 WebView 的 CORS/Cookie（curl 验证过，WebView 未验证）。
- Rust 侧发：用 HTTP client 直接带 Cookie，规避 CORS，但要处理 Cookie 共享。

## 后端 `src-tauri/`

| 路径 | 职责 | 状态 |
|---|---|---|
| `Cargo.toml` | Rust 依赖（tauri 2 + serde） | 骨架 |
| `build.rs` | tauri-build | 已建 |
| `src/main.rs` | 桌面入口 | 已建 |
| `src/lib.rs` | 共用入口（`mobile_entry_point` 宏 + Rust 创建窗口 + 注入脚本 + 按登录态同步托盘 `sync_tray_for_login()` + 关窗分流） | **已实现** |
| `src/tray.rs` | 桌面三端系统托盘 / 菜单栏图标（v6.16）：macOS 模板图 + Accessory 隐 Dock；Windows/Linux 彩色 32×32 品牌图；左键/菜单唤回、菜单「显示主窗口/退出」、登录后关窗驻留托盘、未登录退出 | **已实现（待 Win/Linux 真机）** |
| `inject/signin-panel.js` | 注入脚本：签到块（嵌入头像菜单，v5.3 消除闪烁）+ 空间状态 + 头像菜单清理（v5.4 移除「账号信息」项）+ 隐藏推广块（v5.4 MutationObserver 合帧消除闪现）+ 强制 MD 恒为预览模式（v5.5 劫持 `localStorage.md_mode`）+ 登录页外围精简（v5.7 `tidyLoginPage()` 隐藏 `.bg/.hd/.ft`、透明+禁滚动，白卡片全功能保留）+ 早注入 CSS 防闪现（v5.8 高特异性覆盖官方 margin）+ 登录页 logo「图标 + 有道云笔记」（v5.9 `injectLoginLogo()`，取自原登录页 SVG；拖动由标准 Visible 标题栏原生处理）+ 启动/logo 无闪现、logo 固定下移 45px 由扫码页覆盖层自动盖住（v6.0，DOMContentLoaded 同帧插入 + `transform:translateY(45px)`，不测量）+ VIP 徽章按 `is_vip/is_svip/userType` 条件渲染（v6.1）+ 左下角「后退/刷新」按钮注入（v6.1 `injectNavButtons()`，遍历全部 `.view-container` 覆盖展开态/紧凑态，复用官方 `.btn-column` 样式） | **已实现并验证** |
| `locales/` | 双语应用名（v6.4）：`zh-Hans/InfoPlist.strings`（有道云笔记 网页版）、`en/InfoPlist.strings`（YDNote for Web），经 `bundle.macOS.files` 注入 `.lproj` | **已实现并验证** |
| `icons/` | 品牌应用图标（v6.2）：源自登录页 logo 的蓝色圆角底板 + 白色笔形，`tauri icon` 生成全套尺寸 + `icon.icns` / `icon.ico` / Android mipmap / iOS AppIcon；另含菜单栏模板图 `trayTemplate.png` / `trayTemplate@2x.png`（v6.3，纯黑笔形，`icon_as_template` 自动反色） | **已实现并验证** |
| `src/commands/mod.rs` | Tauri IPC 命令（暂不需要，签到走同源 fetch） | 占位 |
| `src/signin/mod.rs` | 签到逻辑（Rust 侧，暂不需要） | 占位 |
| `capabilities/default.json` | 桌面权限 | 骨架 |
| `ohos/capabilities/ohos.json` | 鸿蒙权限（已移出 capabilities/，避免稳定版解析报错） | 骨架 |
| `.cargo/config.toml` | OHOS 交叉编译配置（SDK 路径占位） | 骨架 |
| `icons/` | 各平台图标 | 已生成 PNG（占位） |
| `tauri.conf.json` | Tauri 主配置（`windows: []`，窗口由 Rust 创建） | **已实现** |

**桌面窗口实现说明**：`tauri.conf.json` 的 `windows: []`，窗口由 `lib.rs` 用 `WebviewWindowBuilder` 创建，
因为注入脚本 `initialization_script()` 只在 Rust API 提供（配置 schema 无此字段）。
窗口顶层导航加载 `https://note.youdao.com/web/`，注入 `signin-panel.js`。

**鸿蒙路线 A 说明**：`feat/open-harmony` 分支的依赖 patch（`[patch.crates-io]`）暂未写入 `Cargo.toml`，避免污染桌面构建。在 Stage 0 OHOS PoC 阶段按 [tauri-revisit.md §六](tauri-revisit.md) 和参考项目补齐。

## 文档 `docs/`

| 文档 | 内容 |
|---|---|
| `browser-requirements.md` | 浏览器门槛、Safari 实测、各端内核 |
| `checkin-reverse-engineering.md` | 签到 API 逆向与完整闭环验证 |
| `electron-on-harmonyos.md` | 鸿蒙 JIT / ArkWeb 内核证据 |
| `embedded-chromium.md` | 内嵌浏览器可行性（Tauri 不能内嵌 Chrome） |
| `android-wrapper-options.md` | Android 套壳方案 |
| `windows-porting.md` | Windows 版开发记录（WebView2 + NSIS + CI） |
| `linux-porting.md` | Linux 版开发记录（WebKitGTK 4.1 + deb/AppImage + CI） |
| `tauri-revisit.md` | Tauri 重评估、最终路线 |
| `project-structure.md` | 本文件 |
| `poc/macos-desktop.md` | Stage 0 macOS PoC（成功） |
| `poc/checkin-integration-plan.md` | 签到+空间集成（已实现） |
| `platforms/` | 各平台专项文档（待补） |

## HarmonyOS 原生壳 `apps/harmony/`

> 状态：**已构建出签名 HAP**（2026-12-07）。路线由 Tauri `feat/open-harmony` 切换为 ArkTS + ArkWeb 原生壳，详见 [docs/harmony-porting.md](harmony-porting.md) 与 PLAN.md v6.6。

| 路径 | 职责 | 状态 |
|---|---|---|
| `apps/harmony/AppScope/app.json5` | 应用级配置（bundleName `com.dudu.ydnote`、版本、图标） | 已建 |
| `apps/harmony/build-profile.json5` | 产品与签名配置（DevEco 生成的 `com.dudu.ydnote` 签名材料） | 已建 |
| `apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets` | 入口 Ability：`initializeWebEngine`、窗口模式判定（`getWindowStatus`）、卡片式窗口缩放居中、加载页面 | **已实现** |
| `apps/harmony/entry/src/main/ets/pages/Index.ets` | 主页面：`Web` 组件承载有道网页、`javaScriptOnDocumentStart` 注入脚本、`onLoadIntercept` 站外链接拦截 | **已实现** |
| `apps/harmony/entry/src/main/resources/rawfile/inject/signin-panel.js` | 与桌面端**同一份**页面增强脚本（签到/精简/登录页/Markdown 锁定），经 `getRawFileContentSync` 读取注入 | **已实现** |
| `apps/harmony/entry/src/main/module.json5` | 模块配置（deviceTypes: phone/tablet/2in1，INTERNET 权限） | 已建 |
| `apps/harmony/entry/oh-package.json5` | 纯原生壳，无第三方依赖（不依赖 `@ohos-rs/ability`） | 已建 |

**关键设计**：
- **窗口模式自适应**：`EntryAbility` 用 `window.getWindowStatus()` 判定。窗口式（`UNDEFINED`/非全屏/非分屏/非最大化）→ 卡片式登录（`resize` 到 451×808vp + `moveWindowTo` 居中）；全屏/分屏/最大化 → 默认网页登录。
- **注入开关**：`Index.ets` 先注入 `window.__YNOTE_CARD_LOGIN__ = <bool>`，再注入 `signin-panel.js`；脚本内 `CARD_LOGIN` 据此决定是否精简登录页（默认 `true`，桌面行为不变）。
- **站外链接**：`onLoadIntercept` 仅拦截 `isMainFrame()` 的 http/https 导航，非有道/登录/授权域拉起系统 `openLink`。

**构建**：`scripts/build-harmony.sh`（签名）/ `--unsigned`（无签名）。产物 `entry/build/default/outputs/default/entry-default-signed.hap`。

## Windows 原生壳 `src-tauri/`（共用工程）

> 状态：**配置/CI 就绪，真机构建与交互待验证**（2026-12-08）。Windows 与 macOS 共用同一套 Tauri 工程与注入脚本，详见 [docs/windows-porting.md](windows-porting.md) 与 PLAN.md v6.7。

| 路径 | 职责 | 状态 |
|---|---|---|
| `src-tauri/tauri.conf.json` | `bundle.windows`：`webviewInstallMode: { "type": "downloadBootstrapper" }` + NSIS（currentUser、中英双语、语言选择器） | **已配置** |
| `src-tauri/inject/signin-panel.js` | 签到参数按运行平台探测（`YNOTE_PLATFORM`：Windows→`_platform=pc`、Linux→`linux`、默认 macOS 已验证），桌面三端共用 | **已实现** |
| `scripts/build-windows.ps1` | Windows 本机 NSIS 打包（`pnpm install` → `tauri build --bundles nsis`） | 已建 |
| `.github/workflows/windows.yml` | windows-latest 编译 x64 MSVC + 渲染层，上传 NSIS 安装包 | 已建 |

**关键设计**：
- **渲染内核**：系统 WebView2（Evergreen，Chromium），未装时 NSIS 安装器用 downloadBootstrapper 自动下载。
- **窗口尺寸**：与 macOS 共用 `apply_window_layout`；Windows 标准标题栏下 `LOGIN_H = 780`（客户区，无需再加标题栏）。
- **关窗行为**（v6.16）：登录后关窗隐藏到任务栏通知区托盘（应用驻留），未登录关窗直接退出；托盘图标行为与 macOS 菜单栏对齐。

## Linux 原生壳 `src-tauri/`（共用工程）

> 状态：**配置/CI 就绪，Rust 编译检查通过，真机构建与交互待验证**（v6.8；v6.16 新增托盘图标）。
> Linux 与 macOS / Windows 共用同一套 Tauri 工程与注入脚本，详见 [docs/linux-porting.md](linux-porting.md) 与 PLAN.md v6.8 / v6.16。

| 路径 | 职责 | 状态 |
|---|---|---|
| `src-tauri/tauri.conf.json` | `bundle.linux`：`deb.section: "network"` / `deb.priority: "optional"`（`depends` 留空，由 `dpkg-shlibdeps` 自动生成）+ `appimage.bundleMediaFramework: false` | **已配置** |
| `src-tauri/inject/signin-panel.js` | 签到参数 Linux 分支（`device_type=Linux`、`_platform=linux`，`v6.7` 已实现） | **已实现** |
| `scripts/build-linux.sh` | Linux 本机/容器打包（`-Arch x64\|arm64`、`-Bundles deb,appimage`、`-Target`；含 pkg-config 依赖预检） | 已建 |
| `scripts/build-linux-multi.sh` + `scripts/assemble-linux-multi.py` | **混合架构包**：一个 deb（`Architecture: all`）+ 一个 shell 壳 AppImage（`[shell 头部] + [tar.gz 数据段]`，内嵌双架构原始二进制），按 `uname -m` 选择执行、首次运行装 `.desktop` 菜单项；组装器纯 Python 标准库 | 已建（本机端到端自测通过） |
| `.github/workflows/linux.yml` | ubuntu-latest 出 deb + AppImage，构建后 `dpkg-deb --info` / `file` 校验产物 | 已建 |

**关键设计**：
- **渲染内核**：系统 WebKitGTK 4.1（libsoup3 版；`Cargo.lock` 锁定 `webkit2gtk(-sys)` 3.1.0）。**硬门槛**：Ubuntu 24.04+ / Debian 13+ / Fedora 40+ 可用，Ubuntu 22.04 / Debian 12 只有 4.0。
- **窗口尺寸**：与非 macOS 桌面共用 `apply_window_layout`，`LOGIN_H = 780`（客户区，与登录卡片 `height:780px` 一致）。
- **OAuth 子窗口**：`wry` webkitgtk 后端以 `connect_create` 驱动 `on_new_window`，新窗口同属默认 `WebContext` ⇒ Cookie 共享。
- **关窗行为**（v6.16）：与 Windows 一致，登录后关窗隐藏到系统托盘（应用驻留），未登录关窗直接退出；托盘图标经 appindicator 后端显示。

## 参考项目

鸿蒙开发参考（早期 Tauri 路线，现已切换为原生壳，仅作历史参考）：
- 文章：https://blog.csdn.net/qq8864/article/details/163865027
- 源码：https://atomgit.com/qq8864/cc-switch-harmonyos
- 关键文件：`src-tauri/.cargo/config.toml`、`src-tauri/capabilities/ohos.json`、`src-tauri/gen/ohos/`
- DevEco Code（鸿蒙 AI Agent）：https://gitcode.com/openharmony-sig/deveco-code

## 待补目录/文件（随 Stage 0 推进）

- `app/src/api/`：签到请求的实际实现（fetch 或 IPC 封装）。
- `scripts/`：图标生成、OHOS 构建、签名辅助脚本（`build-harmony.sh`、`deveco.sh` 已建）。
- `.github/workflows/`：已有 `windows.yml`（NSIS）、`linux.yml`（deb + AppImage）；Android / 多架构矩阵待补。
- HarmonyOS 真机部署与交互验证（签到/编辑器/下载/返回键）。

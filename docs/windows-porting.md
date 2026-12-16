# Windows 版开发记录（WebView2 / Tauri 2）

> 状态：**代码与打包配置就绪，构建与交互待真机验证**。
> Windows 是 Tauri 2 原生支持的一等目标：WebView2（Chromium 系，Win11 内置、Win10 多数已装）
> 承载 `https://note.youdao.com/web/`，与 macOS 共用同一套 `src-tauri/` 工程与 `signin-panel.js` 注入脚本。

---

## 一、目标

把有道云笔记网页版封装为 Windows 原生窗口，复用 macOS 已验证的全部增强能力：

- 原生窗口 + 登录页卡片式布局
- 签到 + 空间状态（嵌入头像菜单）
- 推广入口 / 账号项精简
- Markdown 默认预览
- 第三方登录独立窗口（OAuth）
- 无闪烁（启动 / 菜单 / 登录页）

Windows 端不引入任何 Electron / Chromium 内嵌，体积保持在几 MB 量级。

## 二、为什么 Tauri 2 在 Windows 可行

| 项 | 结论 | 依据 |
|---|---|---|
| 渲染内核 | 系统 WebView2（Evergreen，Chromium） | [PLAN.md](../PLAN.md) 第三节、[embedded-chromium.md](embedded-chromium.md) |
| 内核可用性 | Win11 内置；Win10 多数已装 | Tauri 默认 Evergreen 模式，安装包可带 downloadBootstrapper 兜底 |
| 兼容风险 | 官方网页版本就支持 Chromium 系（Chrome/Edge），WebView2 与之一致 | [browser-requirements.md](browser-requirements.md) |
| 登录态持久化 | WebView2 用户数据目录持久化 Cookie，重启免登录 | Tauri 默认行为 |
| 注入脚本 | `initialization_script` 在 WebView2 同样生效（文档创建前注入） | Tauri 2 API |

结论：**Windows 不需要 Electron**。与 macOS 一样直接走 Tauri 2 原生壳，一套代码覆盖。

## 三、本机（macOS 开发机）做了什么

以下改动已在 macOS 上完成，`cargo check`（host，aarch64-apple-darwin）通过。

### 3.1 打包配置（`src-tauri/tauri.conf.json`）

在 `bundle` 下新增 `windows` 段：

```jsonc
"windows": {
  // WebView2 运行时安装策略：下载引导程序（silent）——
  // 目标机未装 WebView2 时自动下载，已装则跳过；安装包体积最小。
  "webviewInstallMode": { "type": "downloadBootstrapper" },
  "nsis": {
    "installMode": "currentUser",   // 当前用户安装，无需管理员权限
    "languages": ["SimpChinese", "English"],
    "displayLanguageSelector": true // 安装器语言选择（默认按系统语言）
  }
}
```

> 注意：`webviewInstallMode` 在 Tauri 2 配置里是**内部标记枚举**，必须写
> `{ "type": "downloadBootstrapper" }`，不能写裸字符串 `"downloadBootstrapper"`（会报
> `invalid type: string "downloadBootstrapper", expected internally tagged enum`）。

### 3.2 注入脚本平台感知（`src-tauri/inject/signin-panel.js`）

签到请求原本硬编码 macOS 参数（`device_type=Mac`、`_platform=mac`、`os=Darwin`）。
桌面三端（macOS/Windows/Linux）共用同一份注入脚本，故改为按运行环境探测：

```js
var YNOTE_PLATFORM = (function () {
  var ua = navigator.userAgent || '';
  var plat = navigator.platform || '';
  var isWin = /Windows/i.test(ua) || /^Win/i.test(plat);
  var isLinux = /Linux/i.test(ua) || /Linux/i.test(plat);
  if (isWin) { ... return { dt: 'Windows', _platform: 'pc', _system: 'Windows', os: 'Windows_NT', os_ver: ... }; }
  if (isLinux) { ... return { dt: 'Linux', _platform: 'linux', _system: 'Linux', os: 'Linux', os_ver: '' }; }
  return { dt: 'Mac', _platform: 'mac', _system: 'macOS', os: 'Darwin', os_ver: '23.0' }; // 已验证默认
})();
```

`getSignStatus` / `doCheckin` 现在按 `YNOTE_PLATFORM` 拼参数；macOS 行为不变（仍发已验证参数）。
Windows/Linux 参数按官方客户端约定推导（`_platform=pc/linux`），**真机待验证**；服务端若忽略差异，
沿用 Mac 参数也能签到（实测 Mac 参数在网页登录态下可用）。
> 探测只对 Windows / Linux **桌面**做差异化；macOS、Android、HarmonyOS 与未知平台一律回退到
> Mac 参数——避免 Android / 鸿蒙（UA 含 `Linux` 字样）被误判成 Linux 桌面而改变签到行为。

> 该文件已同步到鸿蒙副本 `apps/harmony/entry/src/main/resources/rawfile/inject/signin-panel.js`。

### 3.3 Windows 打包脚本（`scripts/build-windows.ps1`）

在 Windows 10/11 上执行；每个安装包绑定单一架构，覆盖多架构需分别运行（或用 CI 矩阵一次出全）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1                  # 默认 x64 + NSIS
powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Arch x86
powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Arch arm64
powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Bundles msi     # 改用 MSI
```

脚本会 `pnpm install` → `tauri build --bundles nsis --target <triple>`（自动跑渲染层 `beforeBuildCommand`），
产物在 `src-tauri\target\<triple>\release\bundle\nsis\YDNote-for-Web_1.0.0_<arch>-setup.exe`。
非本机架构需对应 MSVC 工具（`cl.exe`/`link.exe`），建议从对应架构的开发者命令提示符运行。

### 3.4 Windows CI 构建（`.github/workflows/windows.yml`）

GitHub Actions `windows-latest` 上以**矩阵**编译三个架构，各产出一个 NSIS EXE：

| 架构 | Rust target | 产物 |
|---|---|---|
| x86 | `i686-pc-windows-msvc` | `YDNote-for-Web_1.0.0_x86-setup.exe` |
| x64 | `x86_64-pc-windows-msvc` | `YDNote-for-Web_1.0.0_x64-setup.exe` |
| arm64 | `aarch64-pc-windows-msvc` | `YDNote-for-Web_1.0.0_arm64-setup.exe` |

每个 job：Node 22 + pnpm 10.12.3 + Rust stable（对应 target）+ `ilammy/msvc-dev-cmd`
（把对应架构 `cl.exe`/`link.exe` 注入 PATH）→ `pnpm install` → `pnpm exec tauri build --bundles nsis --target <triple>`
→ `actions/upload-artifact` 上传 `bundle/nsis/*-setup.exe`。

触发：main push / PR / 手动 dispatch / `v*` tag。

> 本仓库 `Cargo.toml` 经 `[patch.crates-io]` 引用 tauri / tao / wry / openharmony-ability 的
> GitHub fork，CI 需联网拉取（网络可用）。

## 四、Windows 特定考量

### 4.1 窗口尺寸

- 桌面端共用 `apply_window_layout`：登录页切 `451×780`（`LOGIN_H` 非 macOS = 780，卡片高 780），
  主界面切 `1280×800`。
- macOS 因 Visible 标题栏把 `LOGIN_H` 加到 808（卡片 780 + 标题栏约 28）；Windows 用标准标题栏，
  内容区高度即为 780，无需再加标题栏——`set_size` 在 tao/Windows 上设的是**客户区**尺寸。
- Windows 高 DPI（125% / 150%）由 Tauri `LogicalSize` 自动换算，不需额外处理。

### 4.2 WebView2

- 运行时：Evergreen（系统共享），NSIS 用 `downloadBootstrapper` 兜底，未装则安装时下载。
- 用户数据：Tauri 默认按应用标识持久化到 `%LOCALAPPDATA%`，Cookie 跨重启保留（免登录）。
- 透明背景：Windows 登录页 `html,body{background:transparent}` 在 WebView2 下不保证透明，
  但登录卡片恰好铺满 `451×780` 客户区，无外围露出，不影响观感。

### 4.3 第三方登录（OAuth 子窗口）

网页 `window.open` 的 OAuth 页由 `on_new_window` 弹成独立 Tauri 窗口，复用父窗口 WebView2 配置
（Cookie 共享），授权完成父页面收到 `YNOTE_LOGIN`。与 macOS 同路径，需真机验证 Cookie 是否
确实共享（WebView2 默认按 user data folder 共享会话 Cookie）。

### 4.4 关窗行为 / 托盘

v6.16 起 Windows 也支持任务栏通知区托盘图标（与 macOS 菜单栏图标行为对齐）：
- 登录后（稳定停在 `/web/`）挂载彩色 32×32 品牌图标；未登录不挂载。
- 左键点击图标 / 右键菜单「显示主窗口」唤回并聚焦窗口；「退出」真正退出。
- 登录后关窗 → 拦截关闭、隐藏窗口到托盘（应用继续运行）；未登录关窗 → 直接退出。

实现统一在 `src-tauri/src/tray.rs`（`#[cfg(desktop)]`），macOS 维持模板图 + Dock 隐藏逻辑不变。

## 五、构建产物

| 命令 | 产物 | 说明 |
|---|---|---|
| `scripts\build-windows.ps1`（Windows 本机，按 `-Arch`） | `bundle\nsis\*-<arch>-setup.exe` | NSIS 安装包（当前用户安装，每架构一个） |
| `.github/workflows/windows.yml`（CI 矩阵） | 三个 `*-setup.exe`（x86 / x64 / arm64） | 无需 Windows 机器，推送即构建全架构 |

**关于"一个安装包覆盖多架构"**：MSI 与 NSIS 都是**单平台**的，一个文件不能内置 x86 + x64 + arm64
多套原生二进制并自动选择（MSI 打包时写死平台标识；NSIS 同理）。要覆盖多架构：

- **按架构分发**（本方案）：x86 / x64 / arm64 各一个原生安装包，各装各的，性能最佳。
- **单个 x86(32 位) 安装包**：能在 x86 / x64（WOW64）/ ARM64（Win11 x86 模拟）都安装运行，
  恒以 32 位运行——对 WebView2 薄壳性能差异可忽略，是"一个文件全覆盖"的最简路径。
- **Bootstrapper EXE**（WiX Burn）：检测架构后串联对应 MSI，产物是 EXE；Tauri 不默认产出，需自定义。

## 六、真机验证清单（Windows 10/11 x64）

- [ ] 首次启动进入登录页（卡片式、居中、可拖动标准标题栏）
- [ ] 手机号 / 邮箱 / 扫码 / 第三方登录，登录后免重启
- [ ] 笔记列表 / 编辑器打开与编辑
- [ ] 右上角头像菜单：签到 + 空间状态（`getSignStatus`/`checkin` 返回正常）
- [ ] 推广入口（开通会员/官网/客户端下载/云协作）与 VIP 图标隐藏（展开型 + 紧凑型）
- [ ] Markdown 默认进入预览模式
- [ ] 第三方登录弹独立窗口，授权后回填登录态
- [ ] 左下角「后退 / 刷新」按钮
- [ ] 深浅色主题下菜单 / 签到块配色
- [ ] 高 DPI（125% / 150%）窗口布局
- [ ] WebView2 未安装环境：NSIS 安装包自动引导下载运行时
- [ ] x86 / arm64 安装包在对应系统上安装运行（如覆盖 x86 旧机、ARM64 设备）

## 七、已知风险

| 风险 | 应对 |
|---|---|
| 签到 `device_type=Windows` 参数未经真机验证，服务端可能拒绝 | 回落：把 `YNOTE_PLATFORM` 固定为 Mac 参数（已验证可用）；真机验证后再定 |
| WebView2 与 Chrome 存在细微差异 | 官方支持 Chromium 系，风险低；PoC 验证编辑器/上传下载核心路径 |
| 未签名 exe 触发 SmartScreen 警告 | 需要用户「仍要运行」；正式发布时用代码签名证书（`bundle.windows` 配 certificateThumbprint/timestampUrl） |
| Windows 7 不支持（Tauri 2 最低 Win10） | 本项目仅面向 Win10/11，不做 Win7 |

---

## 八、变更记录

- **v6.7**（2026-12-08）：Windows 版开发——① `tauri.conf.json` 新增 `bundle.windows`（WebView2
  downloadBootstrapper + NSIS 当前用户安装、中英语言）；② `signin-panel.js` 签到参数改为平台感知
  （Windows/Linux/macOS，Android/鸿蒙回退 Mac），同步鸿蒙副本；③ 新增 `scripts/build-windows.ps1`
  （`-Arch` 预设 x86/x64/arm64）与 `.github/workflows/windows.yml`（矩阵出三架构 NSIS EXE，
  `ilammy/msvc-dev-cmd` 提供对应 MSVC 链接器）；④ `cargo check`（host macOS）通过；⑤ 本记录。
  状态：**代码/配置就绪，真机构建与交互待验证**。
  架构决策：MSI 与 NSIS 均为单平台，一个安装包不能内置多套原生二进制；采用**每架构一个 NSIS EXE**
  （x86 / x64 / arm64）。若接受恒以 32 位运行，可改单个 x86 安装包覆盖 x86 / x64 / ARM64。

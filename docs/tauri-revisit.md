# Tauri 2 重新评估（签到验证通过后）

日期：2026-12-03
背景：签到 API 已验证可在纯网页登录态下调用（见 [checkin-reverse-engineering.md](checkin-reverse-engineering.md)），Electron 的"桥接签到"刚需消失。用户提问：改用 Tauri 是否打包更简单？

## 一、核心结论

签到问题解决后，**Tauri 2 从"备选"升为"强候选"**。理由：
- 签到不再依赖 Electron 的 `window.ynote` 桥，任意 WebView 内核都能实现。
- Tauri 2 一套代码覆盖 **桌面三端 + Android + iOS 共 5 端**，体积远小于 Electron。

但"打包简单"是相对的，且有边界（见第三节）。

## 二、Tauri 2 的事实（官方文档核实 2026-11~12）

来源：
- https://tauri.app/ （Cross Platform: Linux, macOS, Windows, Android and iOS — single codebase）
- https://v2.tauri.app/start/prerequisites/ （Linux 依赖 `libwebkit2gtk-4.1-dev`）
- https://v2.tauri.app/distribute/ （`tauri build` / `android build` / `ios build`，需各平台签名）

### 各端 WebView 内核

| 平台 | Tauri 2 内核 | 是否 Chromium | 备注 |
|---|---|---|---|
| Windows | WebView2 | ✅ 是 | 系统自带（Win10/11） |
| macOS | WKWebView | ❌ 否（WebKit） | 与 Safari 同源 |
| Linux | **WebKitGTK** | ❌ 否（WebKit） | 依赖 `libwebkit2gtk-4.1-dev` |
| Android | 系统 WebView | ✅ 是 | — |
| iOS | WKWebView | ❌ 否（WebKit） | — |

**重要纠正**：之前"Linux 必须 Electron（因为只有 Chromium）"的前提不成立——Tauri 在 Linux 用 WebKitGTK。用户已实测 **Safari（WebKit）可登录有道云笔记**（见 [browser-requirements.md §4.5](browser-requirements.md)），且有道官方明确支持 Safari，所以 **WebKit 内核登录有道是已验证事实，不是假设**。Linux WebKitGTK 与 Safari 同为 WebKit，登录应无问题；PoC 真正要验证的是 **登录之外的差异项**（编辑器/上传下载/剪贴板等），而非"能不能登录"。

### 体积/内存

- 官方：最小 Tauri app 可 < 600KB（不打包浏览器引擎，用系统 WebView）。
- Electron：每个平台包都带完整 Chromium，通常 100MB+，内存占用也更高。

## 三、"打包简单"的准确边界

### Tauri 确实更简单的部分
- ✅ 一套前端代码 + Rust 后端，覆盖 5 端（桌面 + Android + iOS）。
- ✅ 无需打包/维护 Chromium 引擎，产物体积小、下载快。
- ✅ 移动端由 Tauri 官方支持（`android build` / `ios build`），不像 Electron 需要另写 Kotlin 壳。

### Tauri 并不更简单的部分
- ⚠️ **鸿蒙 HarmonyOS**：**此前判断"Tauri 官方不支持"已被推翻**。核实发现 tauri-apps 官方账号下存在 `feat/open-harmony` 分支（tauri / wry / tao，2026-12 实测均有真实 commit），并有成功移植案例（cc-switch → HAP，真机 MateBook Pro 验证）。但这是**官方维护中的特性分支，尚未进入 stable release**，使用时需 `[patch.crates-io]` 锁定多个 fork 分支，属于"前沿但可用"，有版本债风险。详见 §六。
- ❌ **签名/证书**：各平台代码签名该有还是有（macOS notarization、Windows 签名、Android 签名）。
- ❌ **构建环境**：桌面端交叉编译仍需各平台构建机或 CI；Linux 需装 `libwebkit2gtk` 等系统依赖。
- ❌ **开发语言**：后端用 Rust（Electron 用 Node.js），有学习/维护成本。

## 四、对有道套壳的适配评估

- UA 门槛：只需含 `applewebkit`，各端 WebView 默认满足（见 [browser-requirements.md](browser-requirements.md)）。
- **登录能力（已验证）**：用户实测 Safari（WebKit）可登录；有道官方支持 Chrome(Chromium) 与 Safari(WebKit)。因此 Tauri 各端内核（WKWebView/WebView2/WebView/WebKitGTK）的 **登录都不是问题**。
- 签到：已验证纯网页登录态 + 客户端参数 POST 即可（任意内核通用）。

**待 PoC 验证项（若选 Tauri）——聚焦"登录之外的差异"，不再验证登录本身**：
1. **macOS WKWebView vs Safari 浏览器**：Safari 能登录 ≠ WKWebView 全部功能一致（下载、文件选择、存储隔离）。
2. Linux WebKitGTK：编辑器/上传下载/剪贴板（**登录已被 WebKit 事实覆盖**）。
3. Windows WebView2：编辑器/上传下载。
4. Android 系统 WebView：编辑器/上传下载/返回键。
5. 签到 API 在各内核下 fetch 是否受 CORS/Cookie 策略影响（当前验证是 curl，需注意 WebView 同源策略）。

## 五、路线收敛（用户已确认：不做 iOS、不上架）

用户决策：
- ❌ **不做 iOS**，因此上架/签名问题从 iOS 侧完全消失。
- ❌ **不上任何应用商店** → 无需商店审核、无需商店签名。

### "不上架"带来的实际简化

| 平台 | 上架才需要的 | 不上架后 |
|---|---|---|
| Android | Google Play 签名、审核 | 用自己的 keystore 签名，直接分发 APK ✅ |
| macOS | App Store 审核 | 无需审核（但 Gatekeeper 仍在，见下） |
| Windows | Microsoft Store 签名/审核 | 无需审核（SmartScreen 仍在，见下） |

注意：**不上架 ≠ 完全没有签名问题**。桌面 OS 的安全机制仍在：
- macOS：未公证应用会被 Gatekeeper 拦截，需 ad-hoc 签名 + 用户右键打开，或买 Developer ID 做公证。
- Windows：无 EV 证书签名会触发 SmartScreen 警告，需用户"仍要运行"。
- 但这些都比商店审核轻得多，且是一次性配置。

### 最终路线（v4.3，用户已拍板）

| 平台 | 方案 | 内核 |
|---|---|---|
| Windows | **Tauri 2** | WebView2 (Chromium) |
| macOS | **Tauri 2** | WKWebView (WebKit) |
| Linux | **Tauri 2** | WebKitGTK (WebKit) |
| Android | **Tauri 2** | 系统 WebView (Chromium) |
| HarmonyOS（手机/折叠/平板/2in1） | **Tauri 2 `feat/open-harmony` 分支（路线 A，已选）** | ArkWeb (Chromium+CEF) |

- **用户决策：鸿蒙选路线 A（Tauri OHOS 分支）** —— Tauri 2 一套代码覆盖 **5 端**。
- 鸿蒙底层渲染仍是 ArkWeb（与原生方案同内核），窗口/生命周期/IPC 走 Tauri 抽象。
- 风险已知：`feat/open-harmony` 非 stable、需 `[patch.crates-io]` 锁 fork 依赖（版本债）。**回退预案**：若 PoC 不可行再临时切回原生 ArkWeb（不写入主路线，仅作应急）。
- Electron 完全退出主方案。

### 跨架构覆盖（用户要求 Arm / Arm64 / x86 / x64）

| 平台 | x64 | Arm64 | x86(32) | Arm(32) |
|---|---|---|---|---|
| Windows | ✅ | ✅ | ✅（可选） | — |
| macOS | ✅ Intel | ✅ Apple Silicon | — | — |
| Linux | ✅ | ✅ | — | — |
| Android | ✅ | ✅ | ✅ | ✅ |
| HarmonyOS | ✅ | ✅ | — | — |

**待确认**：Windows 32 位（x86）和 Android 32 位（Arm/x86）是否真要覆盖？现在设备基本都是 64 位，建议默认只做 64 位，32 位作为可选项。

## 六、Tauri 官方鸿蒙支持（重要发现，2026-12）

来源：用户提供的 CSDN 文章 https://blog.csdn.net/qq8864/article/details/163865027 （特立独行的猫a，2026-08-23）

### 核实结果（GitHub API 实测）

| 仓库 | 分支 | 状态 |
|---|---|---|
| tauri-apps/tauri | `feat/open-harmony` | ✅ 存在，commit `e3bf6eb1` |
| tauri-apps/wry | `feat/open-harmony` | ✅ 存在，commit `6aaf4b84` |
| tauri-apps/tao | `feat/open-harmony` | ✅ 存在，commit `813572fb` |
| tauri-apps/cargo-mobile2 | `feat/ohos` | 文章称存在（API 限流未核实） |

**结论**：wry/tao/cargo-mobile2 的鸿蒙支持分支都在 **tauri-apps 官方账号**下——是官方生态的一部分，非民间 hack。

### 案例实证（cc-switch 移植）

- 基于 `feat/open-harmony` 分支的 tauri 2.11.5 + wry 0.56.0 + tao 0.36.0。
- 真机：HUAWEI MateBook Pro HAD-W32，API 24，aarch64，`hdc install` + `aa start` 成功。
- 产物：`libcc_switch_lib.so`（23.7MB）+ HAP（34.8MB，签名版）。
- 前端零改动：`tauri://localhost/assets/...` 加载，React 正常挂载，`window.__TAURI__` IPC 正常。
- 插件全部用 crates.io 最新版（log/store/dialog/fs/opener/updater/deep-link 等）。
- 源码：https://atomgit.com/qq8864/cc-switch-harmonyos

### 技术原理

```
Tauri app (Rust + 前端)
  → 交叉编译 libxxx.so（napi-ohos 桥接，mobile_entry_point 宏）
  → OHOS ArkWeb WebView（渲染前端，withGlobalTauri 全局桥）
  → HAP（hvigor 打包，签名后 hdc 部署）
```

关键点：**Tauri 在鸿蒙上底层渲染仍用 ArkWeb**——这跟原生 ArkTS + ArkWeb 方案的渲染内核相同，只是窗口/生命周期/IPC 走 Tauri 抽象。

### 对本项目的影响

- ✅ 好消息：Tauri 可能一套代码覆盖 **5 端**（桌面三端 + Android + 鸿蒙），比之前"鸿蒙必须另写"的结论更优。
- ⚠️ 风险：`feat/open-harmony` 是**特性分支，非 stable**；需要 `[patch.crates-io]` 锁定多个 fork 依赖（版本债）；华为账号/签名/DevEco 环境仍需配置。
- **用户已决策（v4.3）：选路线 A（Tauri OHOS 分支）**，不双轨验证。Stage 0 直接做 Tauri-OHOS 最小 HAP PoC；原生 ArkWeb 仅作应急回退预案。

> 本文件为方案收敛与评估，实施仍需用户明确确认。

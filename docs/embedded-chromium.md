# Tauri 能否嵌入 Chromium / 小型浏览器内核

> 调查时间：2026-11-30
> 来源：[Tauri 官网](https://v2.tauri.app/start/)、[wry README](https://github.com/tauri-apps/wry/blob/dev/README.md)、[Microsoft WebView2 分发文档](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)

## 一、直接回答

**不能。** Tauri 2 不能像 Electron 那样在包里嵌入一个 Chromium 内核。

Tauri 的渲染层是 **WRY**，它只支持一种默认后端：`os-webview`（系统 WebView）。wry README 中明确写道：

> `os-webview` (default): Enables the default WebView framework on the platform.
> This feature was added in preparation of other ports like **cef and servo**.

即 CEF（Chromium Embedded Framework）、Servo 等其他后端只是"未来准备"，**尚未实现**。Tauri 没有提供切换 WebView 引擎的配置项。

## 二、各平台实际使用的引擎（wry/README 确认）

| 平台 | 引擎 | 是否可换成 Chromium |
|---|---|---|
| Windows | WebView2（Edge Chromium） | 本身就是 Chromium；可选 Fixed Version 随包分发（>250 MB） |
| macOS | WKWebView（系统 WebKit） | ❌ Tauri 层面不可换 |
| Linux | WebKitGTK | ❌ Tauri 层面不可换 |
| Android | 系统 WebView（Chromium 系） | ❌ Tauri 层面不可换 |
| iOS | WKWebView | ❌ Tauri 层面不可换 |

## 三、唯一例外：Windows 的 WebView2 Fixed Version

微软允许把 WebView2 Runtime 的 "Fixed Version" 随应用打包分发：

- Fixed Version 二进制 **超过 250 MB**（微软官方文档原话：*The Fixed Version binaries are over 250 MB and will make your app package larger by that amount*）。
- 这基本等于 Electron 的体积，且 Tauri 默认不采用此模式；Tauri 使用 Evergreen 模式（共享系统安装的 WebView2 Runtime，Windows 11 内置，Win10 大多数已装）。
- 对本项目意义不大：Windows 上 Evergreen WebView2 已经是 Chromium，本来就没有兼容问题。

## 四、如果一定要"自带 Chromium"，可选方案

| 方案 | 做法 | 代价 |
|---|---|---|
| **Electron** | 每个 App 自带完整 Chromium | 包体积 100~150 MB+，但跨端渲染最一致 |
| **CEF（Chromium Embedded Framework）** | Rust/C++ 直接集成 CEF，自己写壳 | 集成复杂、包体积大、无 Tauri 插件生态、移动端支持差 |
| **自研 WRY 后端** | 给 wry 写一个非 `os-webview` 的 Chromium 后端 | 工作量巨大，等于重写 Tauri 渲染层，不现实 |
| **Tauri + sidecar 外部浏览器** | 启动独立的 Chrome/Chromium 进程，用 CDP 控制 | 不是嵌入，依赖用户安装，交互割裂 |

## 五、对本项目的建议

1. **接受系统 WebView**：硬性门槛（UA 含 applewebkit）已确认全平台满足，兼容风险主要落在 Linux WebKitGTK 的软性功能差异，先通过 PoC 验证。
2. **PoC 优先级**：Linux WebKitGTK 是风险最高项，应第一个验证。若编辑器/上传/下载在 WebKitGTK 下不可用，再考虑：
   - 该平台降级为 Electron 构建（Tauri/Electron 混用）；
   - 或 Linux 仅提供 WebView2 等效方案不可行时，明确不支持 Linux。
3. **不要试图让 Tauri 嵌入 Chromium**：技术上不可行，且会失去 Tauri "小体积" 的核心优势。
4. 若最终结论是"必须全平台 Chromium 一致性"，则应**整体退回 Electron 方案**，但那样就没有 Tauri 的体积优势和 Android/HarmonyOS 独立壳的必要性需要重新评估。

## 六、结论一句话

Tauri 2 不能嵌入小型 Chrome 内核；Windows WebView2、Android System WebView、鸿蒙 ArkWeb 都是系统提供的 Chromium 系。用户实测 **Safari（WebKit）可登录有道网页版**，官方本就支持 Safari，因此 macOS WKWebView 也是高概率可行的候选——**Electron 自带 Chromium 目前仅 Linux（WebKitGTK）确定必选，macOS/Windows 为备选**。Tauri 在本项目已弃用（见 PLAN.md v3.7）。

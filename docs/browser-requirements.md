# note.youdao.com 浏览器要求调查

> 调查时间：2026-11-30
> 方法：直接抓取 `https://note.youdao.com/`、`https://note.youdao.com/web/` 的 HTML 源码与 JS 主包（`main.60e5601dd4fd7691.js`，约 4.1 MB），分析其中的浏览器检测逻辑。

## 一、硬性要求（会导致跳转拒绝页）

### 1. UA 必须包含 `AppleWebKit`
页面 HTML 内联脚本：

```js
var ua = navigator.userAgent;
if (ua.toLowerCase().indexOf('applewebkit') < 0) {
    location.href = '/web/unsupport.html';
}
```

**含义**：
- UA 中不含 `applewebkit` 的浏览器直接被拒绝。
- 这一条其实非常宽松：**Chromium、WebKit、WebKitGTK、Android WebView、ArkWeb（HarmonyOS）、WKWebView 的 UA 都包含 AppleWebKit**，因此主流 WebView 都能通过。
- 被拒绝的是：纯 Gecko（Firefox，UA 无 AppleWebKit）和老 IE/Trident。

### 2. `unsupport.html` 给出的官方建议
页面文案：
- 「很抱歉，您的浏览器无法使用有道云笔记新功能」
- 「下载最新版 Chrome 浏览器使用」
- 「您也可以使用最新版 360 浏览器、搜狗浏览器、猎豹浏览器的极（高）速模式」
- 「您可以使用 Chrome 浏览器或者 Safari 浏览器使用此功能」

说明官方**推荐/测试**的是 Chrome 与 Safari，以及国内 Chromium 内核浏览器的极速模式；没有列出 Firefox。

## 二、软性适配（不拒绝，但功能分支不同）

JS 主包中检测到以下浏览器/平台判断，用于功能降级或切换实现：

| 检测项 | 判断逻辑 | 影响 |
|---|---|---|
| Safari | `/version/[\d]+.*safari/i` | 下载走 iframe/a 标签、文件夹上传禁用、微博分享改变行为 |
| Edge | `/Edg/i` | 文件夹上传禁用 |
| Windows | `/Windows/i` | 平台标识 |
| Electron | `window.ynote` 是否存在（注入桥） | 走桌面客户端原生能力代理 |
| 平台枚举 | windows / macos / linux / android / ios / ipados / others | 统计与分支 |
| UAParser | 解析 browser/os/device 上报统计 | 仅埋点 |

**关键发现**：
- `isElectron()` 在当前 Web 版中固定返回 `false`（`function a(){return!1}`），即网页不再区分 Electron 客户端注入的 `window.ynote`（代码保留但已停用）。这对 Tauri 没有直接影响。
- 没有发现针对 Chromium 版本号的硬性最低版本门槛；未发现 `Chrome/xx` 的 `>=` 比较检测。
- 没有发现对 `window.chrome` 对象的强制要求（只在第三方库 UAParser/zone.js 内部用于 Blink 识别）。

## 三、对 Tauri / HarmonyOS 套壳的结论

| 平台 | WebView 内核 | UA 是否含 AppleWebKit | 硬性门槛结论 |
|---|---|---|---|
| Windows Tauri | WebView2 (Chromium) | ✅ | 通过 |
| macOS Tauri | WKWebView | ✅ | 通过 |
| Linux Tauri | WebKitGTK | ✅ | 通过 |
| Android Tauri | Android System WebView | ✅ | 通过 |
| HarmonyOS ArkWeb | ArkWeb (Chromium 系) | ✅（需 PoC 确认 UA） | 大概率通过 |

**硬性浏览器门槛对本项目全部平台都友好**。真正需要注意的不是“能不能打开”，而是：

1. **功能差异**：Safari/WebKit 分支（macOS WKWebView、Linux WebKitGTK）会禁用文件夹上传、改变下载方式。Tauri 桌面端若要完整功能，可能需要伪装 UA 或通过原生代码补上传/下载。
2. **WebKit vs Chromium 渲染兼容**：Linux WebKitGTK 与 macOS WKWebView 同属 WebKit 系，二者更接近 Safari；Chrome 上正常的编辑器/AI 功能需要实测。
3. **官方推荐 Chrome/Safari**：WebKit（Safari）在官方支持列表里，因此 macOS/Linux 的 WebKit 内核反而比 Firefox 系更“名正言顺”。

## 四、建议的 PoC 验证清单追加项

- [ ] 用各平台默认 UA 加载 `/web/`，确认不跳 `unsupport.html`。
- [ ] 验证 macOS WKWebView / Linux WebKitGTK 下：登录、编辑器、上传附件、下载附件、AI 助手是否正常。
- [ ] 验证 Android WebView / HarmonyOS ArkWeb 下同样流程。
- [ ] 如有功能缺失，尝试在请求头/UA 中追加 `Chrome/xxx` 标识观察是否改善（注意：不要伪造到触发风控）。
- [ ] 抓取 `unsupport.html` 的完整文案确认是否还有隐藏条件。

## 四点五、用户实测：Safari 可登录（2026-11-30）

用户在 macOS Safari 上实测：**可以正常登录有道云笔记网页版**。

这条实测印证了本文 §一 的源码发现——`unsupport.html` 官方文案明确写「您可以使用 Chrome 浏览器或者 Safari 浏览器使用此功能」，Safari（WebKit 系）本来就在官方支持列表里。因此这条数据**不意外，但很关键**：它把"WebKit 系能否通过硬性门槛 + 完成登录"从推断变成了实测事实。

### 但需注意两个边界

1. **「能登录」≠「全部功能可用」**。本文 §二 记录 Safari 分支会禁用文件夹上传、改变下载方式。登录只是第一步，编辑器、附件上传/下载、AI 助手等核心路径仍需单独验证。不过——这些降级是**有道官方自己接受**的（既然官方支持 Safari），不是我们套壳特有的限制。

2. **Safari 浏览器 ≠ WKWebView**。二者同属 WebKit、核心 JS 引擎一致，但 WKWebView 是嵌入式组件，在下载（`WKDownloadDelegate`）、文件选择（`NSOpenPanel` 桥接）、独立数据存储等方面与完整 Safari 有差异。网页渲染逻辑一致，**原生能力桥接需 PoC 验证**。

### 对方案的影响

削弱了"macOS 必须用 Electron 自带 Chromium"的理由：既然 WebKit 系是官方支持环境，**macOS 用 WKWebView 原生壳是高概率可行的候选**，无需为它背 100MB+ 的 Electron 体积。已据此把 PLAN.md 中 macOS 的定位从"必须 Electron"软化为"WKWebView 优先验证，Electron 保留为备选"。Linux 因 WebKitGTK 无 Safari 背书、与 Safari 实现有差异，仍以 Electron 优先。

## 五、证据来源

- `https://note.youdao.com/` — 官网首页
- `https://note.youdao.com/web/` — 网页版入口（HTML 223 KB）
- `https://note.youdao.com/web/unsupport.html` — 不支持页
- `https://note.youdao.com/web/main.60e5601dd4fd7691.js` — 主 JS 包（4.14 MB）

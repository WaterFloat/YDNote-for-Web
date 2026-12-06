# HarmonyOS 上的第三方 Electron 方案调查

> 调查时间：2026-11-30
> 说明：此前方案称"Electron 不支持 HarmonyOS"，这只在**官方**范围内成立。社区存在可用的第三方 Electron-on-HarmonyOS 移植，且已有真实设备验证案例。本文档修正这一结论。

## 零、术语：什么是 JIT 权限

本文反复提到 "JIT 权限"（`ohos.permission.kernel.ALLOW_WRITABLE_CODE_MEMORY`），这里解释它到底是什么、为什么决定 Electron 能否在鸿蒙上运行。

### JIT 是什么
JIT = Just-In-Time，即时编译。JavaScript 这类脚本语言原本靠解释器逐句执行，速度慢。V8（Chrome / Node.js 的 JS 引擎）为了让 JS 跑得快，会在程序**运行时**把频繁执行的"热点代码"动态编译成 CPU 能直接执行的**本地机器码**，并缓存复用。这就是 JIT。Electron 的渲染器（Chromium/V8）和主进程（Node.js/V8）都强依赖 JIT。

### 为什么 JIT 需要"权限"
JIT 的实现机制是：在内存里写入 freshly 生成的机器码，然后把这块内存标记为"可执行"，再跳过去执行。这要求内存同时具备**可写（W）+ 可执行（X）**属性。

但"可写且可执行的内存"是恶意代码注入的经典温床（缓冲区溢出攻击就靠往可执行内存里写 shellcode）。因此以安全著称的移动/受限平台默认禁止普通 App 这样做：
- iOS：第三方 App 自带 JS 引擎基本不能 JIT（这也是 iOS 上没有 Electron 的根本原因）；系统 WKWebView 因有系统级 entitlement 例外，可以 JIT。
- 鸿蒙：默认禁止，`ALLOW_WRITABLE_CODE_MEMORY` 这个 ACL 受限权限字面意思就是"允许改动代码内存（使其可执行）"。

### 为什么它决定本项目的鸿蒙 Electron 方案
Electron-on-HarmonyOS 里的 V8 必须 JIT 才能正常渲染网页、跑 Node 代码。拿不到这个权限有两个后果：
1. 直接禁用 JIT → V8 退化为纯解释执行，性能断崖式下降（复杂网页编辑器几乎不可用）；
2. 或者引擎启动失败 → App 根本跑不起来。

而华为把这个 ACL 权限**只授予 2in1 / 平板**（需大陆开发者账号申请，约 3 个工作日审批），不给手机——这就是"Electron 只能跑鸿蒙平板/2in1，不能跑手机和折叠屏"的根本原因。

> 对照：Android 的 ART/V8 允许普通 App JIT，所以 Android WebView 不需要这个权限，渲染正常；鸿蒙的 ArkWeb 是系统组件，自带 JIT 能力（系统级），所以 ArkWeb 壳也不需要申请。
> 来源：Wikipedia "Just-in-time compilation"（JIT 运行时生成本地机器码并执行、需要平台允许运行时执行数据）；`dsh-desktop-hos` README（权限名、仅 2in1/平板、审批时长）。

## 零点五、ArkWeb 本质也是 Chromium（2026-11-30 补充）

用户提问："ArkWeb本质也是chromium吧？" —— **正确**，有 OpenHarmony 官方源码为证。

OpenHarmony 官方仓库 `web_webview` 的 README 原文：
> "nweb is the native engine of the OpenHarmony webview component and is built based on **Chromium and the Chromium Embedded Framework (CEF)**."

目录结构里还写明：`ohos_nweb/prebuilts/ArkWebCore.hap, built based on the third_party_chromium source code repository`。涉及的仓库包括 `third_party_chromium`、`third_party_cef`、`ace_ace_engine`、`web_webview`。

### 这意味着什么：全平台渲染内核统一

> v3.7 批注：下表是"内核血缘"的事实快照（各端底层内核是什么），**不代表最终采用的壳方案**。最新方案见 PLAN.md v3.7：macOS 已改 WKWebView 优先、鸿蒙全设备 ArkWeb、Windows WebView2 待定，Electron 仅 Linux 必选。

| 端 | 底层渲染内核 | 内核谁提供 |
|---|---|---|
| Windows | Chromium（WebView2 / Electron） | 系统内置 / Electron 随包 |
| macOS | WebKit（WKWebView）或 Chromium（Electron） | 系统 / Electron 随包 |
| Linux | WebKitGTK 或 Chromium（Electron） | 系统 / Electron 随包 |
| HarmonyOS 全设备 | Chromium（ArkWeb/nweb） | 系统提供 |
| Android | Chromium（System WebView） | 系统提供 |

**所有五个形态的渲染内核都是 Chromium。** 差别只在两点：
1. **谁提供内核**：Electron 端随包自带（所以体积大 100MB+）；ArkWeb/Android WebView 由系统提供（体积小）。
2. **谁持有 JIT 能力**：系统级 WebView（ArkWeb / Android WebView）以系统身份持有 JIT，普通 App 无需申请；Electron-on-HarmonyOS 是第三方进程，必须自己申请受限权限。

### 推论一：鸿蒙平板/2in1 是否也能用 ArkWeb？（2026-11-30 补充）

用户提问："那这样的话，鸿蒙平板/2in1，是不是也可以使用 ArkWeb/nweb 了？" —— **技术上可以，且对本项目的纯套壳场景，ArkWeb 反而更优。**

既然 ArkWeb 本身就是 Chromium + CEF、由系统提供、以系统身份持有 JIT（无需申请 ACL 权限），那么鸿蒙平板/2in1 用 ArkTS + ArkWeb 壳：
- ✅ 渲染内核同样是 Chromium，与桌面有道页面一致；
- ✅ **不需要申请 `ALLOW_WRITABLE_CODE_MEMORY` ACL 受限权限**——绕开了整个 Electron-on-HarmonyOS 最大的门槛（大陆账号、3 天审批、仅 2in1/平板）；
- ✅ 一套 ArkTS 壳代码可覆盖手机 + 折叠屏 + 平板 + 2in1 全部鸿蒙设备；
- ✅ 体积小（内核系统提供），上架路径常规。

**这动摇了此前"鸿蒙平板用 Electron-on-HarmonyOS"的推荐。** 重新评估两者：

| 维度 | Electron-on-HarmonyOS | ArkTS + ArkWeb（平板/2in1） |
|---|---|---|
| 渲染内核 | Chromium（自带） | Chromium（系统） |
| JIT 权限 | 需申请 ACL 受限权限 | 系统持有，无需申请 |
| 代码复用 | 与桌面 Electron 共用 | 与鸿蒙手机共用一套 |
| 设备覆盖 | 仅平板/2in1 | 手机/折叠屏/平板/2in1 全覆盖 |
| 体积 | 大（带 Chromium SO） | 小 |
| 维护风险 | 依赖社区移植 | 华为官方支持 |
| 适用场景 | 需要 Node.js/原生模块/复杂桌面应用 | **纯远程网页套壳（本项目）** |

**修正后的推荐**：本项目是纯远程网页套壳，不需要 Node 能力、不依赖原生模块——**鸿蒙全设备（含平板/2in1）统一用 ArkTS + ArkWeb 是更合理的选择**。Electron-on-HarmonyOS 的价值在于"把现成 Electron 应用零改动搬上鸿蒙"（如 dsh-desktop-hos），但我们本来就要为手机写 ArkWeb 壳，没有"复用桌面代码"的强需求。

> 保留 Electron-on-HarmonyOS 作为备选：仅当 PoC 发现 ArkWeb 在有道编辑器核心路径上有不可接受的定制差异、且 JIT 权限申请顺利时，才为平板/2in1 回退到 Electron 路线。

### 推论二：Windows 的本质也是 Chromium，唯一特殊的是 Linux/macOS？（2026-11-30 补充）

用户提问："你之前说 Windows 的本质也是 Chromium，那唯一特殊的就是 Linux/macOS？" —— **基本正确**，且有个重要更新。

微软官方文档（WebView2 Distribution）明确：
> "The Evergreen WebView2 Runtime **will be included as part of the Windows 11 operating system**. ... The vast majority of Windows 10 devices have the WebView2 Runtime installed already."

即 **Windows 系统自带 Chromium 内核**（WebView2 Runtime，Win11 内置、Win10 绝大多数已装、可 bootstrapper 补装）。所以：
- **Windows 不是"特殊情况"**——系统 WebView 就是 Chromium，用不用 Electron 在渲染一致性上没差别；Electron 对 Windows 的价值主要是 Node 能力/系统级 API，而非内核。
- **真正必须自带 Chromium 的只有 Linux（WebKitGTK）和 macOS（WKWebView）**——它们的系统 WebView 是 WebKit 系，与 Chromium 有软性功能差异（此前 browser-requirements 调查发现 Safari 分支会禁用文件夹上传、改变下载方式）。

**修正后的"内核供给"全景**：

| 端 | 系统 WebView 内核 | 是否 Chromium | 是否需 Electron 自带 |
|---|---|---|---|
| Windows | WebView2 Runtime | ✅ 是（系统自带） | ❌ 不需要 |
| macOS | WKWebView | ❌ WebKit | 待定（**v3.7：用户实测 Safari 可登录有道、官方支持 WebKit，改为优先用 WKWebView，Electron 降为备选**） |
| Linux | WebKitGTK | ❌ WebKit | ✅ 需要（无 Safari 背书，Electron 必选） |
| Android | System WebView | ✅ 是（系统自带） | ❌ 不需要 |
| 鸿蒙（全设备） | ArkWeb/nweb | ✅ 是（系统自带） | ❌ 不需要 |

**结论（v3.7 修正）**：Electron 在本项目的真正必要性，收缩到 **Linux 唯一确定必选**；macOS 因 Safari 实测可登录、官方支持 WebKit，已改为 WKWebView 优先验证（Electron 备选）。体积负担（100MB+）基本只落在 Linux 一个构建产物上。

> 来源：Microsoft Learn "Distribute your app and the WebView2 Runtime"（Win11 内置 Evergreen Runtime、Win10 大多数已装、bootstrapper 约 2MB 可补装）。

### 对有道云笔记套壳的意味

有道的 UA 硬门槛是 `applewebkit`，推荐 Chrome——Chromium 系全部满足。**五个端的渲染一致性其实是天然成立的**，这正是本项目选这套技术组合的最大底气。此前文档里"用 ArkWeb 是兼容妥协"的表述不准确——它不是妥协，是同一内核的不同交付方式。

> 唯一仍需实测的细微差异：ArkWeb / Android System WebView 的 Chromium **版本**与桌面 Electron 自带的版本可能不同，且华为/厂商可能有定制（如 ArkWeb 对某些 Web API 的实现差异）。PoC 阶段需在有道笔记登录 + 编辑器核心路径上做真机验证，但风险等级已从"内核不匹配"降为"同内核版本/定制差异"。

> 来源：https://github.com/openharmony/web_webview （README，官方源码仓库）

## 一、可用的第三方方案

### 1. harmonypc-electron（核心运行时）
- 仓库：`https://atomgit.com/jianguoxu/harmonypc-electron`
- 内容：**Electron 37 / Node 22.17.0** 的 HarmonyOS/OpenHarmony 移植运行时，包含 electron + web_engine 模块与底层 SO。
- 授权：MIT（见下游项目引用）

### 2. ohos_electron_hap（HAP 打包模板）
- 仓库：`https://github.com/ohosvscode/ohos_electron_hap`（56 stars）
- 作用：把现成 Electron 应用编译产物放到 `web_engine/src/main/resources/resfile/resources/app/`，用 DevEco Studio 构建成 HAP。
- 环境要求：DevEco Studio 4.0+、HarmonyOS SDK API 10+、Node.js 16+、HDC。
- 提供鸿蒙原生能力桥：`BrowserWindow` 的 `windowInfo.type`（mainWindow/subWindow/floatWindow）、`systemPreferences.requestSystemPermission()` 等。
- 调试：`win.webContents.openDevTools()` + `hdc fport tcp:9229` + `chrome://inspect`。

### 3. dsh-desktop-hos（真实落地案例，最有参考价值）
- 仓库：`https://github.com/fellow99/dsh-desktop-hos`（MIT）
- 实证：把 DeepSeek Harness 的 Web UI（未修改）通过 **Electron 37** 跑在 HarmonyOS 6.1.0.135（API 24）**2in1 / 平板**设备上，0.2.0 版本已在真机验证核心流程（会话持久化、全文搜索、窗口状态、插件市场等），0.2.2 已构建+签名。
- 架构：`EntryAbility (ArkTS) → Electron-on-HarmonyOS → 主进程（Node 22.17）内嵌 Host → 窗口同源加载 Web UI`。
- 证明了：**Electron 的 BrowserWindow + WebContents 在鸿蒙上可以正常加载并运行 Web 应用**。

## 二、关键限制（决定本项目能不能用）

| 限制 | 详情 | 对本项目的影响 |
|---|---|---|
| **JIT 权限** | 需要 ACL 受限权限 `ohos.permission.kernel.ALLOW_WRITABLE_CODE_MEMORY`（V8 JIT 必需），审核约 3 个工作日，仅**中国大陆开发者账号**可申请 | ⚠️ 决定性因素：该权限只给 **2in1 / 平板**，**手机不可用** |
| 设备形态 | Electron 方案仅覆盖 HarmonyOS **2in1 / 平板**；手机需走 ArkWeb 方案 | 若目标含手机，必须保留 ArkTS 壳 |
| 自带 ELF | 打包自带 Node/Python 等 ELF 需二进制证书（AGC `certType: 4`），华为不发给个人开发者 | 本项目是纯远程网页套壳，**不依赖自带 ELF**，影响小 |
| 原生模块 | C++ addon 需为鸿蒙重新编译；需适配 `process.platform === 'ohos'` | 套壳场景几乎不用原生模块，影响小 |
| 分发 | release 签名包只能通过 **AppGallery** 上架；debug 签名绑定设备/账号 | 需要华为开发者账号 + 应用市场上架 |
| 运行时来源 | 依赖社区维护的 `harmonypc-electron`，非华为官方，版本跟随性有不确定性 | 需评估长期维护风险 |

## 三、对本项目的重新评估

> 注意：本节是按"以 Electron 为前提"做的历史评估。2026-11-30 进一步确认 ArkWeb 同为 Chromium 且系统自带 JIT 后（§0.5），**当前推荐已改为全设备 ArkWeb**，本节结论仅作参考，最终以 §0.5 推论一与 §五为准。

### 场景 A：HarmonyOS 目标是 2in1 / 平板
**Electron-on-HarmonyOS 可用**，且带来与其他桌面端完全一致的 Chromium 渲染体验：
- 一套 Electron 代码可同时覆盖 Windows / Linux / macOS / HarmonyOS(2in1/平板)
- 有道网页官方推荐 Chrome，Chromium 内核在鸿蒙上同样适用
- 需要：申请 ACL JIT 权限、华为开发者账号、AppGallery 上架

### 场景 B：HarmonyOS 目标包含手机
**Electron 方案不可用**（JIT 权限不给手机）。需要双轨：
- HarmonyOS 平板/2in1：Electron-on-HarmonyOS
- HarmonyOS 手机：ArkTS + ArkWeb 原生壳

### 场景 C：不上架、只自分发
debug 签名绑定设备，无法大规模分发；release 必须走 AppGallery。因此**上架是必选项**。

## 四、与 ArkWeb 方案的对比

| 维度 | Electron-on-HarmonyOS | ArkTS + ArkWeb |
|---|---|---|
| 渲染内核 | Chromium（自带） | 系统 ArkWeb，同为 Chromium（nweb，基于 Chromium + CEF） |
| 设备覆盖 | 仅 2in1 / 平板（需 JIT 权限） | 手机 + 折叠屏 + 平板 + 2in1 全覆盖 |
| 代码复用 | 与桌面 Electron 共用一套 | 独立 ArkTS 工程 |
| 权限门槛 | 高（ACL 受限权限 + 大陆开发者账号） | 低（常规应用权限） |
| 上架 | 必须 AppGallery | 必须 AppGallery |
| 维护风险 | 依赖社区移植 | 华为官方支持 |
| 体积 | 大（带 Chromium SO） | 小（用系统 Web） |
| **本项目推荐度** | **备选**（仅 ArkWeb 出现不可接受的定制差异时） | **✅ 首选**（纯套壳、无需 Node、一套代码全覆盖） |

## 四点五、折叠屏手机的特殊情况（2026-11-30 补充）

用户提问："HarmonyOS 手机有折叠屏的"，这直接影响设备覆盖判断。

### 判断依据

Electron-on-HarmonyOS 的开关是 ACL 受限权限 `ohos.permission.kernel.ALLOW_WRITABLE_CODE_MEMORY`（V8 JIT 必需）。案例项目 `dsh-desktop-hos` 的 README **明确标注该权限"仅 2in1 / 平板"**，且兼容矩阵里验证设备只有 2in1。

关键在于 HarmonyOS 的设备形态（deviceType）模型：
- 折叠屏（Mate X 系列、Pocket 系列等）在系统层面归类为 **phone**，不是 tablet / 2in1。
- 展开后窗口变宽，应用可用断点（breakpoint）自适应布局，但**上报的 deviceType 仍是 phone**，不会因展开态变成 tablet。
- ACL 受限权限的授予依据是**设备形态能力**，不是窗口宽度。

### 结论

**折叠屏手机（含展开态）应视为手机，不能运行 Electron-on-HarmonyOS**，需走 ArkTS + ArkWeb 壳。

> 待验证：华为对该 ACL 权限的实际审批口径，是否对"阔折叠/三折叠展开态"有特殊放行。文档与已知案例均无直接说明，建议在阶段 0 向华为开发者支持确认，或在真机上实测。但按保守规划，**不应把折叠屏计入 Electron 覆盖范围**。

### 澄清：「PC 级应用」≠「Electron 运行时」（2026-11-30 补充）

用户提出反例："WPS PC 版等 PC 级 app 都能在折叠屏使用。" 这个质疑很准确，但需要区分两个被混在一起的概念：

| 概念 | 含义 | 与折叠屏的关系 |
|---|---|---|
| **PC 级应用 / PC 级体验** | 窗口化、多任务、键鼠支持、大屏自适应布局——是**交互形态/UX**层面的能力 | ✅ 折叠屏（展开态）完全支持，华为在推"PC 级原生应用"生态 |
| **Electron 运行时** | 一个**具体技术栈**：Chromium + Node.js + 桌面窗口系统，V8 依赖 JIT | ❌ 折叠屏拿不到 JIT 权限，跑不起来 |

**WPS 能在折叠屏提供 PC 级体验，恰恰不是因为它把 PC 版 Electron 搬了过去，而是金山为鸿蒙重写了原生版（ArkTS/ArkUI + 自有 C++ 排版引擎），走的是华为"原生 PC 级应用"通道。** 华为的"PC 级应用"战略本质是"原生应用适配大屏"，不是"允许在手机上跑 Electron"。

> 说明：对 WPS 鸿蒙版具体技术栈（纯 ArkTS 还是 ArkTS + C++ 引擎）此处为基于华为公开战略的推断，未逐字节验证；但"它是原生适配而非 Electron 移植"这一点，从 JIT 权限只给平板/2in1 的硬约束即可反推成立——否则它自己也拿不到 JIT 权限。

**这个反例反而支持本项目方案**：连 WPS 这种头部应用都要为鸿蒙重写原生版，我们一个远程网页套壳在鸿蒙手机上走 ArkTS + ArkWeb 原生壳，正是同一条路径。结论不变：折叠屏走 ArkWeb，且应顺势做展开/折叠的响应式布局适配。

### 待验证手段：deveco-MCP（2026-11-30 补充）

上述"折叠屏是否特殊放行 JIT 权限"是本文档唯一的关键未决项。可用 **deveco-MCP** 查华为官方 API 知识库来核实：

- 项目：`@rvaim/arkts_knowledge_search`（GitHub: rvaim/arkts-knowledge-search，MIT）
- 能力：工具 `arkts_knowledge_search(question)` 直连华为 `bigSearch` 在线服务，查询 ArkTS/ArkUI/HarmonyOS 的 API、权限、生命周期、构建错误等官方知识；需华为账号 OAuth 登录（仅中国站）。
- 用途：直接查询 `ohos.permission.kernel.ALLOW_WRITABLE_CODE_MEMORY` 的官方适用设备范围，有望把"待验证"变为确定结论。
- 现状：**当前 DSH 会话未接入该 MCP**（工具列表中无此工具）。需先配置 `npx -y @rvaim/arkts_knowledge_search` 为 MCP server 并登录，我才能调用。
- 另有 `deveco-mobile-mcp`（设备自动化：截图/元素树/安装/HDC）与 `open-deveco/deveco-toolbox`（编译构建），但二者不提供 API 知识查询，不适用于本次核实。

### 对方案的影响

| 设备 | deviceType | Electron-on-HarmonyOS（技术可行性） | **本项目最终方案** |
|---|---|---|---|
| 鸿蒙手机（直板） | phone | ❌ | ArkTS + ArkWeb |
| **鸿蒙折叠屏（折叠/展开）** | **phone** | **❌（保守判断）** | **ArkTS + ArkWeb** |
| 鸿蒙平板 | tablet | ✅（需 ACL JIT） | **ArkTS + ArkWeb**（Electron 为备选） |
| 鸿蒙 2in1 / 电脑 | 2in1 | ✅（需 ACL JIT） | **ArkTS + ArkWeb**（Electron 为备选） |

> 说明：此表保留"Electron 技术可行性"作为事实记录；"最终方案"列已按 §0.5 推论一更新为全设备 ArkWeb——平板/2in1 虽技术上可跑 Electron，但本项目纯套壳场景下 ArkWeb 更优（无需 JIT 权限、一套代码、体积小）。

注意：ArkWeb 壳天然支持响应式布局，折叠屏展开态正好受益——这点反而是 ArkWeb 方案的优势，可顺带做展开/折叠的布局适配。

## 五、结论与建议

> 本节已按 2026-11-30 的进一步调查（§0.5 推论一：ArkWeb 同为 Chromium、系统自带 JIT）更新。此前"平板用 Electron、手机用 ArkWeb"的分层推荐**已被取代**。

1. **Electron 可以通过社区移植覆盖 HarmonyOS（2in1/平板）**——技术事实成立，不是"完全不行"。但它不是本项目的首选。
2. **最终推荐：鸿蒙全设备（手机/折叠屏/平板/2in1）统一用 ArkTS + ArkWeb 一套壳。** 理由：ArkWeb 本身就是 Chromium（nweb）、系统提供、自带 JIT，纯网页套壳场景无需 Node 能力，一套代码覆盖全部设备，且绕开 ACL 受限权限、社区依赖和体积负担。详见 §0.5 推论一。
3. **Electron-on-HarmonyOS 降为备选**：仅当 PoC 发现 ArkWeb 在有道编辑器核心路径上有不可接受的定制差异、且 JIT 权限申请顺利时，才为平板/2in1 回退该路线。
4. **阶段 0 PoC 主路线是 ArkWeb**（一个工程覆盖全部鸿蒙设备），重点验证 Cookie/下载/深链/编辑器核心路径；JIT 权限与 Electron HAP 验证仅在触发备选条件时才启动。

## 六、证据来源
- https://github.com/ohosvscode/ohos_electron_hap （HAP 模板 README）
- https://github.com/fellow99/dsh-desktop-hos （真实案例 README，含限制清单与实测数据）
- https://atomgit.com/jianguoxu/harmonypc-electron （Electron 37 鸿蒙运行时）

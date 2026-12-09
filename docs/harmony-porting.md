# HarmonyOS 原生壳开发记录（ArkTS + ArkWeb）

> 日期：2026-12-07
> 状态：**已构建出签名 HAP，并已在 HarmonyOS 平板真机部署验证**（ArkWeb 成功加载有道网页）。
> 关联：PLAN.md v6.6、[docs/project-structure.md](project-structure.md)

## 一、路线决策：为什么从 Tauri `feat/open-harmony` 切到原生壳

早期方案（PLAN.md v4.3）选定 Tauri `feat/open-harmony` 分支，期望「一套代码覆盖 5 端」。深入核实其鸿蒙真实链路后发现：

```
Rust .so（mobile_entry_point 宏）
  → ArkTS RustAbility（@ohos-rs/ability）加载 .so，拿 lifecycle
  → ArkTS DefaultXComponent 提供 NodeContent slot，调 Rust render()
  → Rust WebviewWindowBuilder 创建 webview 时，经 createWebview NAPI 回调
     把 url + initialization_scripts 传回 ArkTS
  → ArkTS DefaultWebview.addWebview 用 ArkWeb Web 组件真正建 webview
  → 窗口由系统（ArkUI 窗口）管理
```

**关键事实**：
1. **渲染内核是系统 ArkWeb**，webview 的创建、UI 挂载、窗口管理全在 ArkTS 侧，Rust 只是通过 NAPI 传了 URL 和脚本字符串。
2. Rust 侧没有自带内核，**OHOS 的 `WebviewWindow` 没有 `set_size/center/show` 等方法**（窗口由系统管理）。
3. 本项目 Rust 侧几乎无业务逻辑：签到走 JS 同源 `fetch`，无 IPC 命令、无数据库、无原生能力。Rust 侧唯一实质工作就是「创建窗口 + 注入一段 JS」。

**结论**：Tauri 路线对本项目的收益趋近于零，代价（fork 版本债、交叉编译、窗口 API 受限、体积）实打实。**切换为 ArkTS + ArkWeb 原生壳**，窗口尺寸/模式判定本就该在 ArkTS 侧做。用户确认。

## 二、实现

### 2.1 工程结构

以 cc-switch-harmonyos 的 `gen/ohos` 为底座，裁剪掉 Rust 专属部分（`cpp/`、`libentry.so` 依赖、`@ohos-rs/ability`、cargo 钩子），改为纯原生壳：

```
apps/harmony/
├── AppScope/app.json5                       # bundleName com.dudu.ydnote
├── build-profile.json5                      # 产品 + DevEco 生成的签名材料
├── entry/
│   ├── src/main/ets/entryability/EntryAbility.ets   # 窗口模式判定 + 卡片式窗口
│   ├── src/main/ets/pages/Index.ets                 # ArkWeb 承载 + 注入脚本
│   ├── src/main/resources/rawfile/inject/signin-panel.js  # 与桌面共用
│   └── src/main/module.json5               # phone/tablet/2in1 + INTERNET
└── hvigor/
```

**应用图标**：走鸿蒙分层图标（`AppScope/app.json5` 的 `icon: $media:layered_image`，
`layered_image.json` 指向 `background` + `foreground`）。初始为 DevEco 默认占位图（蓝底四白块），
2026-12-09 替换为项目正式图标：从 `src-tauri/icons/icon.png`（蓝渐变圆角方块 + 白笔形）拆层——
`background` = 蓝渐变铺满 1024²，`foreground` = 白笔形居中放大到 560px（1024 画布安全区内），
`startIcon` = 原图缩放 144²。`AppScope/` 与 `entry/src/main/resources/` 两处 media 必须同时更新
（HAP 内实际打包的是 entry 那份）。真机验证：应用窗口标题栏图标显示为蓝渐变 + 白笔形，生效。
替换前的原图备份在 `backup_icon_20261209/`。

### 2.2 窗口模式判定与卡片式登录（EntryAbility.ets）

> ⚠️ 本节为早期设计记录。**定稿方案已改为「固定 Web 尺寸 + 原生蓝云背景层」，切全屏无需再切换登录样式**，详见踩坑 19。当前 `shouldUseCardLogin`/`isCardStatus` 只用于决定是否把窗口 resize 到卡片尺寸，登录卡片纵向恒定、背景显隐由 Stack 布局自然处理。

早期记录（判定逻辑曾经历如下演进，保留供追溯）：只靠 `window.getWindowStatus()` 判定不可靠：启动早期它可能返回 `UNDEFINED`，实测平板全屏也曾拿到过瞬时值。故改为**设备类型 + 自由多窗双重判定**：

| 判定条件 | 登录形态 | 处理 |
|---|---|---|
| `deviceInfo.deviceType === '2in1'` | 卡片式登录 | `resize` 到 451×808vp，`moveWindowTo` 居中 |
| 窗口状态 `FLOATING` / `MAXIMIZE`（SDK 注释：MAXIMIZE 仅存在于自由多窗环境） | 卡片式登录 | 同上 |
| 其余（`FULL_SCREEN` / `SPLIT_SCREEN` / `MINIMIZE` / `UNDEFINED`） | **官方默认登录页** | 不缩放、不改造登录页 |

- 卡片尺寸 451×808vp 与桌面端登录卡片一致，按 `display.densityPixels` 换算为 px。
- `resize` 仅在浮动窗口模式生效；失败时回退全屏，卡片仍由页面 CSS 居中渲染，不影响使用。
- 判定结果经 `AppStorage.setOrCreate('useCardLogin', ...)` 传给页面。
- 判定结果带日志：`[ydnote] deviceType=tablet windowStatus=1 cardLogin=false`，真机可直接核对。

> **现行窗口尺寸推导（2026-12-08 定值治理，覆盖上面所有 451×808 的说法）**
>
> - 窗口**外层高** = 卡片自身高 `780vp` + `win.getWindowDecorHeight()`（实测 37vp），即 817vp；
>   不再用固定 `808`。808 是桌面端窗口尺寸搬过来的，它靠「808 − 标题栏 37 = 771 内容高」
>   让 780 的卡片只被裁 9px、正好落进顶部留白——是**撞对**的，标题栏不是 37vp 的设备立刻露馅。
> - 单位换算改用 `vp2px()`，不再用 `display.densityPixels` 手算：
>   同一台平板实测自由多窗 2.125、全屏 2.5，系统在窗口尺寸变化时会重算虚拟像素比。
> - 尺寸校验只在 `loadContent` 之后的 `correctCardWindow()` 里做一次（实测日志
>   `actual=450.8x816.9vp decorWrong=false sizeWrong=false`）。**不能在 resize 回调里校验**：
>   `resize()` 的 Promise 早于窗口管理器生效就 resolve，此刻 `windowRect` 还是旧值，
>   实测会误报 773.6×580.2vp（实际已是 451×817vp），触发无效二次 resize。
> - Web 视口高度 = `min(卡片 780, 内容区可用高)`，**删掉了 `areaW > 451×1.2` 的全屏猜测**：
>   该判断多余且分屏会误判，`min()` 已天然覆盖两种形态。

### 2.3 ArkWeb 承载与脚本注入（Index.ets）

- `Web({ src: '', controller })` + `.domStorageAccess(true)`（**必须**，ArkWeb 默认关闭 DOM Storage，不开启则网页 `localStorage` 为 `null`，有道主应用启动即崩）+ `onControllerAttached` 中 `loadUrl('https://note.youdao.com/web/')`。
- `javaScriptOnDocumentStart` **单条脚本**注入：`window.__YNOTE_CARD_LOGIN__ = true;` 拼在 `signin-panel.js` 文本最前面（分成两条注入时开关会失效，见踩坑 10）。

> ⚠️ **定稿（2026-12-08 用户确认「非自由多窗也改成咱们的全屏，统一」）**：登录形态两档合一，壳层**恒注入 `true`**，网页侧一律走卡片档（body 透明、注入 logo、蓝云交给原生层铺）。`windowStatusChange` 回调、`@Watch` 切换链、`runJavaScript` 翻属性全部删除。窗口尺寸的形态差异（自由多窗缩卡片 / 全屏保持系统窗口）由 `EntryAbility.shouldShrinkWindow()` 单独处理，与样式档位解耦。脚本本身保留双档 CSS 能力（桌面端共用同一份文件），但鸿蒙端不会切到 official 档。

历史两档设计（保留供追溯，现已不再使用 official 档）：

| 档位 | 蓝云背景 | 顶部导航 `.hd` / 版权 `.ft` | logo | 卡片布局 |
|---|---|---|---|---|
| 卡片模式（现恒用） | 隐藏 | 隐藏（含 `.login-top`） | 注入自定义 logo 块 | 透明背景、卡片贴窗口 |
| 非卡片模式（已弃用） | 保留 | 隐藏 | 官方 `.bg-logo` 原件搬进卡片顶部居中 | 视口居中定位，高度自适应 |

- 定稿 logo 样式：注入的自定义 logo 块嵌在卡片顶部（蓝色笔形 + "有道云笔记"文字）。不要改回官方 `.bg-logo`、也不要动它的 DOM 位置。

### 2.4 登录卡片等比缩放（inject `fitCardScale()`）

全屏态内容区只有 669vp，卡片是 780px，直接放会顶出屏幕（二维码角标被裁）。两条错路都试过并排除：

| 方案 | 结果 |
|---|---|
| ArkUI `Web().scale()` | ❌ 只缩渲染外框，网页内容仍原尺寸并被裁（logo 只剩右半） |
| 只压 Web 外框高度 | ❌ 卡片顶部回来了、底部协议行又被裁（780px 没变） |
| 网页内 `.login-main` 的 CSS `transform:scale()` | ✅ DOM 真缩放，绝对定位的角标随父级一起缩 |

要点：

- **可用高度以壳层为准**：`window.__ynoteSetViewH(vp)` 由 `Index.pushViewH()` 在 area 变化和
  `onPageEnd` 时注入，`curH()` 优先读它、缺失才退回 `innerHeight`。
  原因：软键盘弹出时 ArkWeb 自行把网页视口从 670 压到 372，但壳层内容区没变、Web 组件高度也没变；
  若跟 `innerHeight` 走，整张卡片会被压到缩放下限（实测 `scale=0.5`，登录页缩成一小坨）。
- **卡片高度/容忍带运行时读 DOM**：`offsetHeight`（不受 transform 污染）与 `getComputedStyle(paddingTop)`，
  实测得 `cardH=780 slack=18`，不再在 JS 里抄一遍 CSS 常量。
  缩不到 1% 直接当不缩，避免卡片两侧漏出不到 1vp 的云边。
- **`.bd` 白底与 Web 组件白底必须跟着缩放一起透明**：不透明时白底仍是 451vp 满宽，
  角标会飘在白底中间、不再是「卡片折角」。用 `html[data-ynote-fit="scaled"]` 做开关，
  未缩放（窗口态）时保持白底，否则窗口底边漏出云色条。
- 首次成功应用前持续重试（最多 600 帧）：卡片元素晚于脚本出现、或首次 `offsetHeight` 还是 0 时不会永久失效。

### 2.5 站外链接拦截

`onLoadIntercept` 仅拦截 `isMainFrame()` 的主框架导航：
- 白名单域（`note.youdao.com`、`youdao.com`、`urswebzj.nosdn.127.net`、`nosdn.127.net`、微信/QQ/支付宝/钉钉登录域）放行，App 内正常导航。
- 其余站外链接调用 `context.openLink(url)` 拉起系统默认浏览器，返回 `true` 阻止 App 内导航。

### 2.6 登录后窗口展开（`expandAfterLogin()`）与启动期不缩窗

自由多窗启动时窗口为了容纳登录卡片会被缩到 451×817vp。登录完成后必须有一步把它展开，
否则笔记列表一直挤在卡片大小的窗口里（左侧边栏会被窗口边缘裁掉：2026-12-09 用户实测反馈）。

**步骤一：登录完成 → 展开**

- 位置：`Index.ets` 的 `onPageEnd` 侦测到「进主界面」（URL 不含 `/signIn`）时调用 `expandAfterLogin()`。
- **判据是「当前窗口装不装得下笔记」，不是「本次启动有没有缩过窗」**：读
  `px2vp(windowRect.width)`，小于 `MAIN_MIN_W_VP=900` 才展开（实测 773.6vp 时右侧预览与
  列表底部被裁，最大化到 1317.6vp 后三栏齐全）；全屏态 1120vp、用户调大的窗口都高于
  阈值，不覆盖。
  - ⚠️ 旧逻辑曾用 `AppStorage['cardWindowShrunk']` 作守卫，漏掉了「已登录冷启动 →
    跳过缩窗 → 窗口仍是上次遗留的小浮动窗 → 进主界面也不展开」这一路
    （2026-12-09 用户重新登录后截图复现：笔记列表被裁）。不能用它，已改。
- 只处理一次：`AppStorage['mainWindowExpanded']`，在判定「不需要展开」或「展开完成/失败兜底
  后」才写 true——不能提前写，否则 maximize 失败时再没机会重试。用户自己调过的窗口不会
  被反复覆盖。
- 首选 `maximize(window.MaximizePresentation.EXIT_IMMERSIVE)`；抛 801（设备不支持）时
  退回 `restorePrevRect()`，即启动前记录的原始矩形（`prevRect`，见下）。
- ⚠️ **必须显式传 `EXIT_IMMERSIVE`**：`maximize()` 默认呈现是 `ENTER_IMMERSIVE`，
  最大化后窗口进入沉浸式、内容顶到系统状态栏下面，标题栏只在鼠标悬停热区时才浮现
  （实测截图：标题栏与卡片内头像被状态栏压掉一截）。笔记应用要的是普通最大化。

**步骤二：已登录用户再启动 → 不缩窗**

不处理的话每次冷启动都会「缩成卡片 → 页面加载完再弹回最大化」，中间明显闪动。
所以把「上次是否已在主界面」落盘，`EntryAbility` 启动期读它，为真就跳过缩窗：

- 落盘：`@ohos.data.preferences`（store `ydnote_shell`，key `phaseMain`，值 `'true'`/`'false'`）。
  `Index.ets` 的 `savePhaseMain()` 用 `putSync + flushSync` 写入；`EntryAbility.readLastPhaseMain()` 用
  `getPreferencesSync + getSync` 读取。**两侧读写必须同一个 store 名与 key**（各自文件里都有同名常量）。
- ⚠️ 不要用 `PersistentStorage.persistProp`：它绑的是 UI 实例的存储，页面里写能落盘，
  但 UIAbility 的 `onCreate/onWindowStageCreate` 阶段读回来永远是默认值
  （实测磁盘里已是 `"true"`，`AppStorage.get` 读到的仍是 `"false"`），拿它做启动期判定必然失效。
- 跳过后窗口保持系统记忆的尺寸（系统恢复的是上次的浮动矩形，实测 773.6vp）——**这个尺寸装不下
  笔记列表**，所以进主界面后仍要靠步骤一的宽度判据触发展开。两步是配合关系，不是互斥关系。
- ⚠️ 不要再写「跳过缩窗后窗口够用」——773.6vp 实测右侧预览与列表底部被裁，已证伪。

## 三、构建

### 3.1 前置

- DevEco Studio（已装），`DEVECO_HOME` 指向安装目录。
- **签名材料**：`.p7b` 绑定特定 bundleName。本工程 `com.dudu.ydnote`，需用 DevEco Studio 一次性生成匹配材料（File > Project Structure > Signing Configs），自动写回 `build-profile.json5`。

### 3.2 命令

```bash
scripts/build-harmony.sh              # 签名构建
scripts/build-harmony.sh --unsigned   # 无签名构建
scripts/build-harmony.sh clean        # 清理后构建
```

脚本要点：
- 沙箱为 workspace-write，拦截 hvigor 对 `~/.hvigor` 缓存的写入，故把 `HOME` 重定向到 `/tmp/hvigor-home`（hvigor 缓存路径 = `$HOME/.hvigor`）。
- 设置 `DEVECO_HOME` / `OHOS_HOME` / `OHOS_NDK_HOME` 与 DevEco 工具链 PATH。

### 3.3 产物

```
apps/harmony/entry/build/default/outputs/default/entry-default-signed.hap   # 签名（208 KB）
apps/harmony/entry/build/default/outputs/default/entry-default-unsigned.hap # 无签名（169 KB）
```

HAP 内含：`ets/modules.abc`（编译后的 ArkTS）、`module.json`、`resources/`、`resources/rawfile/inject/signin-panel.js`（注入脚本已正确打包）。

## 四、踩坑记录

1. **`@ohos.arkui.stateManagement` 导入失败**：`AppStorage` 是 ArkTS 全局类（声明在 `common_ts_ets_api.d.ts`），无需导入；模块名应为 `@ohos.arkui.StateManagement`（大写）。
2. **ArkTS 无全局 `URL`**：用正则 `^https?:\/\/([^/:?#]+)` 提取主机名。
3. **catch 类型标注冲突**：`arkts-no-types-in-catch` 禁止 catch 子句加类型；`arkts-no-any-unknown` 又禁止 `any`/`unknown`。正确做法：try/catch 不加注解，`.catch()` 回调用 `Error`。
4. **签名材料不匹配**：`.p7b` 绑定 bundleName，引用其他工程的材料会报「bundleName 不匹配」。需用 DevEco 为本工程生成匹配材料。
5. **hvigor 缓存写入被沙箱拦截**：重定向 `HOME` 解决。
6. **首页永远停在启动页「记录，成为更好的自己」**（2026-12-07 定位并修复）：ArkWeb 的 DOM Storage **默认关闭**（SDK `web.d.ts` 原文：「If this attribute is not explicitly called, the DOM Storage API permission is disabled by default.」），此时网页里 `window.localStorage === null`。有道网页版的内联脚本与 `main.js` 启动第一句就调 `localStorage.getItem`，于是链式崩溃：
   - 内联脚本报 `Cannot read properties of null (reading 'getItem')` → `ysf` 全局未定义 → `polyfills.js` 报 `ysf is not defined` → `main.js` 同样崩在该错误 → Angular 应用永不 bootstrap。
   - 修复：`Web` 组件显式加 `.domStorageAccess(true)`。修复后旧报错计数 0，登录页正常渲染。
7. **验证口径不足导致误判**：上一轮只验证到「`OnPageEnd` + `title: 有道云笔记`」，那只是静态 HTML 渲染成功，不代表 SPA 已启动——真实标准应是**业务 UI 出现**（登录卡片/主界面）且控制台无致命报错。为此补充 `.onConsole()`（页面控制台转 hilog）与 `.onErrorReceive()`（主资源错误）。
8. **`String.fromCharCode(...buf)` 展开 35 KB 数组**有触及 V8 实参上限（约 65535）的风险，改用 `util.TextDecoder` 解码（当前 API 中 `decodeWithStream` 带 deprecated 告警，后续可换 `decodeToString`）。
9. **注入脚本读取失败曾会阻止页面加载**：原逻辑 `onControllerAttached` 里 `scripts.length > 0` 才 `loadUrl`，脚本读取异常会把页面一起卡死。已改为**无论脚本是否就绪都加载页面**，脚本只影响增强功能。
10. **卡片开关与增强脚本必须合成一段注入**（2026-12-07 实测踩到）：`CARD_LOGIN` 原由第一个 script 项写入 `window.__YNOTE_CARD_LOGIN__`、第二个项再读。实测两个 script 项分开注入时开关没生效，`signin-panel.js` 回退默认 `true`，导致「非卡片模式仍被改造登录页」（截图云朵背景消失、卡片贴左上）。改为把 `window.__YNOTE_CARD_LOGIN__ = <bool>;` 直接拼在 `signin-panel.js` 文本前面、作为**单个 script 项**注入后，页面内日志确认 `CARD_LOGIN=false typeofFlag=boolean`，登录页恢复官方原版。
11. **两处注入脚本副本必须同步**：`src-tauri/inject/signin-panel.js`（桌面）与 `apps/harmony/entry/src/main/resources/rawfile/inject/signin-panel.js`（鸿蒙）是同一份逻辑的两份拷贝，改动需同时落两处。
12. **官方登录页 logo 不是 `.login-top`，是 `.bg > .bg-logo`**：实测 `.login-top` 实为「邀请您使用有道云笔记」邀请条；`.bg-logo` 是 164×32 的官方 SVG，绝对定位在页面顶部 `rect top=11`，全屏下被系统状态栏压住而不可见。要「恢复官方 logo」需要把它搬进卡片顶部，而不是简单放开某个 display:none。
13. **全屏下改动卡片布局会连锁顶出屏幕**：卡片原本按内容高度自适应，若给它写死 `height`（如 780/820px）会盖掉 `height:auto` 导致底端协议行被裁；且不能依赖官方 `.bd` 容器做居中（`.bd` 高度为 0）。正解是 `position:fixed` + `left/top:50%` + `translate(-50%,-50%)` 直接按视口钉住，高度交回官方布局。
14. **`.login-main` 是 `position:fixed` 之后**，注入的 logo 块可以改为绝对定位叠进卡片顶部留白，不再改变卡片高度（失败教训：独立布局高度的 logo 块会撑高卡片、把协议行挤出可视区）。
15. **ArkWeb 的 `navigator.onLine` 恒为 false，导致二维码登录报「当前无网络」**（2026-12-08 实测）：
    - 现象：扫码页二维码区灰色「刷新二维码」，点击提示「当前无网络」，但同一时刻 XHR `/auth/cq.json` 返回 200，网络其实是通的。
    - 根因（取自有道 `weblogin.js` 原文）：`refreshCode()` 第一行 `window.navigator.onLine ? getQrcode() : showToast("当前无网络")`。ArkWeb 报 `false`，请求在发起前就被拦下。
    - 定位手法：临时在 `javaScriptOnDocumentStart` 注入探针，hook XHR/fetch 打 `ydnote-net` 日志，同时把 `navigator.onLine` 强制为 `true` 做对照实验——二维码请求 `/login/acc/qrcode/gen`、`/query` 随即全部 200，证实因果。
    - 修复（双保险）：① `module.json5` 加 `ohos.permission.GET_NETWORK_INFO`（华为官方建议，让引擎能读到真实网络状态）；② 壳层在文档开始时 patch `navigator.onLine` 为 `true` 兜底（即使权限已加，实测 WebView 仍可能误报），并监听 online/offline 事件保留真实状态更新能力。探针已删除，最终日志仅保留 `[ydnote] navigator.onLine patched`。
    - 验证：冷启动切扫码页，二维码正常显示，无「当前无网络」，探针残留计数 0。
16. **第三方登录页「切过去回不来」**（2026-12-08）：
    - 根因：壳层原先既没有 `onBackPress`，也没把 OAuth 域纳入白名单。有道第三方图标的 `data-oauth` 是同源路径 `/login/acc/login?...tp=wxoa|cqq|tsina|apple|...`，点击后主框架导航到授权页；部分授权流程还会 `window.open(oauthUrl)`（见 `weblogin.js`）。老逻辑下这些站外域会被 `openLink` 拉到系统浏览器，WebView 后退栈里没有授权页，返回键自然回不来。
    - 修复（`Index.ets`）：① 补 `onBackPress()`——`controller.accessBackward()` 为真时 `backward()` 回退并返回 `true`，无后退栈才交还系统退出；② 白名单补 OAuth 域：`open.weixin.qq.com`、`connect.qq.com`、`graph.qq.com`、`weibo.com/cn`、`passport.weibo.cn`、`open.weibo.cn`、`apple.com`、`appleid.apple.com` 等，让授权页留在 App 内、可被后退栈管理。
    - 关于覆盖层/弹窗方案的验证结论（见踩坑 17）：**放弃，当前导航式即最终形态**。`onWindowNew` 在真实用户点击微信时也**不触发**（实测 0 次），ArkWeb 把 `window.open(同源相对路径)` 直接降级为同 WebView 主框架导航，授权页本就在后退栈里，滑动返回即回登录页。
    - 状态：✅ 已闭环——用户真机实测「点微信 → 授权页 → 滑动返回 → 回登录页」成功，探针已清零。
17. **弹窗/覆盖层方案评估后暂停**（2026-12-08）：
    - 用户诉求：把「整页跳转到授权页」改成「弹出覆盖层网页，关闭覆盖层回登录页」。
    - 三条路径核对 SDK 原文与实测：① `onWindowNew` 新窗口——SDK 明示"新窗口不得直接覆盖原 Web"，且实测真实点击也不触发此回调，路不存在；② iframe 弹层——第三方 OAuth 页带 `X-Frame-Options`，必被拒；③ App 原生弹窗内嵌独立 Web——可行但要新建 JSBridge（工程内无 `registerJavaScriptProxy`）+ 处理两 Web 的 cookie 同步，成本高。
    - 决定性实测：hook `window.open` 捕获 7 个 OAuth 地址（均为同源 `/login/acc/login?...tp=wxoa|cqq|tsina|apple|dingtalk|netease|qiye`），`onWindowNew` 触发 0 次，授权页仍正常显示 → ArkWeb 已降级为主框架导航，与当前导航式在登录结果上等价，差别仅视觉。
    - **暂停原因**：剩余关键验证（独立 Web 与父 Web 是否共享 cookie）需真实第三方账号扫码登录，用户无绑定账号，无法完成。
    - 处理：临时探针（`winOpenProbe` + `onWindowNew` 回调）已全部删除并重建 HAP，探针残留计数 0，登录页外观与功能未受影响。若日后要重启此方案，需先补 JSBridge 并重新验证 cookie 共享。
18. **自由多窗卡片模式：卡片只占窗口左上角、大片留白**（2026-12-08 真机验证闭环）：
    - 现象：窗口模式判定正确（`deviceType=tablet windowStatus=4(FLOATING) cardLogin=true`），窗口也 resize 成功（958×1717px = 451×808vp × density 2.125），但登录卡片只占窗口约 44%，右侧与下方大片白屏。
    - 实测诊断（页面内探针）：`window.innerWidth=1024`（默认布局视口）、`html.clientWidth=451`、`visualViewport.scale=0.44`。即 ArkWeb 默认开启 **overview mode**，把 1024px 的布局视口整体缩小以适配 451vp 窗口。
    - 真正的根因：`overviewModeAccess` 默认 true（SDK `web.d.ts:6058` 原文："loads web pages in overview mode, that is, zoom out the content to fit the screen width. When not explicitly called, web pages can be loaded in overview mode by default"）。
    - 修法（`Index.ets` 的 Web 组件）：`.overviewModeAccess(false)` + `.initialScale(100)` + `.metaViewport(true)`。修后实测 `scale=1`、卡片铺满整个窗口、内容完整无裁切。
    - 无效尝试（勿重走）：① 让 resize 完成后再 `loadContent`（时序不是根因）；② `.metaViewport(true)` 单独用；③ 在 document-start 改写 meta viewport 为 `width=451`（被页面后续 meta 覆盖/布局已锁定，均无效）。
    - 配套修复：`applyCardWindow` 改为返回 Promise，resize/move 完成后才 `loadPage`，且任何失败都 resolve 保证页面必加载；加了 resize 尺寸/结果日志便于复查。
    - ⚠️ 2in1 注意：编译告警提示 `.metaViewport` 与 `.overviewModeAccess` 在 2in1 设备不可用。真 2in1 机器上这两项可能不生效，需在 2in1 设备另测卡片铺满效果（当前平板走自由多窗 FLOATING 分支，已验证通过）。

19. **切全屏后卡片被放大 2.27 倍 + 样式切不过来 → 定稿「固定 Web 尺寸 + 原生背景层」**（2026-12-08）：
    - 两次误判（均已由真机探针纠正，勿重走）：① 以为切全屏时 `windowStatusChange` 没触发——实际触发了 2 次，是 `isCardStatus` 把 `status=2(MAXIMIZE)` 归为卡片档吃掉了答案；② 以为 `vvScale=2.269` 是 CSS 锁不住高度——实际 `1318/581=2.269 ≈ 1024/451=2.271`，根因是官网 `body{min-width:1024px}` 与 meta viewport 在 ArkWeb 的交互，窗口一大就把 451px 布局放大填满视口。
    - 定稿方案（取代旧的「JS 回调切样式」与「双 WebView」）：
      - `Index.ets`：`Stack` 底层 `Image($r('app.media.ynote_login_bg'))` 铺满，上层 Web 组件登录页**固定 451×808vp**、进主界面后铺满。视口恒定 → `vvScale` 全程为 1（真机日志证实），卡片纵向不变；窗口态背景被卡片盖住=等效隐藏，全屏态露出蓝云。Web 加 `.zoomAccess(false)` 禁手势缩放。
      - 背景图 `base/media/ynote_login_bg.jpg`：官网蓝云非单图，是 5 张透明 PNG（right_top/left_top/center/left_bottom/right_bottom）按 CSS 百分比叠出；按官网 `#dee8ff` 底色合成为一张，视觉一致、原生层只需一次 Image。
    - 用户再反馈「网页不许移动」：真机截图确认是**网页横向滚动**（"手机号登录"被裁成"号登录"、右侧留白），非窗口位置问题。❌ 错误尝试 `setResizeByDragEnabled(false)`/`setWindowTitleMoveEnabled(false)` 锁的是窗口拖拽（禁错对象，已撤销）。✅ 正解：`signin-panel.js` 卡片档 CSS 加 `min-width:0 !important;max-width:100% !important;position:fixed` 消除 1024−451=573px 滚动空间；`lockCardScroll()` rAF 把 scrollLeft/scrollTop 归零兜底（仅值非 0 时写、不 preventDefault touchmove，避免误伤易盾滑块验证码）。
    - ✅ 手势验证已由用户真机完成（2026-12-08）：滑网页不动、窗口仍可拖标题栏移动、滑块验证码可正常拖动拼图——三项全部通过（hdc 无法模拟手势，只能人工验）。
    - 附：窗口态右上角二维码角标被裁半截——DOM 探针证实坐标正常（`qr=top4.9 left392.1 w54 h54, vvScale=1`），根因是**自由多窗窗口系统圆角**裁掉了贴在设计尖角的三角。修法：卡片档 CSS 给 `.login-type-switch` 加 `top:18px;right:18px` 内移避开圆角（圆角属窗口管理器、App 改不了，只能挪网页元素）；官方档全屏无圆角问题、不受影响。真机放大截图确认角标完整。

20. **密码输入框聚焦时截图整块纯黑，别误判成渲染故障**（2026-12-08 用户指出并实测确认）：
    - 现象：`hdc shell snapshot_display` 抓图里 Web 区域纯黑 `(0,0,0)`，尺寸恰等于 Web 组件（450vp 宽），ArkUI 云背景层正常；而注入脚本 `cardFit` 日志仍在输出（网页在运行），用户实机看到的是正常白卡片。
    - 真因：**鸿蒙对密码类输入框的截屏保护**——密码框获得焦点后，该 Web 渲染面在截图里被整体屏蔽。（最初误判为「ArkWeb GPU 合成面未刷新」，错；重启后恢复正常只是因为焦点被清空，属巧合。）
    - 对照实验（同机同页面，只改焦点）：
      | 场景 | 卡片区黑像素采样 | 判定 |
      |---|---|---|
      | 无焦点 | 6 / 23500 | 正常 |
      | 手机号输入框聚焦 | 11 / 23500 | 正常 → 普通输入框不受保护 |
      | 密码输入框聚焦（邮箱标签页） | 23500 / 23500 = 100% | 整块黑 → 密码框触发保护 |
    - 规矩：**密码框有焦点时不要用截图判定渲染**，改看 hilog / 页面内 DOM 度量；需要截图就先 `uinput -K -d 2071 -u 2071` 收键盘清焦点，或 `aa force-stop` 重启。

21. **「窗口该展开却没展开」与两个连环坑**（2026-12-09 用户反馈「自由多窗登录后窗口没有展开」）：
    - 现象：登录进笔记列表后窗口仍是登录卡片大小（451×817vp），左侧边栏「新建/我的文件夹/…」被窗口边缘裁掉。根因是壳层为了让小窗装下登录卡片而缩了窗口，登录完成后没有任何展开动作。
    - 修法：登录完成 → `maximize(EXIT_IMMERSIVE)`，失败退回启动前记录的原矩形；已登录用户再启动 → 跳过缩窗（详见 2.6）。
    - 坑 A：`maximize()` 默认 `ENTER_IMMERSIVE`，标题栏被系统状态栏压住。
    - 坑 B：`PersistentStorage.persistProp` 在 UIAbility 启动阶段读不到磁盘值（页面写、Ability 读不到），改用 `@ohos.data.preferences` 同步 API。
    - 坑 C：preferences 的 `getSync` 返回 `ValueType` 联合类型，判定统一用字符串 `'true'/'false'`，别用布尔。
    - 坑 D：展开守卫不能用「本次有没有缩过窗」（`cardWindowShrunk`）——已登录冷启动跳过缩窗后，
      窗口仍是上次遗留的小浮动窗（实测 773.6vp），守卫为 false 导致不展开。改以窗口宽度判据
      （`px2vp(windowRect.width) < 900`）决定，与缩窗与否解耦。

## 五、真机验证结果（HarmonyOS 平板，192.168.3.5）

**部署方式**：`hdc tconn 192.168.3.5:8710` → `hdc install -r entry-default-signed.hap` → `aa start -a EntryAbility -b com.dudu.ydnote`。

**已验证**：
- ✅ 应用安装成功，进程 `com.dudu.ydnote` + 渲染进程 `u.ydnote:render` 正常存活。
- ✅ ArkWeb（Chromium）活跃渲染（GPU/vsync/SwapBuffers 日志）。
- ✅ 页面成功加载：日志确认 `controller attached` → `pageBegin: https://note.youdao.com/web/` → **`title: 有道云笔记`** → `pageEnd`。
- ✅ 截图确认界面正常显示（非空白）。

**已知问题（非致命，页面级兼容）**：
- ~~有道页面在 ArkWeb 下有少量 JS 报错：`Cannot read properties of null (reading 'getItem')`、`ysf is not defined`。~~ **已定位并修复（见踩坑 6）**：根因是 DOM Storage 默认关闭，修复后旧报错计数 0。
- CEF `ResReporter` 符号加载失败为框架内部诊断信息，不影响渲染。

**待进一步验证**：
- 登录、笔记列表、编辑器在 ArkWeb 下的完整交互。
- 签到 / 空间状态注入是否在 ArkWeb 生效。
- 下载、剪贴板、返回键等系统能力。
- ~~卡片式登录在 2in1 / Pad 自由多窗下的实际效果与窗口缩放~~ **已验（2026-12-08）**：自由多窗与全屏两态均通过，见 2.2～2.4；仍待真 2in1 设备复测（见踩坑 18 的 2in1 告警）。
- 站外链接拦截的边界（登录/授权域白名单是否完整）。

## 六、已知遗留（已记录，暂不处理）

> 用户 2026-12-08 明确：以下两项不影响当前使用，先挂账，不动代码。

### 遗留 1：自由多窗被拖窄到 451vp 以下时，卡片会横向被裁

- 现状：Web 组件宽度写死 `CARD_W_VP = 451`，自适应只做了高度（`webHeightVp = min(780, areaH)`）。
  实测用户拖窗口时出现过 `areaW=378.0`，此刻 451vp 的卡片塞进 378vp 的内容区，左右被裁。
- 触发条件：仅自由多窗手动把窗口拖到比登录卡片更窄；默认打开（EntryAbility 主动 resize 到 451×817）不会出现。
- 备好的修法（未实施）：Web 宽度改 `min(CARD_W_VP, areaW)`；注入脚本缩放比从 `h / cardH` 改为
  `min(availW / cardW, availH / cardH)`；壳层把宽高一起推给网页（现只推 `__ynoteSetViewH(vh)`，
  需扩成 `__ynoteSetView(vw, vh)`）。改后须重验窗口态/全屏态两遍。

### 遗留 2：短信验证码输入框在软键盘弹出时是否被遮挡，未验

- 风险点：卡片高 780、键盘弹出后网页视口只剩约 372vp，第二个输入框可能落到键盘后面；
  且 `lockCardScroll()` 每帧把 `scrollTop` 归零，可能顶回浏览器为露出焦点元素做的自动滚动，
  表现为「输入了但看不见输入内容」。
- 说明：这是 `lockCardScroll` 与生俱来的既有逻辑（为保证"滑网页不动"），不是本轮缩放改动引入的。
  真要修，方向是**只钳制向下滚动、放行向上**（`scrollTop < prev ? 放行 : 归零`），需真机验证不误伤易盾滑块。
- 未验原因：需要真实接收短信验证码才能走到该输入框的聚焦分支。

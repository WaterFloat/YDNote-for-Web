# 有道云笔记网页套壳版 — 技术方案 v6.16（Tauri 2 主方案）

> 目标：把 `https://note.youdao.com` 网页版封装为原生壳，覆盖 Windows、Linux、macOS、Android、HarmonyOS；架构覆盖 x86、x64、arm、arm64。
>
> 状态：**方案阶段**。凡标注「待验证」的条目需在 PoC 阶段用真实构建确认。
>
> 变更说明：
> - v6.16：**Linux/Windows 任务栏/系统托盘小图标（已实现）**——用户要求 Linux（系统托盘）/Windows（任务栏通知区）添加应用小图标，行为与 macOS v6.3 菜单栏图标对齐。① **统一模块**：新增 `src-tauri/src/tray.rs`（`#[cfg(desktop)]`），把原 macOS 专属的 `setup_tray` / `show_main_window` / `sync_tray_for_login` / 关窗分流抽成桌面三端共用；`lib.rs` 只保留调用。② **平台差异**：macOS 维持模板图（`icon_templated`）+ Accessory 隐 Dock 不变；Windows/Linux 用彩色 32×32 品牌图（`icons/32x32.png`），`icon_as_template` 在这两端无效。③ **行为**：登录后（`/web/` 延迟 400ms 二次确认）挂载图标、未登录移除并唤回窗口；左键点击或菜单「显示主窗口」唤回置前，「退出」真正退出；登录后关窗 `prevent_close` → 隐藏到托盘（macOS 另切 Accessory），未登录关窗直接退出。④ **依赖**：复用已启用的 `tauri` `tray-icon` 特性（Linux 链接 appindicator，`libayatana-appindicator3-dev` 已在构建脚本/CI/文档就位）；`cargo check` 通过且无告警（顺手用 `icon_templated` 干掉旧的 `icon_as_template` 弃用告警）。⑤ **注意**：Linux 左键行为由 DE 决定（Tauri 不支持 `show_menu_on_left_click`），可能退化为左键弹菜单，不影响菜单项可用；GNOME 43+ 需 AppIndicator 扩展。⑥ 待真机验证：Windows 通知区、Linux 各 DE 托盘显示。同步更新 `docs/windows-porting.md` §4.4 / `docs/linux-porting.md` §4.6。
> - v6.15：**macOS 菜单栏图标「仅登录态显示」+ 图标再缩小**——用户要求顶部菜单栏小图标再小一圈，且未登录时不加载、仅登录状态显示。① **图标**：`trayTemplate.png` / `@2x.png` 图案整体缩到 72%（18×18 内容 bbox 13×13、36×36 内容 bbox 26×26）并居中留在原透明画布，`icon_as_template(true)` 保持深浅色自适应。② **条件挂载**：`setup_tray` 不再在 app setup 里无条件创建；新增 URL 辅助判断（`is_signin_url` / `is_main_url` / `is_logged_in_url`）与 `sync_tray_for_login(app, logged_in)`——登录页立即移除图标，主界面 `/web/` 延迟 400ms 二次确认仍为 `/web/`（已登录会话）才创建图标，登出跳回 `/signIn/` 再移除。移除时确保窗口 show + Dock Regular，避免「窗口隐藏且无托盘入口」死角。③ **关窗分流**：有菜单栏图标（已登录）才 `prevent_close` → hide → Accessory 常驻；无图标（未登录）直接 `app.exit(0)`，避免留下无法找回的进程。底层用 Tauri 2 `tray_by_id` / `remove_tray_by_id` 动态挂载卸载。`cargo check` + Universal 构建通过；未签名/adhoc。
> - v6.8：**Linux 版开发（WebKitGTK 4.1，配置/CI 就绪，代码零改动，待真机验证）**——① **打包配置**：`src-tauri/tauri.conf.json` 新增 `bundle.linux`——`deb.section: "network"` / `deb.priority: "optional"`（`depends` 故意留空，交由 `dpkg-shlibdeps` 按真实动态依赖自动生成，避免 `webkit2gtk-4.0` vs `4.1`、`appindicator` vs `ayatana` 的发行版命名差异导致装不上）+ `appimage.bundleMediaFramework: false`。踩坑：`tauri.conf.json` 由 `tauri-build` 用 `serde_json` 严格解析，**不能写 `//` 注释**，否则在 `build.rs` 阶段即报 `unable to parse JSON Tauri config file ... because key must be a string`（本机实测）。② **硬门槛**：`Cargo.lock` 锁定 `webkit2gtk` / `webkit2gtk-sys` **3.1.0**（`wry` 依赖 `webkit2gtk = "3"` + `soup3`），即 **WebKitGTK 4.1（libsoup3 版）**；Ubuntu 24.04+ / Debian 13+ / Fedora 40+ 可用，**Ubuntu 22.04 / Debian 12 只有 4.0，无法构建也运行不了产物**。③ **构建**：新增 `scripts/build-linux.sh`（`-Arch x64|arm64` / `-Bundles deb,appimage` / `-Target`，含 pkg-config 依赖预检 + apt/dnf 安装提示）与 `.github/workflows/linux.yml`（ubuntu-latest 出 deb + AppImage，构建后 `dpkg-deb --info` / `file` 校验产物）；CI 只做 x86_64，aarch64 走本机脚本；**本项目不产出 rpm**——Fedora / Arch 等非 deb 系发行版用 AppImage 覆盖（省 `rpmbuild` 工具链与发布面）。另按用户要求新增**混合架构包**（一个 deb / 一个 AppImage 跑多架构），参考 SwordLegend 已跑通的 fat 包做法：`scripts/build-linux-multi.sh` + `scripts/assemble-linux-multi.py`——Linux 无通用二进制（ELF 单架构、无 x86→ARM 模拟），故用「架构无关 shell 启动器 + 内嵌双架构可执行文件 + `uname -m` 选择」：混合 deb `Architecture: all`（`ydnote-for-web-multi`，`Conflicts/Replaces` 按架构单包，保留 postinst）、混合 AppImage 为 `[shell 脚本头部] + [tar.gz 数据段]`（数据段内嵌各架构**原始二进制**，取 Tauri `release/ydnote-for-web`，无需 AppImage / `unsquashfs`），按 `uname -m` 提取到缓存并 `exec`、首次运行装 `.desktop` 菜单项、支持 `--install/--uninstall`；头部用**构建期回填的定长 `DATA_OFFSET`**（`tail -c +N` 定位数据段）。踩坑已处理：BSD `tail` 把 `+0000…` 当八进制（壳内纯 POSIX 去前导零）、`tail -c +N` 是 1-based（回填值 = 偏移 + 1）、macOS 打 tar 产生 `._*` 垃圾（组装时过滤）。组装器逻辑已本机端到端自测通过。④ **源码核对（不改代码）**：`wry 0.58.2` webkitgtk 后端 `on_new_window` 由 `connect_create` 驱动（`Create` 时把新建 webview 的 GTK 控件交给 WebKitGTK 弹层；其传入的 `NewWindowFeatures` 尺寸/位置为空，故 OAuth 窗口尺寸仍由显式 `inner_size(520×640)` 给出）、`on_page_load` ← `connect_load_changed`（`Committed`→Started / `Finished`→Finished）、`on_navigation` ← `connect_decide_policy(NavigationAction)`；新窗口同属默认 `WebContext` ⇒ Cookie 共享。⑤ **零改动结论**：Linux 相关窗口常量（非 macOS `LOGIN_H = 780`）、托盘开关（`#[cfg(target_os = "macos")]`）、注入脚本平台探测（Linux → `_platform=linux`）在 v6.7 已就位，**本期无需修改任何 Rust 代码**。⑥ **验证**：`cargo check`（host macOS）通过（同时校验 `bundle.linux` 字段合法），仅一条与本次无关的既有 `icon_as_template` 弃用告警；Linux 真机构建与交互（登录 / 签到 / 编辑器 / OAuth 子窗口是否多余空窗）待真机验证。详见 [docs/linux-porting.md](docs/linux-porting.md)。
> - v6.7：**Windows 版开发（WebView2，配置/CI 就绪，待真机验证）**——① **打包配置**：`src-tauri/tauri.conf.json` 新增 `bundle.windows`——`webviewInstallMode: { "type": "downloadBootstrapper" }`（目标机未装 WebView2 时安装器自动下载，体积最小）+ NSIS `installMode: currentUser`（当前用户安装，免管理员）、`languages: ["SimpChinese","English"]`、`displayLanguageSelector: true`。注意：Tauri 2 的 `webviewInstallMode` 是内部标记枚举，必须写 `{ "type": "downloadBootstrapper" }`，裸字符串会报 `expected internally tagged enum`。② **注入脚本平台感知**：`signin-panel.js` 的签到参数（`device_type`/`keyfrom`/`_platform`/`_system`/`os`/`os_ver`）由硬编码 macOS 改为按 `navigator.userAgent/platform` 探测（Windows→`_platform=pc`、Linux 桌面→`_platform=linux`，macOS/Android/鸿蒙回退已验证 Mac 参数），桌面三端共用；同步鸿蒙副本。③ **构建**：新增 `scripts/build-windows.ps1`（`-Arch` 预设 x86/x64/arm64，本机 NSIS 打包）与 `.github/workflows/windows.yml`（windows-latest **矩阵**编译三架构，`ilammy/msvc-dev-cmd` 注入对应 MSVC 链接器，上传各架构 NSIS EXE）。④ **架构决策**：MSI 与 NSIS 均为**单平台**，一个安装包不能内置 x86+x64+arm64 多套原生二进制；采用**每架构一个 NSIS EXE**（x86 / x64 / arm64），若接受恒以 32 位运行可改单个 x86 安装包覆盖 x86 / x64 / ARM64（WOW64 / x86 模拟）。⑤ **验证**：`cargo check`（host macOS）通过；Windows 真机构建与交互（登录/签到/编辑器/OAuth 子窗口）待真机验证。详见 [docs/windows-porting.md](docs/windows-porting.md)。
> - v6.6：**HarmonyOS 版开发完成（ArkTS + ArkWeb 原生壳）**——① **路线修正**：经核实，Tauri `feat/open-harmony` 分支在鸿蒙上的真实链路是「Rust `.so` 仅做入口/IPC 桥，webview 实际由 ArkTS 侧 `RustAbility`/`DefaultWebview` 创建，窗口由系统管理」；而本项目 Rust 侧几乎无业务逻辑（签到走 JS 同源 fetch，无 IPC/数据库/原生能力），Tauri 路线的收益趋近于零、代价（fork 版本债、交叉编译、OHOS 窗口 API 受限）实打实。故**由 Tauri `feat/open-harmony` 切换为 ArkTS + ArkWeb 原生壳**（用户确认）。② **实现**：新建 `apps/harmony/` 工程，`EntryAbility.ets` 做窗口模式判定（`getWindowStatus`）——窗口式（2in1/Pad 自由多窗）用卡片式登录（`resize` 缩到 451×808vp 并 `moveWindowTo` 居中），全屏/分屏/最大化用默认网页登录；`Index.ets` 用 `Web` 组件承载 `https://note.youdao.com/web/`，`javaScriptOnDocumentStart` 注入「卡片式开关 + 与桌面同一份 `signin-panel.js`」；`onLoadIntercept`（`isMainFrame`）拦截站外导航拉起系统浏览器。③ **构建**：`scripts/build-harmony.sh` 经 hvigor 产出签名 HAP（`entry-default-signed.hap`，DevEco 生成的 `com.dudu.ydnote` 签名材料）。注入脚本新增 `CARD_LOGIN` 开关（默认 `true`，桌面行为不变；鸿蒙非窗口式设 `false` 跳过登录页精简）。④ **待验证**：真机部署与交互（签到/编辑器/下载）尚未在鸿蒙设备上验证。详见 [docs/harmony-porting.md](docs/harmony-porting.md)。
> - v6.5：**登记「设置面板」待办**——用户要求新增「设置」按钮与选项面板（开关类），本期先加「Markdown 预览锁定」开关（默认开，维持 v5.5 恒预览行为；关则恢复有道原生 MD 编辑模式）。已登记至「十一、待办」，未实现。
> - v6.4：**正式包名与双语应用名**——`identifier` 由占位 `com.local.ynote-wrapper` 改为 `com.dudu.ydnote`；`productName` 定为英文 `YDNote for Web`（默认/回退名），版本升到 `1.0.0`。中文名走 macOS 本地化而非硬编码：`src-tauri/locales/zh-Hans/InfoPlist.strings`（`CFBundleDisplayName = "有道云笔记 网页版"`、`CFBundleName = "有道云笔记"`）与 `locales/en/InfoPlist.strings`，经 `bundle.macOS.files` 映射到 `Contents/Resources/<lang>.lproj/InfoPlist.strings`，系统按 `AppleLanguages` 自动选择。Cargo 包名同步 `ydnote-for-web`（`[lib] name` 保持 `ynote_wrapper_lib` 不变，`main.rs` 无需改）。验证：系统语言 `zh-Hans-CN` 下 `mdls` 显示名为「有道云笔记 网页版」，`CFBundleIdentifier = com.dudu.ydnote`。⚠️ Bundle ID 至此定稿，后续不应再改（窗口位置/权限/UserDefaults/签名证书均按其索引）。
> - v6.3：**macOS 菜单栏常驻 + 关窗隐 Dock**——登录后关闭窗口不再退出应用：拦截 `WindowEvent::CloseRequested`（`api.prevent_close()`）→ 隐藏窗口 → `set_activation_policy(ActivationPolicy::Accessory)` 隐藏 Dock 图标；顶部菜单栏常驻模板图标（`tray-icon` 特性 + `icon_as_template(true)`，纯黑笔形 PNG 由系统按深浅色自动反色），左键点击唤回窗口（`show` + `unminimize` + `set_focus`）并切回 `Regular` 恢复 Dock，右键菜单含「显示主窗口 / 退出」（`app.exit(0)` 为唯一真正退出路径）。图标经 `include_bytes!` 编入二进制，无需放 Resources。非 macOS 平台不加 tray、不拦关窗，保持默认行为。验证：`lsappinfo` 显示关窗后 `type="UIElement"`（Dock 已隐藏、进程存活）。
> - v6.2：**应用图标**——为 `.app` 定制品牌图标：以登录页 logo 的官方 SVG path 为蓝本，用 Pillow 自写 SVG path 渲染器（支持 M/L/H/V/C/Z，4× 超采样降采样抗锯齿）绘制 1024×1024 母图——macOS Big Sur 风格 squircle 圆角蓝色底板（上浅下深渐变 `#749EFF→#4A78F2`，圆角 22.37%、四周留白 ~100/1024）+ 居中等比缩放的白色笔形；再用 `tauri icon` 生成全套尺寸（32/64/128/256/512、iOS、Android mipmap）及 `icon.icns`，`.app/Contents/Resources/ynote-wrapper.icns` 已替换为新图标（17:09 覆盖桌面）。
> - v6.1：**VIP 徽章修正 + 左下角「后退/刷新」按钮（展开态 + 紧凑态）**——① 用户反馈非 VIP 账号头像菜单显示 VIP 徽章：排查为 `buildBlock()` 里 VIP 徽章**写死在 HTML 中**，从未读取 `is_vip`；同时原解析 `!!d.is_vip` 会把字符串 `"0"` 误判为真。修法：新增 `parseIsVip()`（兼容 boolean/数字/字符串）+ `vipFromMeta()`（综合 `is_vip`/`is_svip`/`userType`，依据官方 bundle `vipInfo.is_vip = userType !== NORM`、`getUserType()` 0=普通/1=VIP/2=SVIP），徽章改为条件渲染。② 用户要求在左下角官方三个视图切换按钮旁加「后退/刷新」并风格一致：逆向官方 `app-view-toggle` 组件（容器 `.view-container`，按钮 `.btn-column` 24×24、inline-flex 居中、圆角 4px、hover `--fill-2`，图标 `view_1/2/3` 15×15），复用同一套 class 注入两个按钮（内联 SVG 15×15），展开态 `flex + justify-content:center + gap:6px` 使 5 个按钮等距居中。③ 紧凑态「看不见按钮」两次定位：先发现官方 footer `.sidebar-collapse-footer-view` 固定 `height:76px` 只够放 2 个按钮（改 `height:auto` + `min-height:76px`，分割线上移），真正根因是**展开态与紧凑态是两个独立的 `.view-container`**（分属 `.expand-layout` / `.collapse-layout`），`querySelector` 只取第一个导致紧凑态从未注入；改为遍历全部 `querySelectorAll('.view-container')`，紧凑态保留官方 `column-reverse` 竖排、`gap:4px`。用户确认「好了，没有问题，都正常了」。release .app 已覆盖桌面。
> - v6.0：**启动无闪现 + logo 无闪现 + logo 下移覆盖扫码页（定稿）**——① 启动闪现根因：窗口初始尺寸为 1280×800，`/web/` 301→`/signIn/` 前先按大窗口显示，再缩成登录卡片；修法：初始尺寸改为登录尺寸 `LOGIN_W×LOGIN_H`、`visible(false)`，兜底 show 延到 1500ms，`/web/` 分支延迟 400ms 且二次校验 URL 仍为 `/web/` 才放大，用户确认「窗口闪现消失了」。② logo 闪现根因：`setTimeout(init,3000)` 延迟注入；改为 `DOMContentLoaded`/立即 init + MutationObserver 同帧插入，签到 cstk/cookie 刷新延后 1500ms，logo 与白卡片同帧出现，用户确认「logo 闪现消失」。③ logo 定位反复试错：运行时测 A/B（行上端到 logo 下端 vs 卡片顶端到 logo 上端）、S/2 中心对齐、纯 CSS flex 居中等方案均因基准坐标混用/transform 累积/官方扫码覆盖层导致 logo 飞出或被截断；最终按用户思路定为**固定下移 45px**（`transform:translateY(45px)`，不测量、不累积）——手机号页 B 增大/A 减小，视觉和谐；切到扫码页时官方叠加的二维码层正好盖住下移后的 logo。用户确认「可以了，视觉上也很和谐」。release .app 已覆盖桌面。
> - v1：Electron 桌面主方案 + Android + HarmonyOS 独立壳。
> - v2：按用户决策改为 Tauri 主方案。
> - v3：整体退回 Electron（Tauri 不能嵌 Chromium，WebKit 系有兼容风险）。
> - v3.1：修正"Electron 不支持 HarmonyOS"的结论。社区存在 Electron-on-HarmonyOS 移植（harmonypc-electron，Electron 37），已有真机落地案例，可覆盖 HarmonyOS 2in1/平板。手机端仍需 ArkTS + ArkWeb。详见 [electron-on-harmonyos.md](docs/electron-on-harmonyos.md)。
> - v3.2：确认 Android 端不存在对等的 Electron 移植；系统 WebView 本身是 Chromium 系，Kotlin 裸写最可控。详见 [android-wrapper-options.md](docs/android-wrapper-options.md)。
> - v3.3：明确 **HarmonyOS 折叠屏手机按 phone 归类，走 ArkTS + ArkWeb**（JIT 权限仅平板/2in1 可用）。详见 [electron-on-harmonyos.md §4.5](docs/electron-on-harmonyos.md)。
> - v3.4：澄清「PC 级应用/体验」≠「Electron 运行时」——WPS 等在折叠屏的 PC 级体验来自 ArkTS 原生重写，非 Electron 移植；方案不变。记录 deveco-MCP 可用于核实 JIT 权限设备范围（当前会话未接入）。
> - v3.5：确认 **ArkWeb 基于 Chromium + CEF**（OpenHarmony 官方源码），五个端渲染内核全部为 Chromium。详见 [electron-on-harmonyos.md §0.5](docs/electron-on-harmonyos.md)。
> - v3.6：方向性修正——① 鸿蒙全设备统一 ArkWeb（系统提供、有 JIT、无需 ACL 权限），Electron-on-HarmonyOS 降为备选；② Windows 系统自带 WebView2（Chromium）。详见 [electron-on-harmonyos.md §0.5 推论一/二](docs/electron-on-harmonyos.md)。
> - v3.7：用户实测 **macOS Safari 可登录有道网页版**（官方本就支持 Safari），macOS WKWebView 壳改为**优先验证**方案，Electron 降为 macOS 备选；Electron 真正必要性收缩到 **Linux（及 macOS 备选）**。详见 [browser-requirements.md §4.5](docs/browser-requirements.md)。
> - v3.8：逆向 Mac 客户端（v8.2.41）**签到功能**——签到 UI 来自服务端、本地 asar 无签到代码；Electron 仅代理 `POST /yws/mapi/user`（method=`getSignStatus`/`checkin`）。
> - v3.9：**签到 API 动态验证成功**——用网页登录态 + 客户端参数集 POST `/yws/mapi/user`，`getSignStatus` 返回 `isSignIn:0/1`、`checkin` 返回 `success:1` 并奖励 2MB 空间。无需 Charles/客户端密钥，**全平台套壳通用**。详见 [checkin-reverse-engineering.md](docs/checkin-reverse-engineering.md)。
> - v4.0：**Tauri 2 重新评估**——签到刚需消失后 Tauri 升为强候选（一套代码覆盖桌面三端+Android+iOS、体积小）。纠正：Tauri 在 Linux 用 WebKitGTK（非 Chromium），"Linux 必须 Electron"前提松动。详见 [tauri-revisit.md](docs/tauri-revisit.md)。
> - v4.1：**路线收敛**——用户确认不做 iOS、不上架。推荐 **Tauri 2 统一桌面三端 + Android**（Electron 降为 Linux 回退）。无需商店审核；桌面仍需处理 Gatekeeper/SmartScreen。详见 [tauri-revisit.md §五](docs/tauri-revisit.md)。
> - v4.2：**鸿蒙路线修正**——用户提供 CSDN 实证：tauri-apps 官方存在 `feat/open-harmony` 分支（tauri/wry/tao 均已 GitHub API 核实），cc-switch 已成功移植到鸿蒙 PC 真机。Tauri 2 有望一套代码覆盖 **5 端**。详见 [tauri-revisit.md §六](docs/tauri-revisit.md)。
> - v4.3：**路线最终锁定**——用户拍板鸿蒙走 **路线 A（Tauri `feat/open-harmony` 分支）**，不做双轨验证。**Tauri 2 一套代码覆盖 5 端**（Windows/macOS/Linux/Android/HarmonyOS），Electron 完全退出主方案。回退预案：PoC 不可行再临时切原生 ArkWeb。详见 [tauri-revisit.md §五/六](docs/tauri-revisit.md)。
> - v4.4：**建立项目目录骨架**——按 5 端 Tauri 一套代码结构创建 `app/`（前端）、`src-tauri/`（Rust 后端，含 `capabilities/ohos.json` 与 OHOS 交叉编译占位）、`docs/poc/`、`scripts/`、`.github/workflows/`，并写入 package.json / tauri.conf.json / Cargo.toml 等占位配置。参考 cc-switch 鸿蒙项目真实结构。**仅结构，未实现功能**，JSON 校验通过。详见 [project-structure.md](docs/project-structure.md)。
> - v4.5：**Stage 0 macOS 桌面 PoC 成功**——Tauri 2.13.0 在 macOS 27.2.1/arm64 编译运行，WKWebView **顶层导航**加载 `https://note.youdao.com/web/`（注意：`/` 是官网营销页，`/web/` 才是网页版），登录态正常、笔记列表/编辑器可用。用 `WebviewWindowBuilder::initialization_script()` 注入脚本成功隐藏左上「开通会员」与左下「官网/客户端下载」（用户已确认）；纠正：`initializationScript` 非 tauri.conf.json 合法字段，须走 Rust API。详见 [poc/macos-desktop.md](docs/poc/macos-desktop.md)。
> - v4.6：**签到 + 空间状态集成成功**——网页版本身内置签到代码但被 `isElectron()=false` 门控隐藏（客户端有/网页版无的根因）。验证同源 `fetch('/yws/mapi/user?method=getSignStatus')` 返回 200 `{"isSignIn":0}`，无需客户端密钥/Rust。用 `inject/signin-panel.js` 实现签到 UI（用户名/VIP/已用总量/进度条/签到按钮），签到响应给奖励空间；空间数据被易盾 `df` 风控挡住，改用 hook XHR+fetch 捕获网页版自身 user meta 响应里的 q/u。详见 [poc/checkin-integration-plan.md](docs/poc/checkin-integration-plan.md)。
> - v4.7：**签到区块嵌入原生头像菜单**——初版独立浮层遮挡原生菜单（用户反馈）；中途用「宽高范围猜容器」误插到头像上方（用户反馈）；最终改为以「退出登录」可见判菜单展开、以「消息通知」（菜单第一项）为锚点 `insertBefore` 插到其前面，签到块与菜单项互为兄弟，稳定落在菜单内顶部。随菜单展开/收起动态重建。另适配深色主题（读可见菜单项文字亮度判断，覆盖浅色/深色/跟随系统）。用户已确认位置、状态、主题均正确。
> - v4.8：**账号信息悬浮层移植**——网页版「账号设置→账号信息」是跳转链接，官方客户端是悬浮层（又一处 isElectron 门控差异）。逆向组件数据源：空间/账号/密码来自 user meta hook，手机号来自 `/login/acc/auth?method=getTpInfo`。捕获阶段拦截点击阻止跳转，弹自建悬浮层（SVG 进度环 u/q + 账号/密码/绑定手机 + 主题适配）。后按用户反馈精简掉 VIP 卡片/推广链接/关闭按钮，只留账号信息+进度环+×；菜单「账号设置」改名「账号信息」并隐藏二级子项与 ▶ 箭头、保留图标。用户已确认全部效果。详见 [poc/checkin-integration-plan.md](docs/poc/checkin-integration-plan.md)。
> - v5.5：**强制 MD 文件恒为预览模式**——逆向 bundle 确认 MD 模式存 `localStorage["md_mode"]`（`"1"`=分屏编辑 `"2"`=所见即所得 `"3"`=预览），`resetEditorMode()` 每次打开 MD 时读它导致记住上次模式。在 `initialization_script` 最早期劫持 `Storage.prototype.getItem/setItem`，让 `md_mode` 恒为 `"3"`。用户已验证：切换模式后打开另一 MD 文件仍为预览。
> - v5.9：**登录页 logo + 标题 + 标准标题栏拖动（放弃 Overlay）**——用户要求：①删掉左上角三色按钮后的「有道云笔记」标题文字；②仿官方客户端，登录卡片顶部加「图标 + 有道云笔记」logo（图标取自原登录页 `.bg-logo` 前 4 个 path，`#5B89FE`，64×64）；③登录窗口顶部可拖动。logo/标题已注入成功（白卡片内 `injectLoginLogo()`）。拖动问题反复试错：Overlay + External 页面下 JS→IPC `start_dragging` 因 tao `performWindowDragWithEvent` 的 `NSApp.currentEvent=nil` 时序问题失效；全局 `NSWindow.setMovableByWindowBackground(true)` 能拖但抢走滑块验证码的 mousedown；动态开关（mouseenter 开启/离开关闭）受 IPC 延迟影响失效；原生 NSView 覆盖层方案导致白屏。最终按用户授权退到 **标准 Visible 标题栏**：系统原生负责拖动，滑块验证码/输入框全部正常，logo+文字保留；视觉取舍是红黄绿按钮回到传统标题栏位置。`LOGIN_H` macOS 从 780 改回 808（780 卡片 + 28 标题栏），去掉 `.transparent(true)` / `TitleBarStyle::Overlay` / `traffic_light_position` / objc2 依赖 / 自定义拖动条。用户确认「全部正常」。release .app 已覆盖桌面。
> - v5.8：**Overlay 标题栏 + 红黄绿按钮嵌入卡片，彻底解决标题栏贴合/闪现**——用户提出：标题栏不好解决就把红黄绿三按钮嵌到卡片左上角、删掉标题栏。查 Tauri 2.13 macOS 原生 API：`TitleBarStyle::Overlay`（标题栏透明悬浮，视觉上等于删除）+ `traffic_light_position(Logical(13,13))`（按钮叠在卡片左上角）+ `decorations(true)`。窗口尺寸 LOGIN_H 从 648 改为 620（Overlay 下内容区=全窗口，不再加标题栏 28px）。解决「标题栏/卡片间透明闪现」：早注入 CSS 提高特异性 `body .bd .login-main{margin-top:0 !important}` 覆盖官方 `.bd .login-main{margin-top:60px/30px !important}`。解决「启动延迟/尺寸跳变」：窗口 `visible(false)` 初始隐藏，`on_page_load(Finished)` 切好尺寸后 show，800ms 兜底定时器防不显示。用户确认：无标题栏、按钮在卡片左上角、无间隙、完全符合预期。详见 [self-login-feasibility.md](docs/self-login-feasibility.md)。
> - v5.7：**登录窗口贴合白卡片 + 第三方登录独立窗口**——用户要求登录页「只保留白色登录卡片」且标题栏贴合卡片。最终方案：① Rust `WebviewWindowBuilder::transparent(true)` + `macos-private-api` feature；② Rust `on_page_load` 监听页面加载完成，检测 `/signIn/` 时设窗口 451×648（卡片 451×620 + 标题栏）+ `set_resizable(false)` + center，检测 `/web/` 恢复 1280×800；③ 注入脚本 `tidyLoginPage()` 隐藏 `.bg/.hd/.ft`、body/html 透明 + `overflow:hidden` 消除滚动条（用户确认解决）、卡片 margin/padding 归零，**卡片内 DOM 一个不动，手机号/邮箱/二维码/第三方/注册全部功能保留**；④ 第三方登录走 `window.open(oauthUrl)`，用 Tauri 2 `on_new_window` 把授权页弹成独立 Tauri 窗口，`window_features(features)` 复用父窗口 WKWebView 配置（cookie 共享），用户确认能弹出。用户选择保留全部白卡片功能而非自写登录界面。详见 [self-login-feasibility.md](docs/self-login-feasibility.md)。
> - v5.6：**自写登录界面可行性调研**——用户要求登录页「只要中间白色登录卡片」，尝试隐藏 `.bg/.hd/.ft` + 透明窗口 + 动态缩窗均无法让标题栏贴合卡片（用户确认失败）。转向自写登录界面：逆向 `weblogin.js`/`message.js`/`pp_index_*.js` 结论——完全自研（绕开官方组件直连 URS 接口）**不现实**（`pVParam` 风控指纹 / 易盾 validate 绑定 / 明文接口随时切 SM4 `encParams`）；**混合方案可行**：保留官方 URS 组件做认证引擎（含滑块/指纹/加密），只替换可见界面 + 自己实现 YNOTE 桥接（`/login/acc/login` → `YNOTE_LOGIN` → `/yws/mapi/user` → `cross/first×3` → `cross/second`）。另发现账号密码独立路径 `NeteaseLogin`（隐藏 iframe 表单 POST `tp=urstoken` + MD5 密码 + `loginCallback.html` 回调），不经过 URS iframe。待用户确认落地范围。详见 [self-login-feasibility.md](docs/self-login-feasibility.md)。
> - v5.4：**删除「账号信息」项 + 消除隐藏元素闪现**——①用户要求移除头像菜单「账号信息」，删掉整套悬浮层/改名/点击拦截代码，改为整体隐藏该菜单项（二级子菜单随之消失）；②被隐藏的推广项（开通会员/官网/客户端下载/云协作/VIP图标）出现"出现→突然消失"闪烁，根因是旧逻辑 1.5s 轮询 + 靠节点标记 FLAG 早退，Angular 重建的新节点无标记要等下一轮才藏。修复：改用 MutationObserver + requestAnimationFrame 合帧（节点插入后 ≤16ms 内隐藏），去掉 FLAG 早退每轮重判，500ms 轮询兜底。用户已确认都正常。
> - v5.3：**消除签到块闪烁**——用户反馈签到块"一闪而过/突然出现消失"。根因两条：①`updateBlock()` 在菜单收起的动画过程中因 `findMenuInsertPoint()` 瞬时为 null 而 `remove()` 块，展开时再插入， remove/insert 抖动即闪烁；②主题检测读"消息通知"文字颜色，菜单动画中颜色跳变导致签名抖动触发无谓重建。修复：菜单收起时不再 remove 块（随菜单容器自然隐藏），主题改用网页稳定的 `.theme-dark`/`.theme-light` class 判断；保留幂等（签名+位置一致则不动 DOM）。另逆向确认网页版原生签到 DOM（`#checkin-btn` 等）在 web 端**根本未渲染**（MISSING，`isElectron` 门控连节点都不生成），"激活原生开关"路线不可行，注入块是唯一路径。用户已确认稳定。
> - v5.2：**隐藏紧凑型侧栏的 VIP 小图标**——展开型「开通会员」是文字（已隐藏），紧凑型变成 `<img class="vip-icon-collapse" src=".../vip/common-small.png">`（无文字无 `<use>`），三重匹配都漏掉。探测确认后加第 3 步：按 `img.vip-icon-collapse` / `img[src*="vip/common-small"]` 定位，向上找尺寸仍为图标项（12~70px）的最近祖先整体隐藏。用户已确认消失。
> - v5.1：**推广入口隐藏适配紧凑型侧栏**——用户切换紧凑型后，之前基于文本的隐藏失效（紧凑型只有图标无文字），云协作/官网/客户端下载又出现。探测确认紧凑型项为 `<a class="sidebar-collapse-content-item">`，含 `href`（`.../group/`、`?keyfrom=ydoc`、`/download.html`）与 `<use id>`（`#sidebar_cloudCollaboration` / `#sidebar_website` / `#sidebar_downloadClient`）。改为 **href + 图标 id + 文本三重匹配、纯 JS 遍历**（不用 CSS 属性选择器，兼容 WKWebView），展开型/紧凑型均命中。用户已确认两种模式都消失。
> - v5.0：**隐藏左侧「云协作」入口**——把 `云协作` 加入 `hidePromos()` 的 TARGETS，并把文本匹配改为去空白后精确匹配；隐藏整行（含云图标）。用户已确认消失。
> - v4.9：**Android 客户端「看广告领空间」逆向完成，暂不移植**——用 jadx 反编译官方 APK（7 dex / 18841 类），打通完整 5 步链路：①签到 `POST checkin` → ②签到响应 `space` 直接入账（无独立领取接口）→ ③弹窗提示看视频额外领 → ④穿山甲 SDK 播放激励视频 → ⑤回调 `onRewardArrived()` → `POST /yws/mapi/user?method=reward&businessType=ADVERT_VIDEO&businessCode=151` 再发一份空间。实测 web 同源 fetch：查询 `HTTP 200, rewarded=0`、领奖 `success=1, space=1048576`（1MB），**服务端不校验广告观看凭证**。用户担心跳过广告领奖被风控封号，**决定暂不移植**，代码维持现状；日后若要做得用"手动点击+知情提示"形态，不做静默自动领取。详见 [android-reward-ad-reverse.md](docs/android-reward-ad-reverse.md)。

---

## 一、结论

1. **Linux 用 Electron**：Linux 系统 WebView 是 WebKitGTK，无 Safari 背书、与 Chromium 差异较大，用 Electron 自带 Chromium 最稳。这是 Electron 目前**唯一确定的必选平台**。
2. **macOS 用 WKWebView 原生壳优先验证**：用户实测 Safari 可登录，且有道官方明确支持 Safari（WebKit 系）；macOS 用 WKWebView 高概率可行且无 100MB+ 体积负担。**Electron 保留为备选**（若 PoC 发现编辑器/上传下载在 WKWebView 下不可用）。详见 [browser-requirements.md §4.5](docs/browser-requirements.md)。
3. **Windows 可用原生壳 + WebView2**：系统自带 WebView2 Runtime（Chromium，Win11 内置、Win10 绝大多数已装），无需 Electron 自带内核。可选轻量原生壳（C# WinForms/WPF + WebView2）或仍用 Electron 省工程。**待定**，见阶段 0 权衡。
4. **HarmonyOS 全设备统一用 ArkTS + ArkWeb**：ArkWeb 即 Chromium（nweb），系统提供、自带 JIT，无需 ACL 权限。一套代码覆盖全部鸿蒙设备。Electron-on-HarmonyOS 降为备选。详见 [electron-on-harmonyos.md §0.5 推论一](docs/electron-on-harmonyos.md)。
5. **Android 用 Kotlin + WebView 原生壳**：Android System WebView 是 Chromium 系。详见 [android-wrapper-options.md](docs/android-wrapper-options.md)。
6. 最终形态：**“Linux Electron + macOS WKWebView（Electron 备选）+ Windows WebView2（待定）+ 鸿蒙全设备 ArkWeb + Android 原生壳”**。Electron 体积负担基本只在 Linux 体现。
7. **渲染内核不再要求全平台统一 Chromium**：用户实测证明官方支持的 WebKit（Safari）同样可用。全端 UA 均含 `applewebkit`，硬性门槛全过；差异仅在软性功能分支（Safari 分支禁用文件夹上传等），需 PoC 逐端验证。详见 [browser-requirements.md](docs/browser-requirements.md)。
7. 架构现实：
   - 桌面：Electron 支持 x86(ia32)/x64（三平台）与 arm64（Win/mac/Linux），不支持 arm 32 位。
   - Android：原生 WebView 完整覆盖 4 个 ABI（arm、arm64、x86、x64）。
   - HarmonyOS：arm64 为主；非 arm64 待确认。

> 决策依据汇总：
> - 浏览器要求调查（UA 含 `applewebkit`）：[browser-requirements.md](docs/browser-requirements.md)
> - Tauri 不能嵌入 Chromium：[embedded-chromium.md](docs/embedded-chromium.md)
> - 体积对比（Tauri 小 vs Electron 大）：见本文第七节。
> - HarmonyOS 第三方 Electron 方案：[electron-on-harmonyos.md](docs/electron-on-harmonyos.md)
> - Android 端间接实现方案：[android-wrapper-options.md](docs/android-wrapper-options.md)

---

## 二、Electron 方案的关键技术点

### 2.1 套壳方式
- `BrowserWindow` 直接加载 `https://note.youdao.com`。
- 本地资源：启动页/离线错误页/关于页（HTML），仅在加载失败或用户主动打开时显示。
- 单一主窗口即可；深链 `youdaonote://` 通过 `setAsDefaultProtocolClient` 注册。
- 不做 `window.ynote` 注入：网页 JS 中虽有该桥的检测代码，但 `isElectron()` 当前固定返回 `false`（已停用），注入无收益且增加风险。

### 2.2 核心能力映射

| 能力 | Electron 实现 |
|---|---|
| 域名白名单 | `webContents.on('will-navigate')` + `setWindowOpenHandler` 拦截，非白名单外链走 `shell.openExternal` |
| Cookie 持久化 | `session.defaultSession` 默认持久化到磁盘，重启免登录 |
| 下载 | `session.on('will-download')` 自定义保存路径/进度 |
| 返回/前进 | `webContents.goBack()/goForward()`，绑定 Alt+Left/Right |
| 系统托盘 | `Tray` + 菜单，关闭时最小化到托盘（可选） |
| 单实例 | `app.requestSingleInstanceLock()` |
| 自动更新 | `electron-updater`（需配置更新服务器） |
| 窗口状态 | `electron-store` 保存大小/位置 |
| 安全 | `contextIsolation: true`、`nodeIntegration: false`、关闭 `remote`、CSP |

### 2.3 关于 Chromium 一致性的再评估（v3.7 修正）
- 早先假设"必须用 Electron 自带 Chromium 才能完整支持有道"，已被两点证据推翻：
  1. 有道官方明确支持 **Safari（WebKit 系）**；用户实测 Safari 可登录（[browser-requirements.md §4.5](docs/browser-requirements.md)）。
  2. Windows WebView2、Android WebView、鸿蒙 ArkWeb 都是系统提供的 Chromium，本就无需 Electron 自带。
- 因此 Chromium 不再是全平台硬要求。Safari 分支的软性差异（禁用文件夹上传、改变下载方式）是**有道官方接受的行为**，非套壳缺陷；PoC 只需确认编辑器等核心路径可用。
- Electron 目前仅 **Linux 确定必选**（WebKitGTK 无 Safari 背书）；macOS/Windows 保留为备选或待定。
- 若仍选 Electron：代价是每个平台安装包 100~150 MB+，内存占用高；系统 WebView 安全补丁需随 Electron 版本升级。

---

## 三、平台与架构矩阵

| OS / 设备 | x86(32) | x64 | arm(32) | arm64 | 技术 |
|---|---|---|---|---|---|
| Windows | ✅ ia32 | ✅ | ❌ | ✅ | WebView2 原生壳（或 Electron，待定） |
| macOS | ❌ | ✅ Intel | ❌ | ✅ Apple Silicon | WKWebView 原生壳（Electron 备选） |
| Linux | ✅ ia32 | ✅ | ❌ | ✅ | Electron |
| Android | ✅ | ✅ | ✅ | ✅ | Kotlin + WebView |
| HarmonyOS 平板/2in1 | ❌ | 待确认 | ❌ | ✅ | ArkTS + ArkWeb |
| HarmonyOS 手机（含折叠屏） | ❌ | ❌ | ❌ | ✅ | ArkTS + ArkWeb |

说明：
- 用户要求“跨架构 Arm、Arm64、x86、x64”，Android 覆盖全部 4 个 ABI；桌面 Electron 覆盖 x86/x64/arm64（无 arm 32）。
- arm 32 桌面现代设备极少，Electron 不支持，不做。
- 鸿蒙全设备统一 ArkTS + ArkWeb（arm64）；Electron-on-HarmonyOS 降为备选。
- 鸿蒙非 arm64 是否有真实设备待确认；默认只做 arm64。
- Electron 各架构产物需用 `electron-builder` 配置；arm64 Linux 的 deb/AppImage 需在 arm64 环境或交叉构建验证「待验证」。

---

## 四、统一策略层（三端共用设计）

- **URL 白名单**：`note.youdao.com` 及必要子域；其他外链用系统浏览器打开（Electron `shell.openExternal` / Android `Intent` / HarmonyOS `Web` 外链处理）。
- **导航拦截**：Electron `will-navigate`、Android `WebViewClient.shouldOverrideUrlLoading`、HarmonyOS `Web` 路由拦截「待验证 API」。
- **Cookie 持久化**：Electron `session` 默认持久化；Android `CookieManager`；HarmonyOS `WebCookieManager`「待验证」。
- **下载处理**：Electron `will-download`、Android `DownloadListener`、HarmonyOS 下载委托「待验证」。
- **返回键**：Android/HarmonyOS 优先 WebView `goBack()`；桌面 Alt+Left/Right。
- **离线兜底**：本地 HTML 错误页，不伪装成有道官方页面。
- **UA**：默认各端 WebView UA；Electron 为 Chromium，符合官方推荐。

---

## 五、工程结构

```
YDNote/
├─ PLAN.md
├─ docs/
│  ├─ browser-requirements.md   # 有道网页浏览器要求调查
│  ├─ embedded-chromium.md      # Tauri 嵌 Chromium 调查（退回决策依据）
│  ├─ electron-on-harmonyos.md  # 鸿蒙 Electron 第三方方案调查
│  ├─ android-wrapper-options.md # Android Electron/间接实现方案调查
│  ├─ architecture.md
│  ├─ url-whitelist.md
│  ├─ testing.md
│  └─ release.md
├─ shared/
│  ├─ config/version.json       # 统一版本号
│  ├─ config/urls.json          # 白名单与深链
│  └─ assets/                   # 图标、离线页、启动图（SVG 源）
├─ apps/
│  ├─ desktop-electron/         # Electron（Linux 必选；macOS/Windows 备选）
│  │  └─ main/                  # 主进程 + preload + renderer
│  ├─ desktop-webview/          # 系统 WebView 轻量壳（macOS WKWebView / Windows WebView2，待定）
│  ├─ android/                  # Kotlin + WebView
│  └─ harmony/                  # 鸿蒙全设备 ArkTS + ArkWeb（一套覆盖手机/折叠屏/平板/2in1）
└─ scripts/                     # 版本同步、构建辅助脚本
```

技术栈：
- Linux：Electron + electron-builder；macOS/Windows：优先系统 WebView 轻量壳（Swift WKWebView / C# WebView2），Electron 为备选。
- Android：Kotlin + Android WebView。
- HarmonyOS：ArkTS + ArkUI Web（ArkWeb），一套覆盖全设备。
- 包管理器：pnpm。

---

## 六、构建与发布

- **桌面**：electron-builder 出 Windows NSIS/MSI、macOS DMG（签名公证）、Linux AppImage/deb/rpm；覆盖 x64/arm64（含 Windows x86 可选）。
- **Android**：Gradle 出 AAB/APK，四 ABI。
- **HarmonyOS**：DevEco Studio 出 `.hap/.app`。
- **CI**：GitHub Actions（桌面三平台 + Android），HarmonyOS 用 DevEco 云构建或本地 runner。
- **签名**：Apple Developer、Windows 代码签名、Android keystore、华为开发者证书需提前准备。

---

## 七、体积对比：系统 WebView vs Electron（v3.7 修正）

| | 系统 WebView 壳（Tauri/原生） | Electron |
|---|---|---|
| 浏览器引擎 | 系统提供（Chromium 或 WebKit） | 自带 Chromium |
| 典型安装包 | 几 MB ~ 十几 MB（最小 <600 KB） | 100~150 MB+ |
| 内存占用 | 低（共享系统 WebView） | 高（独立 Chromium 进程） |
| 更新 WebView 补丁 | 跟随系统 | 随 App 升级 Electron |
| 有道兼容性 | Safari(WebKit) 官方支持且实测可登录；Chromium 系全支持 | 最贴合 Chrome，但非必需 |

**取舍**：v3.7 后本项目**优先用系统 WebView**——用户实测 Safari 可登录、官方明确支持 WebKit，使"必须自带 Chromium"的前提不再成立。最终只有 Linux（WebKitGTK，无 Safari 背书）确定用 Electron，体积负担基本只落在 Linux 一个构建产物上；macOS/Windows/鸿蒙/Android 均用轻量系统 WebView 壳。这既省体积，又让安全补丁跟随系统。Tauri 已弃用（不能嵌 Chromium），但 Tauri 式"系统 WebView"思路以原生壳形式在本项目大部分端落地。

---

## 八、风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 有道网页在第三方 WebView 中拒绝登录/风控 | 项目根本不可行 | 阶段 0 优先验证；失败则停止或调整 |
| 跳过广告直接调领奖接口被风控封号 | 账号风险 | 已逆向并实测可行（`POST method=reward` 直接发 1MB，服务端不校验广告凭证），但无法排除服务端内部风控；用户决定**暂不移植**，保留结论在 [android-reward-ad-reverse.md](docs/android-reward-ad-reverse.md) |
| macOS WKWebView / Linux WebKitGTK 软性功能差异（Safari 分支禁用文件夹上传等） | 对应端部分功能降级 | Safari 是官方支持环境、实测可登录，差异可接受；PoC 验证编辑器/上传下载核心路径；macOS 若不可接受则回退 Electron |
| Android 厂商 WebView 碎片化 | 功能差异 | 真机矩阵测试（WebView 本身是 Chromium 系，差异小） |
| HarmonyOS ArkWeb 能力不足或有定制差异 | 全鸿蒙设备功能降级 | PoC 验证 Cookie/下载/深链/编辑器；若不可接受，平板/2in1 可回退 Electron-on-HarmonyOS（需 JIT 权限） |
| （备选）鸿蒙 ACL JIT 权限申请失败 | Electron-on-HarmonyOS 备选路线不可用 | 仅影响备选；主路线 ArkWeb 无需此权限 |
| 架构全覆盖成本高 | 工期增加 | 默认只做主流架构，32 位需用户确认 |
| 应用商店拒绝纯套壳 | 上架失败 | 增加原生补强或自分发 |
| 商标/品牌授权 | 法律风险 | 显著声明“非官方封装”，上线前咨询法务 |

---

## 九、实施路线图

### 阶段 0：PoC 验证（1~2 周）
- [ ] **Linux Electron** 最小工程：加载 `note.youdao.com` 并登录（Electron 唯一确定必选平台）。
- [ ] **macOS WKWebView** 轻量壳 PoC：登录 + 编辑器 + 上传下载 + AI 助手（Safari 实测可登录，验证嵌入组件是否一致）；不可接受则回退 Electron。
- [ ] **Windows WebView2** 轻量壳 PoC：加载 + 登录；与 Electron 权衡后定。
- [ ] HarmonyOS ArkWeb PoC（**主路线**，覆盖手机/折叠屏/平板/2in1）：加载、Cookie、深链、下载、编辑器核心路径。
- [ ] Android WebView PoC：四 ABI 编译、登录持久化、返回键、上传下载。
- [ ] （备选）申请 HarmonyOS ACL JIT 权限 + Electron-on-HarmonyOS PoC——仅当 ArkWeb 出现不可接受的定制差异时才启动。
- [ ] 验证深链 `youdaonote://` 能否唤起。
- [x] **签到功能（可选增强）**：已验证——网页登录态 + 客户端参数集 POST `/yws/mapi/user` 可成功查状态（`isSignIn`）并执行签到（`success:1`，奖励 2MB），无需 Electron 桥。实现时在各平台套壳注入签到按钮 + 定时查询即可，全平台通用。详见 [checkin-reverse-engineering.md](docs/checkin-reverse-engineering.md)。

### 阶段 1：桌面 MVP（2~3 周）
- Linux Electron（必选）：窗口、托盘、白名单、外链、下载、离线页、单实例、自动更新占位。
- macOS/Windows 按 PoC 结果选 WKWebView/WebView2 轻量壳或 Electron；x64/arm64 构建与签名。

### 阶段 2：Android MVP（2~3 周）
- 四 ABI 构建，返回键、上传下载、深色模式、深链。

### 阶段 3：HarmonyOS MVP（2~4 周）
- 一套 ArkTS + ArkWeb 壳覆盖手机/折叠屏/平板/2in1（响应式布局适配折叠态/大屏）。
- arm64 构建与签名、AppGallery 上架流程。
- （备选）若 ArkWeb PoC 发现不可接受的定制差异且 JIT 权限到位，平板/2in1 可另出 Electron-on-HarmonyOS HAP。

### 阶段 4：统一发布（1~2 周）
- 版本号同步、CI、图标、商店素材、隐私政策、测试矩阵。

---

## 十、需要你确认

1. 确认修正后的路线：**Linux Electron（必选）+ macOS WKWebView 优先/Electron 备选 + Windows WebView2 待定 + 鸿蒙全设备 ArkWeb 一套 + Android 原生壳**。
2. **macOS 是否接受 WKWebView 壳？** Safari 实测可登录、官方支持 WebKit，但文件夹上传等软性功能有降级；若要求与 Chrome 完全一致则用 Electron。
3. **Windows 用 Electron 还是轻量 WebView2 壳？** 系统自带 Chromium，两者渲染一致；Electron 省工程，WebView2 壳体积小——阶段 0 权衡后定。
4. 是否具备**中国大陆华为开发者账号**？（主路线 ArkWeb 不强制需要；仅备选 Electron-on-HarmonyOS 的 JIT 权限需要。）
5. 桌面 Windows x86(32 位) 是否要做？默认 x64/arm64 全做，x86 可选。
6. 是否需要 iOS？若需要，新增 Swift + WKWebView 壳。
7. 是否已有各平台签名账号/证书？商标/品牌是否有授权，或接受“非官方封装”声明？

确认后建议直接进入阶段 0 PoC：先交付 Linux Electron + macOS WKWebView + Windows WebView2 + 鸿蒙 ArkWeb + Android WebView 五个最小骨架 + 验证清单。

---

## 十一、待办（用户登记，待实现）

- [x] **第三方跳转网页不在 App 内加载，改拉起系统默认浏览器打开**（用户 2026-12-05 登记，桌面端已完成）。
      - 结果（桌面端）：主窗口注册 `on_navigation`（`src-tauri/src/lib.rs` `should_allow_navigation`）——白名单域后缀（有道 / 网易登录与验证码 / 第三方登录域，与 Android·鸿蒙一致）放行，其余 http(s) 链接用 `open::that` 拉起系统默认浏览器并阻止 App 内导航；非 http(s) 协议与第三方登录弹窗不拦截；`cargo test --lib` 3 个单测通过，真机点击站外链接待验证。
      - 背景：点击笔记/菜单中的站外链接（如官网、帮助、第三方内容）时，当前套壳 WebView 直接导航过去，导致 App 内显示非 note.youdao.com 页面。
      - 预期：拦截导航请求，若目标 URL 非 `note.youdao.com`（及必要同源接口/登录域），调用系统 `open` 拉起默认浏览器，App 内保持原页面不变。
      - 实现方向（Tauri 2）：Rust 侧 `on_navigation` 拦截 + `tauri-plugin-opener` / `open::that`；Android/HarmonyOS 侧对应 Intent/startAbility。
      - 注意：登录流程的 URS 域（`urswebzj.nosdn.127.net` 等）与同源 API 不得误拦截。

- [x] **将项目同步到 GitHub/gitee**（用户 2026-12-06 登记，已完成）。
      - 结果：已初始化 git 并推送 GitHub（`WaterFloat/YDNote-for-Web`），`.gitignore` 已补齐构建产物 / 签名材料 / 逆向文档忽略规则。
      - 背景：当前项目尚未初始化 git 仓库（无 `.git`），代码只在本机；需要建立本地版本库并同步到 GitHub/gitee 远程。
      - 预期：初始化 git、补齐 `.gitignore`、首次提交、在 GitHub/gitee 建仓并推送，源码纳入版本管理。
      - 实现方向：`git init` → `git add -A` → `git commit` → 远程建仓 → `git remote add origin` → `git push -u`；按需要分端分支/标签。
      - 注意：`.gitignore` 需先补（node_modules、target、dist、.DS_Store 等），避免构建产物与密钥入库；确认仓库可见性、许可证与品牌授权。

- [x] **增加设置按钮：入口 + 选项面板，先提供「Markdown 预览锁定」开关**（用户 2026-12-07 登记，已完成）。
      - 结果：侧栏回收站后注入设置入口，展开型与紧凑型侧栏均适配；面板可拖动，含「锁定 Markdown 预览模式」与「额外签到入口」两个开关（`5e8e807`、`c4b6875`）。
      - 背景：当前各端注入脚本（如 `md_mode` 恒为预览）是写死行为，用户无法自行开关；需要一个统一的设置入口。
      - 预期：App 内新增「设置」按钮（头像菜单或顶部入口），点击后进入设置面板，包含若干选项/开关；本期仅实现「Markdown 预览锁定」一个开关，默认开启（维持现有恒预览行为），关闭后恢复有道原生 MD 编辑模式。
      - 实现方向：Tauri `state` 或 `localStorage` 持久化开关值 + Rust 命令下发；`initialization_script` 按开关决定是否劫持 `md_mode`；UI 在 `inject/` 注入的 DOM 面板中实现，跟随深色主题。
      - 注意：设置面板为预留结构，后续选项（如推广块隐藏、签到增强）逐个追加，不一次性实现。

- [x] **Linux/Windows 端添加任务栏/菜单栏小图标（托盘）**（v6.16 已实现，待 Windows/Linux 真机验证）。
      - 实现：新增 `src-tauri/src/tray.rs` 统一桌面三端托盘逻辑，macOS 菜单栏模板图 + Accessory 隐 Dock 保持不变；Windows/Linux 登录后挂载彩色 32×32 品牌图，左键/菜单唤回窗口、菜单「显示主窗口/退出」、登录后关窗驻留托盘、未登录直接退出。
      - 验证：`cargo check`（host macOS）通过无告警；Linux 各 DE / Windows 通知区显示待真机确认。
      - 遗留：Linux 左键行为由 DE 决定（Tauri 不支持 `show_menu_on_left_click`），可能退化为左键弹菜单；GNOME 43+ 需 AppIndicator 扩展。

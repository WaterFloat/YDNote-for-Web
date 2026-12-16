# Linux 版开发记录（WebKitGTK / Tauri 2）

> 状态：**代码与打包/CI 配置就绪，Rust 编译检查通过；真机构建与交互待验证**。
> Linux 是 Tauri 2 原生支持的一等目标：系统 **WebKitGTK**（WebKit 系）承载 `https://note.youdao.com/web/`，
> 与 macOS / Windows 共用同一套 `src-tauri/` 工程与 `signin-panel.js` 注入脚本——
> **本期不需要改任何一行 Rust 代码**。

---

## 一、目标

把有道云笔记网页版封装为 Linux 原生窗口，复用已验证的全部增强能力：

- 原生窗口 + 登录页卡片式布局
- 签到 + 空间状态（嵌入头像菜单）
- 推广入口 / 账号项精简
- Markdown 默认预览
- 第三方登录独立窗口（OAuth）
- 无闪烁（启动 / 菜单 / 登录页）

不引入 Electron / 内嵌 Chromium，体积保持 MB 量级。

## 二、为什么 Linux 走 Tauri 2（WebKitGTK）而不是 Electron

PLAN 早期（v1~v3.7）曾判定「Linux 必须 Electron」，理由是 Linux 系统 WebView 是 WebKitGTK、
与 Chromium 差异大、且无 Safari 背书。该前提在 v4.0 后被推翻：

| 项 | 结论 | 依据 |
|---|---|---|
| 路线 | Tauri 2 统一桌面三端，Electron 退出主方案 | [PLAN.md](../PLAN.md) v4.0 / v4.1 / v4.3 |
| 渲染内核 | 系统 WebKitGTK（WebKit 系，与 macOS WKWebView 同源） | `wry` webkitgtk 后端 |
| 内核可行性 | WebKitGTK 与 Safari 同属 WebKit 系，而官方本就支持 Safari（用户实测可登录） | [browser-requirements.md](browser-requirements.md) §4.5 |
| 兼容风险 | 软性功能按浏览器分支降级（如 Safari 分支禁用文件夹上传），核心读写无差异 | [PLAN.md](../PLAN.md) 风险表 |
| 登录态持久化 | WebKitGTK `WebContext` 按应用标识持久化 Cookie，重启免登录 | Tauri 默认行为 |
| 注入脚本 | `initialization_script` 在 WebKitGTK 同样生效（文档创建前注入） | Tauri 2 API，本机源码核对 |

结论：**Linux 不需要 Electron**，与 macOS/Windows 一样走 Tauri 2 原生壳。

> 若真机 PoC 发现 WebKitGTK 下编辑器 / 上传下载不可用，回退预案才是 Electron（仅 Linux 一端受影响）。

## 三、本机（macOS 开发机）做了什么

以下改动已在 macOS 上完成，`cargo check`（host，aarch64-apple-darwin）通过。

### 3.1 打包配置（`src-tauri/tauri.conf.json`）

`bundle` 下新增 `linux` 段：

```jsonc
"linux": {
  "deb":      { "section": "network", "priority": "optional" },
  "appimage": { "bundleMediaFramework": false }
}
```

- **`deb.depends` 故意留空**：Tauri 打包时用 `dpkg-shlibdeps` 按二进制真实动态依赖自动生成。
  手写 depends 极易踩发行版命名差异（`webkit2gtk-4.0` vs `4.1`、`appindicator` vs `ayatana`），
  导致 `apt install` 报「依赖无法满足」。
- **`appimage.bundleMediaFramework = false`**：不把系统 Qt/Media 框架塞进 AppImage，产物更小。
- **rpm 不做**：本项目**不产出 rpm**。非 deb 系发行版（Fedora / Arch 等）用 AppImage 覆盖，
  少一个格式即少一条工具链与维护面（`rpmbuild`、rpm 元数据、发布渠道）。

> ⚠️ **`tauri.conf.json` 必须是无注释的严格 JSON**。`tauri-build` 用 `serde_json` 解析，
> 写入 `//` 注释会直接报 `unable to parse JSON Tauri config file ... because key must be a string`，
> 构建在 `build.rs` 阶段即失败（本机已实测踩到）。本文档里的 `jsonc` 仅作示例。

### 3.2 注入脚本平台感知（v6.7 已完成，Linux 直接受益）

桌面三端共用同一份 `src-tauri/inject/signin-panel.js`，签到参数按 UA 探测：
Linux 桌面 → `device_type=Linux`、`_platform=linux`、`_system=Linux`、`os=Linux`。
macOS / Android / HarmonyOS（UA 含 `Linux` 字样但被 `isAndroid` / `isHarmony` 排除）一律回退已验证的 Mac 参数。
**Linux 版无需再改注入脚本**。

### 3.3 打包脚本（`scripts/build-linux.sh`）

在 Linux 发行版（或与目标同架构的容器）里执行：

```bash
scripts/build-linux.sh                                    # 默认 x64 + deb,appimage
scripts/build-linux.sh -Arch arm64                        # arm64
scripts/build-linux.sh -Bundles appimage                        # 只出 AppImage
scripts/build-linux.sh -Bundles deb,appimage -Target aarch64-unknown-linux-gnu
scripts/build-linux.sh --skip-install                     # 跳过 pnpm install
```

脚本会先做 **系统依赖预检**（`pkg-config` 查 `webkit2gtk-4.1` / `gtk+-3.0` / `librsvg-2.0`），
缺失时直接给出 apt / dnf 安装命令并以非零码退出；随后
`pnpm install` → `tauri build --bundles <list> --target <triple>`（自动跑渲染层 `beforeBuildCommand`）。

### 3.4 Linux CI 构建（`.github/workflows/linux.yml`）

GitHub Actions `ubuntu-latest` 上编译 x86_64，一次产出 deb + AppImage：

| 步骤 | 内容 |
|---|---|
| 系统依赖 | `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2.0-common libssl-dev appstream` 等 |
| 工具链 | Node 22 + pnpm 10.12.3 + Rust stable + `Swatinem/rust-cache` |
| 构建 | `pnpm exec tauri build --bundles deb,appimage` |
| 产物 | `bundle/deb/*.deb`、`bundle/appimage/*.AppImage` → `actions/upload-artifact` |

构建前先用 `dpkg-deb --info` / `file` 校验产物，避免「CI 绿但包是坏的」。

**架构策略**：CI 只做 x86_64（runner 原生，最稳）。aarch64 需要交叉工具链
（`zig` / `cargo-zigbuild` 或 aarch64 runner），本地在 aarch64 机器/容器里跑 `build-linux.sh -Arch arm64`。

### 3.5 验证

- `cargo check`（host macOS）通过——同时校验 `tauri.conf.json` 与新增 `bundle.linux` 字段合法。
- **Linux 真机构建与交互待验证**（清单见 §六）。

## 四、Linux 特定考量

### 4.1 系统依赖与发行版门槛（硬约束）

本项目 `Cargo.lock` 锁定 `webkit2gtk` / `webkit2gtk-sys` **3.1.0**，`wry` 依赖声明为
`webkit2gtk = "3"` + `soup3`，即 **WebKitGTK 4.1（libsoup3 版）**。

| 发行版 | WebKitGTK 4.1 | 本项目可用 |
|---|---|---|
| Ubuntu 24.04+ / Debian 13+ / Fedora 40+ / Arch | ✅ | ✅ |
| Ubuntu 23.10 | ✅ | ✅ |
| Ubuntu 22.04 / Debian 12 | ❌（仅 4.0） | ❌ 无法构建，也运行不了产物 |
| Deepin / UOS（基于 Ubuntu/Debian） | 视基底版本 | 基底 ≥ 24.04 可用 |

**这是 Linux 版最重要的一条门槛**：老发行版用户需升级或等第三方 PPA 提供 4.1。

安装命令：

```bash
# Debian / Ubuntu / Deepin / UOS
sudo apt-get install -y --no-install-recommends build-essential curl wget file pkg-config \
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2.0-common libssl-dev appstream

# Fedora / RHEL
sudo dnf install -y gcc-c++ pkg-config wget file cmake \
  webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel \
  librsvg2-devel openssl-devel appstream-glib
```

> `libayatana-appindicator3-dev` 在部分发行版是 `libappindicator3-dev`（旧命名）；
> `tray-icon` 特性在 Linux 链接 appindicator（v6.16 起 Linux 也实际挂载托盘图标），故构建机仍需它。

### 4.2 渲染内核与签到参数

- 内核是 WebKit 系（与 macOS WKWebView 同源），官方支持 Safari ⇒ 登录与编辑器主路径风险低。
- UA 含 `Linux` ⇒ `YNOTE_PLATFORM` 走 Linux 分支，签到参数 `device_type=Linux` / `_platform=linux`。
  **参数未经真机验证**（沿用 v6.7 结论）：若服务端拒绝，可回退固定 Mac 参数。
- WebKitGTK 的 UA 不含 `Android` / `HarmonyOS`，不会误触发注入脚本的移动端回退分支。

### 4.3 窗口尺寸与标题栏

桌面端共用 `apply_window_layout`：登录页 `451×780`（`LOGIN_H` 非 macOS = 780，与登录卡片 CSS
`height:780px` 一致）、主界面 `1280×800`。`set_size` 在 tao 上设的是**客户区**尺寸，标题栏额外占位，
故 Linux 与 Windows 一样无需加标题栏高度（macOS 才 `+28`）。

⚠️ 待真机确认：GTK 客户端装饰（CSD）下 `gtk_window_resize` 是否包含标题栏——若客户端区实际小于 780，
登录卡片底部会被截；届时把 Linux 的 `LOGIN_H` 调大即可（改一处 `#[cfg]` 常量）。

### 4.4 第三方登录（OAuth 子窗口）

本机已核对 `wry 0.58.2` 源码（`src/webkitgtk/mod.rs`）：

- `on_new_window` 由 WebView **`create` 信号**驱动（`webview.connect_create(...)`）。
  返回 `NewWindowResponse::Create { webview }` 时，wry 把新建 webview 的 GTK 控件交给 WebKitGTK
  作为弹层内容；`Deny` 则忽略。
- WebKitGTK 侧传入的 `NewWindowFeatures { size: None, position: None, .. }` **为空**，
  所以 `features` 在 Linux 上不带尺寸——本项目的 OAuth 窗口尺寸由显式 `.inner_size(520.0, 640.0)` 给出，不受影响。
- 新窗口与主窗口同属一个默认 `WebContext` ⇒ **Cookie 共享**，授权后父页面可读到 `YNOTE_LOGIN`。

待真机确认：WebKitGTK 的 `create` 弹层与我们创建的 Tauri 窗口之间**是否出现多余空窗**
（WebKitGTK 会接管该 webview 控件的父级）。若出现，回退方案见 §七。

### 4.5 页面加载 / 标题 / 导航钩子（源码已核对，Linux 可用）

`wry 0.58.2` webkitgtk 后端：`on_page_load` ← `connect_load_changed`
（`Committed`→Started、`Finished`→Finished）；`document_title_changed` ← `connect_title_notify`；
`on_navigation` ← `connect_decide_policy(NavigationAction)`。
⇒ 窗口尺寸自动切换、OAuth 标题同步、以及 PLAN 待办里的「站外链接拉起系统浏览器」在 Linux 均可实现。

### 4.6 关窗行为 / 托盘

v6.16 起 Linux 也支持系统托盘图标（与 macOS 菜单栏图标行为对齐）：
- 登录后（稳定停在 `/web/`）挂载彩色 32×32 品牌图标；未登录不挂载。
- 点击图标 / 菜单「显示主窗口」唤回并聚焦窗口；「退出」真正退出。
- 登录后关窗 → 拦截关闭、隐藏窗口到托盘（应用继续运行）；未登录关窗 → 直接退出。

实现统一在 `src-tauri/src/tray.rs`（`#[cfg(desktop)]`）。Linux 托盘基于 `tray-icon` 的
appindicator 后端，构建/运行需 `libayatana-appindicator3-dev`（见 §4.1）。
注意：GNOME 43+ 默认无托盘扩展时需安装 AppIndicator 扩展；KDE / XFCE / deepin 等原生支持。
Linux 上左键行为由 DE 决定，可能退化为左键弹菜单（不影响「显示主窗口」菜单项可用）。

### 4.7 用户数据目录

`~/.local/share/com.dudu.ydnote/`（按 `identifier` 索引，遵循 XDG）。
登录 Cookie 持久化于此，清目录 = 退出登录。Web 数据目录与系统浏览器**不共享**，故需在应用内登录。

## 五、构建产物

| 命令 | 产物 | 说明 |
|---|---|---|
| `scripts/build-linux.sh`（Linux 本机，按 `-Arch`） | `bundle/<triple>/.../deb/*.deb`、`.../appimage/*.AppImage` | 按架构单包（x86_64 / aarch64 各一） |
| `.github/workflows/linux.yml`（CI，x86_64） | 同上（x86_64 一个 artifact） | 无需 Linux 机器，推送即构建 |
| `scripts/build-linux-multi.sh --build` | `bundle/multi/ydnote-for-web-multi_*_all.deb`、`YDNote-for-Web_*_multi.AppImage` | **混合架构包**（一个 deb + 一个 shell 壳 AppImage，各内嵌双架构二进制 + shell 启动器） |

**关于 rpm**：本项目明确**不产出 rpm**——非 deb 系发行版（Fedora / Arch 等）用 AppImage 覆盖。

### 5.1 混合架构包（一个包跑多架构）

**前提**：Linux 的 ELF 是单架构的，没有 macOS Universal（胖二进制）那种通用文件，也没有 Windows
式的 x86→ARM 模拟层，所以**一个原生二进制无法同时跑 x86_64 和 aarch64**。要实现「一个包跑多架构」，
唯一做法是 **架构无关的 shell 外壳 + 内嵌各架构可执行文件 + 运行时按 `uname -m` 选择**。

`scripts/build-linux-multi.sh`（组装器 `scripts/assemble-linux-multi.py`，纯 Python 标准库，可离线跑）。
做法参考本项目另一产品 SwordLegend 已跑通的 fat 包实现（shell 壳 + tar.gz 数据段）。

- **混合 deb**：`Architecture: all`。装 `/usr/bin/ydnote-for-web`（shell 启动器）+ `/usr/lib/ydnote-for-web/x86_64/ydnote-for-web` 与 `/usr/lib/ydnote-for-web/aarch64/ydnote-for-web`（两套原生二进制）。启动器按 `uname -m` 分支选对应二进制 `exec`。包名独立为 `ydnote-for-web-multi` 并 `Conflicts/Replaces: ydnote-for-web`（与按架构单包互斥，避免文件冲突）；`postinst`（刷新桌面/图标缓存）随包保留。
- **混合 AppImage**：包结构 = `[shell 脚本头部] + [tar.gz 数据段]`。头部由系统原生 `/bin/sh` 解析 → 任意架构都能跑；数据段内含 `bin/ydnote.x86_64` / `bin/ydnote.aarch64` + `bin/icon.png`（**各架构原始二进制**，直接取 Tauri 的 `release/ydnote-for-web`，无需 AppImage、无需 `unsquashfs`）。运行时按 `uname -m` 提取对应二进制到 `$XDG_CACHE_HOME/com.dudu.ydnote/<arch>/` 并 `exec`；**首次运行顺带安装 `.desktop` 桌面菜单项**（`Exec`/`Path`/`Icon` 指向缓存绝对路径），并支持 `--install` / `--uninstall`。头部用**构建期回填的定长 `DATA_OFFSET`**（20 位数字）+ `tail -c +$DATA_OFFSET` 定位数据段，比「标记行 + grep」更快且不扫描二进制。⚠️ **它**不是** FUSE 型标准 AppImage**（标准 AppImage 的 runtime 是单架构 ELF，无法跨架构）。
  > **为什么仍要提取一次？** `execve` 需要真实文件路径，shell 无法从压缩归档里直接 exec 子二进制，也无法自行 FUSE 挂载；所以「物化到缓存」这一步不可避免——优化点是**只物化一次**、之后直接运行。标准单架构 AppImage 同理（runtime 内部 FUSE 挂载或回退解到 `/tmp`），只是被 runtime 隐藏了。
- **构建**：`--build` 会先跑 `build-linux.sh -Arch x64` + `-Arch arm64`（需对应交叉工具链或同架构机器），再组装；也可先分别构建好再只组装。CI 只出 x86_64，故混合包需在本机（或同时具备 x64/arm64 的环境）组装。
- **验证**：组装器逻辑已在本机（macOS arm64）端到端自测通过——混合 deb 结构（`Architecture: all`、启动器、双架构二进制、保留 postinst/desktop）、混合 AppImage（`DATA_OFFSET` 指向 gzip 数据段、按 `uname -m` 选中 aarch64、物化到缓存并 `exec` 出正确架构、首次装 `.desktop`、二次走缓存、`--uninstall` 清缓存与菜单项）均已断言通过；真机 `dpkg -i` / 运行待验证。

**踩坑记录**（写 shell 壳时容易踩，均已处理）：

| 坑 | 现象 | 处理 |
|---|---|---|
| `DATA_OFFSET` 带前导零 | BSD `tail`（macOS）把 `+0000…3325` 当**八进制**解析，偏移错位；GNU `tail`（Linux）是十进制 | 壳内纯 POSIX 去前导零（`while [ "${DATA_OFFSET#0}" != "$DATA_OFFSET" ]; do …`），双平台一致 |
| `tail -c +N` 是 1-based | 回填 `payload_start` 会差 1 字节，tar 报 `Unrecognized archive format` | 回填 `payload_start + 1` |
| 在 macOS 上打 tar 产生 `._*` AppleDouble 垃圾 | 载荷混入 `._bin` 等无用条目 | 组装时过滤 `._*` / `.DS_Store` |
| `deb` 混合包的 `control.tar` 成员名 | dpkg 要求成员名为 `control`（`./control` 亦可）；写成 `DEBIAN/control` 会导致 dpkg 找不到 control | 组装器输出裸 `control` |

## 六、真机验证清单（Ubuntu 24.04 x64，Wayland + X11 各一次）

- [ ] 首次启动进入登录页（卡片居中、不闪大窗口、卡片无截断）
- [ ] 手机号 / 邮箱 / 扫码 / 第三方登录，登录后免重启；重启后仍保持登录（Cookie 持久化）
- [ ] 笔记列表 / 编辑器打开与编辑；`Markdown` 文件默认预览
- [ ] 右上角头像菜单：签到 + 空间状态（`getSignStatus` / `checkin` 返回正常，Linux 参数是否被服务端接受）
- [ ] 推广入口（开通会员 / 官网 / 客户端下载 / 云协作）与 VIP 图标隐藏（展开型 + 紧凑型）
- [ ] 第三方登录弹独立窗口，授权后回填登录态（**是否出现多余空窗**，见 §4.4）
- [ ] 左下角「后退 / 刷新」按钮
- [ ] 深浅色主题下菜单 / 签到块配色（跟随 `.theme-dark` / `.theme-light`）
- [ ] Wayland 与 X11 下窗口居中、缩放、拖动
- [ ] 高分辨率 / 缩放 125% / 150% 布局
- [ ] `.deb` 安装后桌面出现「YDNote for Web」入口，图标与名称正确
- [ ] `.AppImage` 在 Fedora（rpm 系）/ Arch 上可运行（首次可能需 chmod +x 或解除 AppArmor 限制）
- [ ] Wayland 下 AppImage 是否因 portal 受限（必要时给 AppImage 加 `chmod +x` 提示）
- [ ] 上传 / 下载附件（WebKit 软性功能分支是否影响文件夹上传）
- [ ] 清 `~/.local/share/com.dudu.ydnote` 后需重新登录
- [ ] **混合 deb**：`dpkg -i ydnote-for-web-multi_*_all.deb` 后 `/usr/bin/ydnote-for-web` 是 shell 启动器，x64 机器能启动（走 x86_64 二进制）；`Conflicts` 生效（装混合包后不能再装按架构单包，反之亦然）
- [ ] **混合 AppImage**：x64 机器运行 `YDNote-for-Web_*_multi.AppImage` 能启动（解出 x86_64 载荷），二次运行走缓存；aarch64 机器上选 aarch64 载荷
- [ ] **混合包在 aarch64**（树莓派 4/5、ARM 笔记本）上安装 / 运行

## 七、已知风险

| 风险 | 应对 |
|---|---|
| WebKitGTK 4.1 是硬门槛，老发行版（22.04 / Debian 12）不可用 | README / 本文档明示最低版本；发布时给出 Ubuntu 24.04 LTS 起步 |
| WebKit 系软性功能分支降级（文件夹上传等） | PoC 验证编辑器 / 上传下载核心路径；不可接受则回退 Electron（仅 Linux） |
| 签到 `device_type=Linux` 参数未验证，服务端可能拒绝 | 回落：固定 Mac 参数（已验证可用）；真机验证后再定 |
| OAuth 子窗口在 WebKitGTK `create` 弹层下可能多余空窗 | 若仅多一个空窗：可接受；若授权无法回填：改为 `Deny` + `tauri-plugin-opener` 走系统浏览器 |
| Wayland 下合成 / 拖拽与 X11 差异 | 真机双环境验证；必要时固定 GTK4 / XWayland 回退 |
| AppImage 在部分发行版被 AppArmor / 只读 `/tmp` 拦截 | 文档给出 `chmod +x` 与 `AppImageType=Extract` 提示 |
| 混合 AppImage 为自解压 shell（非 FUSE） | 无桌面集成（图标 / 菜单 / 文件关联），部分发行版需 `chmod +x` | 文档明示形态差异；需要桌面集成时改用按架构 AppImage 或 deb |
| 混合 deb `Architecture: all` 在个别旧 dpkg 上兼容性 | 极老系统 dpkg 可能拒绝 `all` 含二进制 | 面向 Ubuntu 24.04+ / Debian 13+，无此问题；如遇报错改用按架构包 |
| 未签名 deb/AppImage 触发发行版提示 | 个人发布不加签名；正式分发再考虑签名与 Flatpak 渠道 |

---

## 八、变更记录

- **v6.8**（2026-12-08）：Linux 版开发——① `tauri.conf.json` 新增 `bundle.linux`
  （`deb.section/priority` + `appimage.bundleMediaFramework=false`）；
  ② 新增 `scripts/build-linux.sh`（`-Arch` / `-Bundles` / `-Target`，含 pkg-config 依赖预检）；
  ③ 新增 `.github/workflows/linux.yml`（ubuntu-latest，deb + AppImage，构建后校验产物）；
  ④ 核对 `wry 0.58.2` webkitgtk 后端源码，确认 `on_new_window` / `on_page_load` / 导航钩子在 Linux 可用，
  并记录 WebKitGTK 4.1 硬门槛；⑤ `cargo check`（host macOS）通过；⑥ **混合架构包**（用户要求「一个
  deb/AppImage 跑多架构」）：新增 `scripts/build-linux-multi.sh` + `scripts/assemble-linux-multi.py`
  ——Linux 无通用二进制（ELF 单架构、无 x86→ARM 模拟），故用「架构无关 shell 启动器 + 内嵌双架构
  可执行文件 + `uname -m` 选择」：混合 deb（`Architecture: all`，`ydnote-for-web-multi`，`Conflicts/Replaces`
  按架构单包，保留 postinst）、混合 AppImage（自解压 shell + tar 载荷，非 FUSE）。组装器逻辑已本机
  端到端自测通过（arm64 主机选 aarch64 载荷、解出内容一致、二次运行走缓存）；⑦ 本记录。
  **本期无需改任何 Rust 代码**（`lib.rs` 的 Linux 分支在 v6.7 已就位）。
  状态：**代码/配置就绪，真机构建与交互待验证**。
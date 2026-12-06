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
├── scripts/                    构建/辅助脚本（待补）
└── .github/workflows/          CI/CD（待补）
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
| `src/lib.rs` | 共用入口（`mobile_entry_point` 宏 + Rust 创建窗口 + 注入脚本 + macOS 菜单栏常驻 `setup_tray()` / 关窗隐藏 `show_main_window()`） | **已实现** |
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
| `tauri-revisit.md` | Tauri 重评估、最终路线 |
| `project-structure.md` | 本文件 |
| `poc/macos-desktop.md` | Stage 0 macOS PoC（成功） |
| `poc/checkin-integration-plan.md` | 签到+空间集成（已实现） |
| `platforms/` | 各平台专项文档（待补） |

## 参考项目

鸿蒙 Tauri 官方分支移植实证（用于 OHOS PoC 参考）：
- 文章：https://blog.csdn.net/qq8864/article/details/163865027
- 源码：https://atomgit.com/qq8864/cc-switch-harmonyos
- 关键文件：`src-tauri/.cargo/config.toml`、`src-tauri/capabilities/ohos.json`、`src-tauri/gen/ohos/`

## 待补目录/文件（随 Stage 0 推进）

- `src-tauri/gen/ohos/`：由 Tauri OHOS CLI 生成的鸿蒙工程（PoC 时生成）。
- `app/src/api/`：签到请求的实际实现（fetch 或 IPC 封装）。
- `scripts/`：图标生成、OHOS 构建、签名辅助脚本。
- `.github/workflows/`：多平台 CI（可选）。

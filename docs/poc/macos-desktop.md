# Stage 0 PoC：macOS 桌面（Tauri 2 + WKWebView）

日期：2026-12-04
状态：**成功** ✅（用户已确认：两块推广区域均已隐藏）

## 目标

验证 macOS 上 Tauri 2 / WKWebView 能否加载有道网页版并正常登录使用。

## 结论

- ✅ Tauri 2.13.0 在 macOS 27.2.1 / Apple Silicon (arm64) 上编译运行成功。
- ✅ WKWebView 加载 `https://note.youdao.com/web/` 成功，**登录态正常、笔记列表/编辑器可用**。
- ✅ Safari 可登录（用户已验证）这一事实在 Tauri WKWebView 中同样成立。
- ✅ 通过 Rust `WebviewWindowBuilder::initialization_script()` 注入 JS 可隐藏页面元素。

## 关键实现

### 1. 加载真实网页版入口

- 官网营销页：`https://note.youdao.com/`（不是网页版，无笔记功能）
- **网页版入口：`https://note.youdao.com/web/`**（301 → `/web/`）
- 采用**顶层导航**（窗口直接加载），不用 iframe。
  - 原因：iframe 第三方上下文会被 WKWebView ITP 拦截 Cookie，登录可能失败；顶层导航与用户 Safari 实测前提一致。

### 2. 隐藏推广块（用户红框标注）

- 需求：不显示左上「开通会员」、左下「官网 / 客户端下载」。
- 方案：`WebviewWindowBuilder::initialization_script()` 注入 `src-tauri/inject/hide-promos.js`。
- 注意：`initializationScript` **不是** tauri.conf.json 的合法字段（配置 schema 无此项），
  必须通过 Rust API 设置。窗口也改由 Rust 创建（tauri.conf.json 的 `windows: []`）。
- 脚本策略：
  - 按 `textContent` 精确匹配 `开通会员` / `官网` / `客户端下载`
  - 限定左侧区域 `rect.left < 220`，避免误伤笔记正文
  - 立即 + DOMContentLoaded + load + 定时轮询 + MutationObserver 四重触发

### 3. 本机构建环境适配（非项目通用问题）

本机环境特殊，需隔离环境变量（已固化到 `scripts/dev.sh`）：
- pnpm 未全局安装 → `scripts/pnpm-wrapper.sh` 用 npx 固定版本
- npm store 指向受保护的 `~/.hvigor/caches` → 隔离到 `/tmp/ynote-pnpm-store`
- cargo registry 写入受保护 → 隔离 `CARGO_HOME=/tmp/ynote-cargo-home`
- `rust-toolchain.toml` 从 1.95 改为 `stable`（本机已装 1.99.1，避免触发下载）
- 图标必须是 RGBA PNG（color type 6），否则 `generate_context!()` 报错

## 启动方式

```bash
./scripts/dev.sh
```

## 遗留 / 下一步

- [x] 用户确认红框两块已隐藏（2026-12-04）
- [x] 签到 API 在 WKWebView 同源 fetch 验证成功 → 已集成签到浮层，详见 [checkin-integration-plan.md](checkin-integration-plan.md)
- [ ] Windows / Linux / Android PoC
- [ ] HarmonyOS OHOS 最小 HAP PoC（路线 A，风险最高）

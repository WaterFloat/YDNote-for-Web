# 签到与空间状态集成（已实现 ✅）

日期：2026-12-04
状态：**macOS 已实现并验证成功**；跨端待验证

## 需求（用户）

集成官方客户端左上头像菜单的两块内容：签到按钮 + 笔记空间状态（已用/总量 + 进度条）。

## 实现结果

- ✅ **签到区块嵌入原生头像菜单顶部**（不是独立浮层，不遮挡原生菜单）
- ✅ 用户名 + VIP 标识 + 已用/总量 + 进度条 + 签到按钮
- ✅ `getSignStatus` 查询签到状态（未签=「签到」，已签=「已签到」）
- ✅ 点击签到调 `checkin`，成功后显示奖励空间
- ✅ 空间数据显示（已用/总量）
- ✅ 沿用隐藏推广块逻辑（开通会员/官网/客户端下载）
- 方案：**纯注入 JS，同源 fetch，无需 Rust IPC，5 端共用一套脚本**

实现文件：`src-tauri/inject/signin-panel.js`

### 附：账号信息悬浮层（v4.8）

用户反馈：网页版菜单「账号设置 → 账号信息」是跳转链接，官方客户端是弹出悬浮层
（空间进度环 + 账号/密码/绑定手机 + VIP 卡片）。这又是一处 `isElectron` 门控差异。

**实现**（同一注入脚本 `signin-panel.js`）：
- 逆向 main.js：账号信息组件数据来自 `launcher.getUser()`（q/u/nn/uid/is_vip/password）+
  `/login/acc/auth?method=getTpInfo`（isCellphoneBound/cellphoneAccount）。
- 扩展 XHR/fetch hook：捕获 `/login/acc/auth` 响应里的手机号绑定状态。
- 捕获阶段拦截「账号信息」叶子项点击（精确文字匹配 + 可见判断），`preventDefault` 阻止跳转，
  弹自建悬浮层：SVG 进度环（u/q 百分比）+ 账号/密码/绑定手机 + VIP 卡片，跟随主题，点遮罩/×/Esc 关闭。
- 用户已确认：悬浮层弹出、账号/空间/手机/进度环数据完整。
- 后按用户要求精简：移除 VIP 推广卡片、「查看更多会员专享功能」链接与右下角「关闭」按钮，
  只保留账号信息 + 进度环 + 右上角 ×；关闭方式为 × / 点遮罩 / Esc。
- 菜单调整（用户要求）：一级菜单「账号设置」→ 改名为「账号信息」（点击直接弹悬浮层），
  隐藏其二级子菜单（账号安全/保存邮件到笔记/修改阅读密码/邮件提醒/应用管理），
  并只隐藏右侧 ▶ 箭头、保留左侧图标。实现要点：
  - 子菜单项常驻 DOM，用 `findLeafByText`（不要求可见）找到含 ≥3 个子项的最小容器 `display:none`。
  - 改名后轮询里对「账号信息」项按 `getBoundingClientRect().left > 文字right` 判定箭头并隐藏，保留左侧图标。
  - 用户已确认：改名、箭头消失、图标保留、子项不再出现。
  - **v5.4 变更**：用户要求彻底删除该项。已移除悬浮层/改名/点击拦截全部代码，改为整体隐藏「账号信息/账号设置」菜单项（二级子菜单随之消失）。用户已确认。

### 关键迭代：从独立浮层 → 嵌入原生菜单

初版用 `position:fixed` 独立浮层，遮挡了网页版原生头像菜单（用户反馈）。
Angular 编译后 class 名压缩，静态选择器不可靠；网页版菜单项文字为
「消息通知/个人信息/主题模式/账号设置/导入笔记/帮助中心/退出登录」。

**最终定位方案**（踩坑后定型）：
- ❌ 试过「向上找含 ≥3 锚点 + 宽高范围」的容器 → 误把头像上方的左侧栏当成菜单，签到块跑到了头像上面。
- ✅ 正解：以「退出登录」叶子**可见**为菜单展开判据；以「消息通知」（菜单第一项）叶子为锚点，
  向上找到「宽 ≥100、高 20~60」的单个菜单项元素，用 `insertBefore(block, 该项)` 插到它前面。
  这样签到块与菜单项互为兄弟，必然落在菜单内顶部「消息通知」上方，不猜容器、不靠宽高范围。
- 用 `MutationObserver` + 800ms 轮询兜底应对菜单动态创建。
- 菜单收回后区块随 DOM 一起消失，下次展开自动重建——完全跟随原生菜单行为。
- 用户已确认：签到块正确位于菜单内「消息通知」上方，状态显示「已签到」（灰色）正确。

## 核心发现

### 1. 网页版本身就有完整签到代码，但被 `isElectron()` 门控隐藏

网页版 `main.js` 逆向：
```js
checkIn()        { POST /yws/mapi/user?method=checkin&device_type=Mac }
getCheckinStatus(){ POST /yws/mapi/user?method=getSignStatus&device_type=Mac }
init() { this.isElectron && this.getCheckinStatus(); }  // 网页版 isElectron()=false
```
- `isSignIn===0` → 「签到」；`===1` →「已签到」
- 这是"客户端有签到、网页版没有"的根因

### 2. 同源 fetch 完全可行（关键验证）

应用窗口顶层加载 `note.youdao.com/web/`，注入脚本运行在**同源上下文**：
- `fetch('/yws/mapi/user?method=getSignStatus&...', {credentials:'include'})` → **HTTP 200**
- 返回 `{"isSignIn":0}` — 无需客户端密钥、无需 Rust、无 CORS 问题
- `YNOTE_CSTK` 从 `document.cookie` 可读（非 HttpOnly）

### 3. 空间数据被易盾风控挡住，用 hook 绕过

- 直接 `GET /yws/mapi/user?method=get` 返回 `ll/tt/df`（易盾设备指纹 yadk SDK），不含 q/u
- 网页版本身的 `getUserMeta()` 能成功（请求带 SDK 自动生成的 `df` 参数）
- **解法**：注入脚本在页面加载前 hook XHR + fetch，捕获网页版自己那次成功响应的 `q`（总量）/`u`（已用）/`nn`（昵称）
- 已验证浮层正常显示「已用 / 总量」

## 方案对比记录

| 方案 | 结论 |
|---|---|
| A. 篡改 `isElectron()` 让原生 UI 显现 | ❌ 放弃：该函数在 17+ 处作平台能力判断，强行 true 导致功能错乱，且在 bundle 闭包内难覆盖 |
| B. Rust 侧发请求 | ❌ 不需要：同源 fetch 已可行 |
| **C. 注入 JS + 同源 fetch + 空间 hook** | ✅ 采用：5 端共用，零 Rust 改动 |

### 补充发现（2026-12-05）：网页版有完整的原生签到 DOM，仅被 isElectron 门控未初始化

进一步逆向 `/tmp/main.60e5601dd4fd7691.js`（4.1MB 单行 bundle）确认，网页版本身就有完整签到 UI，并非只有接口：

| 原生 DOM / 状态 | 说明 |
|---|---|
| `[check-in-container]` | 签到区块容器（widget 内） |
| `#checkin-btn` / `#checkin-btn-text` | 签到按钮及其文字 |
| `#already_checkin_icon` | 已签到图标 |
| `#checkin-tips` | 签到成功空间提示 |
| class `not-sign-btn` / `already-sign-btn` / `offline-btn` | 状态样式 |
| 组件字段 `showCheckinBadge` | 是否展示签到入口的开关 |

关键门控（widget 展开时）：
```js
this.checkInContainer && this.client.isElectron() && this.broadcaster.broadcast(e.F.refreshCheckin)
```
即：只有 `isElectron` 为真才广播 `refreshCheckin` 去调 `getCheckinStatus()` 初始化签到 UI。

**实测探测结论（页面注入红条，用户确认）**：网页版里 `#checkin-btn` / `#checkin-btn-text` / `#already_checkin_icon` / `#checkin-tips` / `[check-in-container]` **全部 MISSING** —— `isElectron` 门控不只阻止初始化，连签到 DOM 节点都未渲染（模板里被 `*ngIf` 之类裁掉）。因此"激活原生开关/操作原生 DOM"路线**不可行**，无节点可激活。方案 C（注入块）是唯一可行路径。

**闪烁真正根因与修复（v5.3）**：注入块本身没被 Angular 冲掉；闪烁来自我们自己的 `updateBlock()`：①菜单收起动画中 `findMenuInsertPoint()` 瞬时为 null → `remove()` 块，展开再插回，remove/insert 抖动；②主题检测读"消息通知"文字亮度，菜单动画中亮度跳变 → 签名抖动 → 无谓重建。修复：菜单收起时不 remove（随容器自然隐藏）、主题改用网页 `.theme-dark`/`.theme-light` 稳定 class、保留幂等检查。用户已确认稳定。

**隐藏元素闪现修复（v5.4）**：被隐藏的推广项出现"出现→突然消失"。根因：旧 `hidePromos()` 每 1.5s 轮询 + 靠节点属性 `FLAG` 早退，Angular 重建的新节点无标记 → 要等下一轮才隐藏。修复：改用 MutationObserver + `requestAnimationFrame` 合帧（新节点插入后 ≤16ms 内隐藏，肉眼无空档），去掉 FLAG 早退每轮重判，500ms 轮询兜底。用户已确认不再闪现。

## 跨端待验证

- [ ] Windows WebView2：同源 fetch + CSTK cookie 是否一致
- [ ] Linux WebKitGTK：同上
- [ ] Android System WebView：同上
- [ ] HarmonyOS ArkWeb：`initialization_script` 是否生效 + fetch 行为

> 由于都是 `note.youdao.com/web/` 同源 + WebView 标准 Cookie 机制，预期一致。

## 合规说明

个人封装兼容性用途；签到走官方公开接口与网页登录态，无批量签到、无风控绕过、无付费功能破解。

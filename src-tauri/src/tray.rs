// 系统托盘 / 菜单栏图标（桌面三端共用）。
//
// 行为对齐 v6.3 macOS 菜单栏图标，并在 v6.17 扩展为「账号 / 空间 / 签到」菜单：
//   - 仅「已登录」状态挂载图标；未登录移除，避免留下无法找回的进程。
//   - macOS 左键 / 右键点击：统一弹出同一张透明无边框自定义面板（完整复刻头像菜单签到区块），
//     不再挂原生菜单，杜绝左右键两处实现各自维护导致信息不一致；
//     Windows / Linux：仍用原生菜单，菜单「显示主窗口」唤回窗口并置前。
//   - 账号 / 空间：由注入脚本通过 tray_state 命令推送，只更新自定义面板；
//     Windows / Linux 额外同步原生菜单文案。
//   - 签到 / 额外签到：面板按钮回到注入脚本执行，完成后推送新状态。
//   - 菜单「退出」：真正退出应用。
//   - 关闭窗口：拦截关闭 → 隐藏到托盘（已登录时），未登录直接退出。
//
// 平台差异：
//   - macOS：菜单栏图标，使用模板图（黑白自动适配深浅色），隐藏时切 Accessory 模式（Dock 消失）。
//   - Windows/Linux：任务栏通知区 / 系统托盘，使用彩色品牌图标（32×32），隐藏窗口即可。
//     不切 ActivationPolicy（Windows/Linux 没有这个概念）。
//   - Linux 的托盘菜单「设置后只能改内容、不能整体替换」，故菜单结构一次建好，
//     后续只用 set_text / set_checked / set_enabled 增量更新，不做整菜单重建。

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, WebviewUrl,
    WebviewWindowBuilder,
};
#[cfg(not(target_os = "macos"))]
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem};

pub const MAIN_TRAY_ID: &str = "main-tray";
pub const POPOVER_LABEL: &str = "tray-popover";
const POPOVER_EVENT: &str = "tray-popover-state";
const POPOVER_W: f64 = 240.0;
const POPOVER_H: f64 = 252.0;

/// 注入脚本通过 `tray_state` 命令推送的菜单状态（字段名与 JS 端 camelCase 对齐）。
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayState {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub vip: bool,
    #[serde(default)]
    pub used: u64,
    #[serde(default)]
    pub total: u64,
    #[serde(default)]
    pub signed: bool,
    #[serde(default)]
    pub signed_unknown: bool,
    #[serde(default)]
    pub rewarded: bool,
    #[serde(default)]
    pub reward_unknown: bool,
    #[serde(default)]
    pub extra: bool,
    #[serde(default)]
    pub msg: String,
}

/// 托盘菜单的运行时句柄，供 `tray_state` 命令增量更新。
pub struct TrayMenuState {
    #[cfg(not(target_os = "macos"))]
    pub menu: Mutex<Option<TrayMenu>>,
    pub state: Mutex<TrayState>,
}

impl Default for TrayMenuState {
    fn default() -> Self {
        Self {
            #[cfg(not(target_os = "macos"))]
            menu: Mutex::new(None),
            state: Mutex::new(TrayState::default()),
        }
    }
}

/// 一次建好的托盘菜单及其可变菜单项句柄。
#[cfg(not(target_os = "macos"))]
pub struct TrayMenu {
    pub menu: Menu<tauri::Wry>,
    pub account: MenuItem<tauri::Wry>,
    pub space: MenuItem<tauri::Wry>,
    pub checkin: CheckMenuItem<tauri::Wry>,
    pub reward: CheckMenuItem<tauri::Wry>,
}

/// 把窗口重新显示并置前（从托盘 / 菜单栏图标唤回）。
#[cfg(desktop)]
pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    // 恢复 Dock 图标（仅 macOS 有此概念）。
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
}

#[cfg(not(target_os = "macos"))]
fn fmt_gb(bytes: u64) -> String {
    if bytes == 0 {
        return "0 GB".to_string();
    }
    format!("{:.1} GB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
}

#[cfg(not(target_os = "macos"))]
fn account_text(st: &TrayState) -> String {
    let name = if st.name.is_empty() {
        "有道云笔记".to_string()
    } else {
        st.name.clone()
    };
    if st.vip {
        format!("{name}（VIP）")
    } else {
        name
    }
}

#[cfg(not(target_os = "macos"))]
fn space_text(st: &TrayState) -> String {
    format!("空间：{} / {}", fmt_gb(st.used), fmt_gb(st.total))
}

#[cfg(not(target_os = "macos"))]
fn checkin_text(st: &TrayState) -> String {
    if st.signed {
        "已签到".to_string()
    } else {
        "签到".to_string()
    }
}

#[cfg(not(target_os = "macos"))]
fn reward_text(st: &TrayState) -> String {
    if !st.extra {
        return "额外签到（设置中关闭）".to_string();
    }
    if st.rewarded {
        "今日已领取".to_string()
    } else {
        "额外签到 +1MB".to_string()
    }
}

/// 构建托盘菜单（结构一次建好，后续只做增量更新）。
#[cfg(all(desktop, not(target_os = "macos")))]
fn build_menu(app: &AppHandle<tauri::Wry>, st: &TrayState) -> tauri::Result<TrayMenu> {
    // 账号 / 空间为纯展示项，置为不可点击，避免用户误触无反应。
    let account = MenuItem::with_id(app, "account", account_text(st), false, None::<&str>)?;
    let space = MenuItem::with_id(app, "space", space_text(st), false, None::<&str>)?;
    let checkin = CheckMenuItem::with_id(
        app,
        "checkin",
        checkin_text(st),
        !st.signed_unknown,
        st.signed,
        None::<&str>,
    )?;
    // 额外签到项始终保留：Linux 托盘菜单设置后不能增删项，
    // 关闭时用「设置中关闭」文案 + 禁用表达，而不是整体重建菜单。
    let reward = CheckMenuItem::with_id(
        app,
        "reward",
        reward_text(st),
        st.extra && !st.reward_unknown && !st.rewarded,
        st.rewarded,
        None::<&str>,
    )?;

    let sep = PredefinedMenuItem::separator(app)?;
    let show_i = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

    let items: Vec<&dyn IsMenuItem<tauri::Wry>> =
        vec![&account, &space, &checkin, &reward, &sep, &show_i, &quit_i];
    let menu = Menu::with_items(app, &items)?;

    Ok(TrayMenu {
        menu,
        account,
        space,
        checkin,
        reward,
    })
}

/// 按最新状态增量更新菜单项文案 / 勾选 / 可用性。
#[cfg(not(target_os = "macos"))]
fn update_menu(tm: &TrayMenu, st: &TrayState) -> tauri::Result<()> {
    tm.account.set_text(account_text(st))?;
    tm.space.set_text(space_text(st))?;
    tm.checkin.set_text(checkin_text(st))?;
    tm.checkin.set_checked(st.signed)?;
    tm.checkin.set_enabled(!st.signed_unknown)?;
    tm.reward.set_text(reward_text(st))?;
    tm.reward.set_checked(st.rewarded)?;
    tm.reward.set_enabled(st.extra && !st.reward_unknown && !st.rewarded)?;
    Ok(())
}

/// 注入脚本推送菜单状态 → 更新托盘菜单。
#[tauri::command]
pub fn tray_state(app: AppHandle<tauri::Wry>, state: TrayState) {
    #[cfg(not(target_os = "macos"))]
    if let Ok(guard) = app.state::<TrayMenuState>().menu.lock() {
        if let Some(tm) = guard.as_ref() {
            if let Err(e) = update_menu(tm, &state) {
                eprintln!("[ydnote] 更新托盘菜单失败: {e}");
            }
        }
    }
    if let Ok(mut guard) = app.state::<TrayMenuState>().state.lock() {
        *guard = state.clone();
    }
    let _ = app.emit_to(POPOVER_LABEL, POPOVER_EVENT, state);
}

/// 面板首次加载 / 重新打开时主动取一次缓存状态。
#[tauri::command]
pub fn tray_get_state(app: AppHandle<tauri::Wry>) -> TrayState {
    app.state::<TrayMenuState>()
        .state
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default()
}

/// 面板主动向主窗口注入脚本取实时状态（头像菜单用的同一份数据）。
/// 主窗口是 external 页面，注入脚本里的 __TAURI_INTERNALS__.invoke 可能被
/// Tauri 拦截，tray_state 推不过来。这里由 Rust 用 eval_with_callback 直达
/// 主窗口读回 JS 状态，再更新缓存/菜单并 emit 给面板，不依赖页面侧 IPC。
#[tauri::command]
pub fn tray_fetch_state(app: AppHandle<tauri::Wry>) {
    let Some(w) = app.get_webview_window("main") else { return };
    // 显式 JSON.stringify：WKWebView 会把结果再序列化成 JSON 字符串，
    // 回包形如 "\"{...}\""，由 parse_snapshot 兼容处理。
    let js = "try{JSON.stringify(window.__ynoteTray&&window.__ynoteTray.snapshot&&window.__ynoteTray.snapshot())||'null'}catch(e){'null'}";
    let app2 = app.clone();
    let _ = w.eval_with_callback(js, move |result| {
        let Some(st) = parse_snapshot(&result) else { return };
        #[cfg(not(target_os = "macos"))]
        if let Ok(guard) = app2.state::<TrayMenuState>().menu.lock() {
            if let Some(tm) = guard.as_ref() { let _ = update_menu(tm, &st); }
        }
        if let Ok(mut guard) = app2.state::<TrayMenuState>().state.lock() { *guard = st.clone(); }
        let _ = app2.emit_to(POPOVER_LABEL, POPOVER_EVENT, st);
    });
}

/// 解析主窗口 snapshot 返回值。
/// macOS WKWebView 会把对象结果序列化成 JSON 字符串传回，字段本身可能被再次
/// 编码（形如 "\"{...}\""），这里两种形态都兼容。
fn parse_snapshot(raw: &str) -> Option<TrayState> {
    let t = raw.trim();
    if t.is_empty() || t == "null" || t == "undefined" {
        return None;
    }
    if let Ok(st) = serde_json::from_str::<TrayState>(t) {
        return Some(st);
    }
    if let Ok(inner) = serde_json::from_str::<String>(t) {
        if let Ok(st) = serde_json::from_str::<TrayState>(&inner) {
            return Some(st);
        }
    }
    None
}

/// 面板里的「签到 / 额外签到 / 显示主窗口 / 退出」。
#[tauri::command]
pub fn tray_do_checkin(app: AppHandle<tauri::Wry>) {
    eval_tray_action(&app, "checkin");
}

#[tauri::command]
pub fn tray_do_reward(app: AppHandle<tauri::Wry>) {
    eval_tray_action(&app, "reward");
}

#[tauri::command]
pub fn tray_show_main(app: AppHandle<tauri::Wry>) {
    hide_popover(&app);
    show_main_window(&app);
}

#[tauri::command]
pub fn tray_hide_popover(app: AppHandle<tauri::Wry>) {
    hide_popover(&app);
}

/// 面板内容（额外签到提示等）可变，按网页测得高度调整窗口。
#[tauri::command]
pub fn tray_resize_popover(app: AppHandle<tauri::Wry>, height: f64) {
    if let Some(w) = app.get_webview_window(POPOVER_LABEL) {
        let _ = w.set_size(Size::Logical(LogicalSize::new(
            POPOVER_W,
            height.clamp(120.0, 360.0),
        )));
    }
}

#[tauri::command]
pub fn tray_quit(app: AppHandle<tauri::Wry>) {
    app.exit(0);
}

/// 面板定位：托盘 rect 是物理像素，窗口位置用逻辑点，需按显示器缩放换算。
fn place_popover(app: &AppHandle<tauri::Wry>, rect: &tauri::Rect) {
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    let p = rect.position.to_logical::<f64>(scale);
    let size = rect.size.to_logical::<f64>(scale);
    let x = p.x + size.width / 2.0 - POPOVER_W / 2.0;
    let y = p.y + size.height + 4.0;
    if let Some(w) = app.get_webview_window(POPOVER_LABEL) {
        let _ = w.set_position(Position::Logical(LogicalPosition::new(x, y)));
    }
}

/// 显示 / 隐藏自定义托盘面板（macOS 左键点击图标）。
fn toggle_popover(app: &AppHandle<tauri::Wry>, rect: Option<&tauri::Rect>) {
    let Some(rect) = rect else { return };
    if let Some(w) = app.get_webview_window(POPOVER_LABEL) {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
            return;
        }
        place_popover(app, rect);
        // 复用已有面板时重新拉一次最新状态（面板不会因显示而重新加载页面）。
        let _ = w.eval("window.__refresh&&window.__refresh()");
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }

    let st = tray_get_state(app.clone());
    match WebviewWindowBuilder::new(
        app,
        POPOVER_LABEL,
        WebviewUrl::App("tray-popover.html".into()),
    )
    .title("")
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .inner_size(POPOVER_W, POPOVER_H)
    .initialization_script(format!(
        r#"window.__YNOTE_TRAY_STATE__={};"#,
        serde_json::to_string(&st).unwrap_or_else(|_| "null".to_string())
    ))
    .build()
    {
        Ok(w) => {
            place_popover(app, rect);
            let _ = w.show();
            let _ = w.set_focus();
        }
        Err(e) => eprintln!("[ydnote] 创建托盘面板失败: {e}"),
    }
}

fn hide_popover(app: &AppHandle<tauri::Wry>) {
    if let Some(w) = app.get_webview_window(POPOVER_LABEL) {
        let _ = w.hide();
    }
}

/// 在主窗口执行注入脚本暴露的托盘桥方法（push / checkin / reward）。
#[cfg(desktop)]
fn eval_tray_action(app: &AppHandle<tauri::Wry>, action: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval(format!(
            "try{{window.__ynoteTray&&window.__ynoteTray.{0}()}}catch(e){{}}",
            action
        ));
    }
}

/// 构建托盘图标。
#[cfg(desktop)]
fn setup_tray(app: &AppHandle<tauri::Wry>) -> tauri::Result<()> {
    #[cfg(not(target_os = "macos"))]
    let tm = build_menu(app, &TrayState::default())?;

    // 图标：macOS 用模板图（icon_templated，系统自动深浅色反色）；
    // Windows/Linux 用普通彩色品牌图（32×32）。
    #[cfg(target_os = "macos")]
    let builder = TrayIconBuilder::with_id(MAIN_TRAY_ID)
        .icon_templated(tauri::image::Image::from_bytes(include_bytes!(
            "../icons/trayTemplate@2x.png"
        ))?);
    #[cfg(not(target_os = "macos"))]
    let builder = TrayIconBuilder::with_id(MAIN_TRAY_ID)
        .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?);

    // macOS 左右键统一弹出同一张自定义卡片（原生菜单无法复刻进度条 / 大按钮），
    // 不再挂原生菜单：两处实现合一，以后改样式/信息只改 tray-popover.html 一处。
    #[cfg(target_os = "macos")]
    let builder = builder.on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left | MouseButton::Right,
            button_state: MouseButtonState::Down,
            rect,
            ..
        } = event
        {
            toggle_popover(tray.app_handle(), Some(&rect));
        }
    });

    #[cfg(not(target_os = "macos"))]
    let builder = builder
        .menu(&tm.menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            "checkin" => eval_tray_action(app, "checkin"),
            "reward" => eval_tray_action(app, "reward"),
            _ => {}
        });

    let _tray = builder.build(app)?;

    #[cfg(not(target_os = "macos"))]
    if let Ok(mut guard) = app.state::<TrayMenuState>().menu.lock() {
        *guard = Some(tm);
    }
    Ok(())
}

/// 按当前登录状态同步托盘图标：仅登录状态显示，未登录移除。
/// 移除图标时若窗口此前被隐藏，必须唤回，避免「窗口不可见且无托盘入口」的死角。
#[cfg(desktop)]
pub fn sync_tray_for_login(app: &AppHandle, logged_in: bool) {
    let has_tray = app.tray_by_id(MAIN_TRAY_ID).is_some();
    if logged_in {
        if !has_tray {
            if let Err(e) = setup_tray(app) {
                eprintln!("[ydnote] 创建托盘图标失败: {e}");
            }
        }
    } else if has_tray {
        let _ = app.remove_tray_by_id(MAIN_TRAY_ID);
        show_main_window(app);
    }
}

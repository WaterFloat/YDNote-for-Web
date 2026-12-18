// 系统托盘 / 菜单栏图标（桌面三端共用）。
//
// 行为对齐 v6.3 macOS 菜单栏图标，并在 v6.17 扩展为「账号 / 空间 / 签到」菜单：
//   - 仅「已登录」状态挂载图标；未登录移除，避免留下无法找回的进程。
//   - 左键点击 / 右键点击：唤出菜单；菜单「显示主窗口」唤回窗口并置前。
//   - 菜单「账号 / 空间」：展示登录账号与空间用量，由注入脚本通过 tray_state 命令推送。
//   - 菜单「签到 / 额外签到」：直接在菜单里完成签到，样式与能力对齐头像菜单内的签到区块。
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

use serde::Deserialize;
use tauri::{
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager,
};

pub const MAIN_TRAY_ID: &str = "main-tray";

/// 注入脚本通过 `tray_state` 命令推送的菜单状态（字段名与 JS 端 camelCase 对齐）。
#[derive(Debug, Clone, Default, Deserialize)]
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
}

/// 托盘菜单的运行时句柄，供 `tray_state` 命令增量更新。
pub struct TrayMenuState {
    pub menu: Mutex<Option<TrayMenu>>,
}

impl Default for TrayMenuState {
    fn default() -> Self {
        Self {
            menu: Mutex::new(None),
        }
    }
}

/// 一次建好的托盘菜单及其可变菜单项句柄。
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

fn fmt_gb(bytes: u64) -> String {
    if bytes == 0 {
        return "0 GB".to_string();
    }
    format!("{:.1} GB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
}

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

fn space_text(st: &TrayState) -> String {
    format!("空间：{} / {}", fmt_gb(st.used), fmt_gb(st.total))
}

fn checkin_text(st: &TrayState) -> String {
    if st.signed {
        "已签到".to_string()
    } else {
        "签到".to_string()
    }
}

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
#[cfg(desktop)]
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
    if let Ok(guard) = app.state::<TrayMenuState>().menu.lock() {
        if let Some(tm) = guard.as_ref() {
            if let Err(e) = update_menu(tm, &state) {
                eprintln!("[ydnote] 更新托盘菜单失败: {e}");
            }
        }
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

    let builder = builder
        .menu(&tm.menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            // 菜单里直接签到 / 额外签到：回到注入脚本执行，完成后脚本会再推状态。
            "checkin" => eval_tray_action(app, "checkin"),
            "reward" => eval_tray_action(app, "reward"),
            _ => {}
        });

    let _tray = builder.build(app)?;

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

// 系统托盘 / 菜单栏图标（桌面三端共用）。
//
// 行为对齐 v6.3 macOS 菜单栏图标：
//   - 仅「已登录」状态挂载图标；未登录移除，避免留下无法找回的进程。
//   - 左键点击 / 菜单「显示主窗口」：唤回窗口并置前。
//   - 菜单「退出」：真正退出应用。
//   - 关闭窗口：拦截关闭 → 隐藏到托盘（已登录时），未登录直接退出。
//
// 平台差异：
//   - macOS：菜单栏图标，使用模板图（黑白自动适配深浅色），隐藏时切 Accessory 模式（Dock 消失）。
//   - Windows/Linux：任务栏通知区 / 系统托盘，使用彩色品牌图标（32×32），隐藏窗口即可。
//     不切 ActivationPolicy（Windows/Linux 没有这个概念）。

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

pub const MAIN_TRAY_ID: &str = "main-tray";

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

/// 构建托盘图标。
#[cfg(desktop)]
fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_i = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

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
        .menu(&menu)
        // 左键点击直接唤回窗口，不弹菜单（菜单仍可右键打开）。
        // 注：Linux 不支持该属性（左键行为由 DE 决定），最多退化为左键弹菜单。
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    #[cfg(target_os = "macos")]
    let builder = builder.title("YDNote for Web");

    let _tray = builder.build(app)?;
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

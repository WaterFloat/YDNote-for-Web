// Tauri 应用入口（桌面 + 移动 + 鸿蒙共用）。
// 鸿蒙路线 A：通过 mobile_entry_point 宏生成 .so，由 ArkWeb 加载。

use tauri::{utils::config::WebviewUrl, webview::WebviewWindowBuilder};
// Manager 提供 WebviewWindow::app_handle()，桌面端托盘同步与关闭回调都要用。
#[cfg(desktop)]
use tauri::Manager;
// 桌面端托盘模块（macOS 菜单栏 + Windows/Linux 任务栏/系统托盘）。
#[cfg(desktop)]
mod tray;
#[cfg(desktop)]
use tray::sync_tray_for_login;

const YOUDAO_URL: &str = "https://note.youdao.com/web/";

/// 根据 window 当前 URL 应用对应窗口布局，然后 show。
/// 登录页立即切卡片尺寸；主界面（/web/）延迟 400ms 再确认——
/// 因为未登录时 /web/ 会 301 跳到 /signIn/，若立即按 /web/ 切大窗口会闪一下 1280×800。
/// 延迟后若 URL 仍是 /web/（已登录会话）才切大窗口；期间跳到 signIn 则不切。
#[cfg(desktop)]
fn apply_window_layout(window: tauri::WebviewWindow) {
    let url = match window.url() {
        Ok(u) => u.to_string(),
        Err(_) => return,
    };
    if is_signin_url(&url) {
        let _ = window.set_title("");
        let _ = window.set_resizable(false);
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(LOGIN_W, LOGIN_H)));
        let _ = window.center();
        let _ = window.show();
        // 未登录：不显示托盘/菜单栏图标（若此前已登录则移除）。
        sync_tray_for_login(window.app_handle(), false);
    } else if is_main_url(&url) {
        let w = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            let w2 = w.clone();
            let _ = w.run_on_main_thread(move || {
                let still_logged_in = w2
                    .url()
                    .map(|u| is_logged_in_url(&u.to_string()))
                    .unwrap_or(false);
                if still_logged_in {
                    let _ = w2.set_resizable(true);
                    let _ = w2.set_size(tauri::Size::Logical(tauri::LogicalSize::new(MAIN_W, MAIN_H)));
                    let _ = w2.center();
                    let _ = w2.show();
                    // 已登录（稳定停在 /web/）：显示托盘/菜单栏图标。
                    sync_tray_for_login(w2.app_handle(), true);
                }
            });
        });
    }
}

// 注入脚本：签到+空间状态（嵌入原生头像菜单）+ 隐藏推广块 + 登录页精简
const SIGNIN_PANEL_JS: &str = include_str!("../inject/signin-panel.js");

// ===== 系统托盘 / 菜单栏常驻 =====
// 统一在 src/tray.rs：登录后挂载图标（macOS 菜单栏模板图 / Windows·Linux 彩色任务栏图），
// 左键或菜单唤回窗口、右键菜单「显示主窗口 / 退出」，关窗驻留托盘；未登录移除图标。

// 登录窗口尺寸：白卡片 CSS 为 451×620，注入顶部 logo 后增高到 780。
// macOS 用标准 Visible 标题栏（系统原生拖动，不破坏滑块验证码），
// 因此窗口高 = 卡片高 780 + 标题栏约 28pt = 808。
#[cfg(desktop)]
const LOGIN_W: f64 = 451.0;
#[cfg(target_os = "macos")]
const LOGIN_H: f64 = 808.0;
#[cfg(all(desktop, not(target_os = "macos")))]
const LOGIN_H: f64 = 780.0;
#[cfg(desktop)]
const MAIN_W: f64 = 1280.0;
#[cfg(desktop)]
const MAIN_H: f64 = 800.0;

/// 是否处于登录页（未登录/扫码/手机号/邮箱页）。
#[cfg(desktop)]
fn is_signin_url(url: &str) -> bool {
    url.contains("/signIn/") || url.contains("/signIn?") || url.ends_with("/signIn")
}

/// 是否处于已登录后的主界面。
#[cfg(desktop)]
fn is_main_url(url: &str) -> bool {
    url.contains("note.youdao.com/web")
}

/// URL 是否代表登录状态（未登录时 /web/ 会 301 到 /signIn/，
/// 只有稳定停在 /web/ 才算真正登录）。
#[cfg(desktop)]
fn is_logged_in_url(url: &str) -> bool {
    !is_signin_url(url) && is_main_url(url)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // 桌面端：创建加载有道网页的窗口，并注入隐藏推广块的脚本。
            #[cfg(desktop)]
            {
                let url: WebviewUrl = WebviewUrl::External(YOUDAO_URL.parse().unwrap());
                let app_handle = app.handle().clone();
                let win_counter = std::sync::atomic::AtomicU32::new(0);
                let mut builder = WebviewWindowBuilder::new(app, "main", url)
                    .title("")
                    // 初始尺寸直接用登录卡片尺寸：未登录是绝大多数启动场景，
                    // 避免「先 1280×800 大窗口 → 再缩成 451×808 卡片」的闪现。
                    // 已登录会话由 on_page_load(Finished) 再放大到主界面尺寸。
                    .inner_size(LOGIN_W, LOGIN_H)
                    .min_inner_size(400.0, 400.0)
                    // 初始隐藏：等 on_page_load 按目标页切好尺寸后再显示。
                    .visible(false)
                    .initialization_script(SIGNIN_PANEL_JS);

                // macOS：用标准 Visible 标题栏，系统原生负责窗口拖动。
                // Overlay + External 页面下 JS→IPC 拖动有 currentEvent 时序问题，
                // 全局 movableByWindowBackground 又会破坏滑块验证码；标准标题栏最稳。
                // 红黄绿按钮回到传统标题栏位置（视觉取舍），换取交互完全正常。

                builder = builder
                    // 第三方登录（微信/QQ/钉钉）网页 JS 调 window.open(oauthUrl)。
                    // 默认 WKWebView 弹窗不受管，授权后父页面收不到登录态。
                    // 用 on_new_window 弹成独立 Tauri 窗口，并复用父窗口的 webview 配置（cookie 共享），
                    // 授权成功后父页面 listenCookie 轮询 YNOTE_LOGIN 即可完成登录。
                    .on_new_window(move |url, features| {
                        let n = win_counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
                        let label = format!("oauth-{}", n);
                        let b = tauri::WebviewWindowBuilder::new(
                            &app_handle,
                            &label,
                            tauri::WebviewUrl::External(url),
                        )
                        .title("第三方登录")
                        .inner_size(520.0, 640.0)
                        .window_features(features)
                        .on_document_title_changed(|window, title| {
                            let _ = window.set_title(&title);
                        });
                        match b.build() {
                            Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                            Err(_) => tauri::webview::NewWindowResponse::Deny,
                        }
                    })
                    // 页面加载完成时，按 URL 切换窗口尺寸：登录页贴合白卡片，主界面恢复大窗口。
                    // 用 Rust 侧监听而非网页 JS 调 IPC，避免 IPC 时序问题。
                    .on_page_load(|window, payload| {
                        use tauri::webview::PageLoadEvent;
                        if payload.event() != PageLoadEvent::Finished {
                            return;
                        }
                        // 用 helper 按当前 URL 切尺寸再 show
                        apply_window_layout(window);
                    });
                let main_window = builder.build()?;

                // 兜底：on_page_load 的 Finished 若因故未触发，窗口会因 visible(false) 永远不显示。
                // 1.5s 后直接 show（保持初始的登录卡片尺寸，绝不在兜底里切成大窗口——
                // 否则读到的初始 URL /web/ 会误判成主界面而闪出 1280×800）。
                // 真正的尺寸切换只交给 on_page_load(Finished)。
                {
                    let w1 = main_window.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(1500));
                        let w2 = w1.clone();
                        let _ = w1.run_on_main_thread(move || {
                            let _ = w2.show();
                        });
                    });
                }

                // 桌面端关窗行为：登录后（有托盘图标）关窗隐藏到托盘；未登录直接退出。
                // macOS 额外隐藏 Dock 图标（Accessory）；Windows/Linux 仅隐藏窗口。
                #[cfg(desktop)]
                {
                    use tray::MAIN_TRAY_ID;
                    let w_close = main_window.clone();
                    let app_close = app.handle().clone();
                    main_window.on_window_event(move |event| {
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            if app_close.tray_by_id(MAIN_TRAY_ID).is_some() {
                                // 有托盘入口：拦下关闭 → 隐藏窗口，应用继续驻留。
                                api.prevent_close();
                                let _ = w_close.hide();
                                #[cfg(target_os = "macos")]
                                {
                                    let _ = app_close
                                        .set_activation_policy(tauri::ActivationPolicy::Accessory);
                                }
                            } else {
                                // 未登录无托盘入口：直接退出，避免留下无窗口的进程。
                                api.prevent_close();
                                app_close.exit(0);
                            }
                        }
                    });
                }
            }

            // 移动端/鸿蒙：WebviewWindowBuilder 同样可用，但窗口尺寸/装饰需按平台调整。
            // TODO(Stage 0 OHOS PoC)：验证 ArkWeb 下 initialization_script 是否生效。

            let _ = app;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

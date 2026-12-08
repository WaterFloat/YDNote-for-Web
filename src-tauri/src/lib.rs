// Tauri 应用入口（桌面 + 移动 + 鸿蒙共用）。
// 鸿蒙路线 A：通过 mobile_entry_point 宏生成 .so，由 ArkWeb 加载。

use tauri::{utils::config::WebviewUrl, webview::WebviewWindowBuilder};
// Manager 仅 macOS 用到（菜单栏托盘 show_main_window / set_activation_policy）；
// Windows/Linux 不用，避免 unused_import 警告。
#[cfg(target_os = "macos")]
use tauri::Manager;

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
    let is_login = url.contains("/signIn/") || url.contains("/signIn?") || url.ends_with("/signIn");
    if is_login {
        let _ = window.set_title("");
        let _ = window.set_resizable(false);
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(LOGIN_W, LOGIN_H)));
        let _ = window.center();
        let _ = window.show();
    } else if url.contains("note.youdao.com/web") {
        let w = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            let w2 = w.clone();
            let _ = w.run_on_main_thread(move || {
                let still_web = w2.url()
                    .map(|u| u.to_string().contains("note.youdao.com/web"))
                    .unwrap_or(false);
                if still_web {
                    let _ = w2.set_resizable(true);
                    let _ = w2.set_size(tauri::Size::Logical(tauri::LogicalSize::new(MAIN_W, MAIN_H)));
                    let _ = w2.center();
                    let _ = w2.show();
                }
            });
        });
    }
}

// 注入脚本：签到+空间状态（嵌入原生头像菜单）+ 隐藏推广块 + 登录页精简
const SIGNIN_PANEL_JS: &str = include_str!("../inject/signin-panel.js");

// ===== macOS 顶部菜单栏常驻 =====
// 行为：登录后关闭窗口 → 窗口隐藏、Dock 图标消失（ActivationPolicy::Accessory）、
// 菜单栏图标常驻；点菜单栏图标 → 窗口重新显示、Dock 图标恢复（Regular）。
// 其它平台保持默认（关窗即退出），避免误改 Windows/Linux 的预期行为。

/// 把窗口重新显示并置前（从菜单栏图标唤回）。
#[cfg(target_os = "macos")]
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    // 恢复 Dock 图标
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
}

/// 构建菜单栏常驻图标（仅 macOS）。图标用模板图（黑色笔形），系统自动适配深浅色。
#[cfg(target_os = "macos")]
fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show_i = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/trayTemplate@2x.png"))?;

    let _tray = TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        // 模板图：macOS 按系统外观自动反色（浅色菜单栏显示黑、深色显示白）
        .icon_as_template(true)
        .menu(&menu)
        // 左键点击直接唤回窗口，不弹菜单（菜单仍可右键打开）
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
        })
        .build(app)?;
    Ok(())
}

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

                // macOS 菜单栏常驻：登录后关窗不退出，隐藏到菜单栏。
                #[cfg(target_os = "macos")]
                {
                    let app_h = app.handle().clone();
                    setup_tray(&app_h)?;

                    let w_close = main_window.clone();
                    let app_close = app.handle().clone();
                    main_window.on_window_event(move |event| {
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            // 拦下关闭：隐藏窗口 + 隐藏 Dock 图标，应用继续在菜单栏存活。
                            api.prevent_close();
                            let _ = w_close.hide();
                            let _ = app_close
                                .set_activation_policy(tauri::ActivationPolicy::Accessory);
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

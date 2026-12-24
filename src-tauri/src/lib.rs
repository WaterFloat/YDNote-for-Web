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
/// 登录页立即切卡片尺寸；主界面（/web/）立即按大窗口显示——
/// 冷启动已由 Cookie 预检判定是否走大窗口，URL 到 /web/ 即视为已登录，无需再延迟 400ms。
/// 若 Cookie 失效导致 /web/ 301 到 /signIn/，随后 on_page_load 会按登录页切回卡片。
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
        let _ = window.set_resizable(true);
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(MAIN_W, MAIN_H)));
        let _ = window.center();
        let _ = window.show();
        // 已登录（稳定停在 /web/）：显示托盘/菜单栏图标。
        sync_tray_for_login(window.app_handle(), true);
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

/// 允许在 App 内（主窗口）导航的域后缀，与 Android / HarmonyOS 端白名单一致；
/// 额外包含 126/127/163 域覆盖网易登录滑块验证码，避免 iframe 导航被误判为站外链接。
#[cfg(desktop)]
const ALLOWED_HOST_SUFFIXES: [&str; 12] = [
    "youdao.com",
    "nosdn.127.net",
    "127.net",
    "126.net",
    "163.com",
    "qq.com",
    "weibo.com",
    "weibo.cn",
    "sina.com.cn",
    "apple.com",
    "alipay.com",
    "dingtalk.com",
];

/// 主机名是否属于可在 App 内导航的白名单域（按域后缀匹配，防 `youdao.com.evil.com`）。
#[cfg(desktop)]
fn is_internal_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    ALLOWED_HOST_SUFFIXES
        .iter()
        .any(|suffix| lower == *suffix || lower.ends_with(&format!(".{}", suffix)))
}

/// 站外链接：拉起系统默认浏览器，App 内保持原页面。
/// 仅处理 http(s) 导航；打开失败时放行（退化为 App 内打开，避免链接点了没反应）。
#[cfg(desktop)]
fn should_allow_navigation(url: &tauri::Url) -> bool {
    if url.scheme() != "http" && url.scheme() != "https" {
        return true;
    }
    let Some(host) = url.host_str() else {
        return true;
    };
    if is_internal_host(host) {
        return true;
    }
    open::that(url.as_str()).is_err()
}

/// 桌面端快速判断“本机很可能已登录”：从 WKWebView 持久化 Cookie 文件中只查
/// 登录 Cookie 的**名称是否存在**，不读取、不保存、不输出 Cookie 值。
/// 用于冷启动时直接按大窗口载入 /web/，省去“登录卡片小窗 → 跳 /web/ 后再放大”
/// 的等待；若 Cookie 实际失效，页面会 301 到 /signIn/，on_page_load 会切回登录卡片。
#[cfg(target_os = "macos")]
fn has_ynote_login_cookie() -> bool {
    const LOGIN_COOKIE_NAMES: [&str; 4] = ["YNOTE_CSTK", "P_INFO", "YNOTE_SESS", "YNOTE_LOGIN"];
    // WKWebView 的 Cookie 由 WebKit 写到 ~/Library/HTTPStorages/<bundle-id>.binarycookies。
    // 二进制格式按块存储，但 Cookie 名称以 ASCII 明文写入，因此只做名称子串匹配。
    let home = std::path::PathBuf::from(std::env::var("HOME").unwrap_or_default());
    let path = home
        .join("Library/HTTPStorages/com.dudu.ydnote.binarycookies");
    if let Ok(bytes) = std::fs::read(&path) {
        if LOGIN_COOKIE_NAMES
            .iter()
            .any(|n| bytes.windows(n.len()).any(|w| w == n.as_bytes()))
        {
            return true;
        }
    }
    false
}

#[cfg(all(desktop, not(target_os = "macos")))]
fn has_ynote_login_cookie() -> bool { false }

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // 桌面端：注册托盘菜单状态命令，注入脚本通过它推送账号 / 空间 / 签到状态。
    #[cfg(desktop)]
    {
        builder = builder.invoke_handler(tauri::generate_handler![
            tray::tray_state,
            tray::tray_get_state,
            tray::tray_fetch_state,
            tray::tray_do_checkin,
            tray::tray_do_reward,
            tray::tray_show_main,
            tray::tray_hide_popover,
            tray::tray_resize_popover,
            tray::tray_quit,
        ]);
    }
    builder
        .setup(|app| {
            // 桌面端：创建加载有道网页的窗口，并注入隐藏推广块的脚本。
            #[cfg(desktop)]
            {
                // 托盘菜单句柄先建好，登录后 setup_tray 填充，tray_state 命令再增量更新。
                app.manage(tray::TrayMenuState::default());

                let youdao_url: tauri::Url = YOUDAO_URL.parse().unwrap();
                // 冷启动若本机已有登录 Cookie，直接按大窗口载入 /web/，避免先走卡片小窗再放大。
                let start_main = has_ynote_login_cookie();
                let url: WebviewUrl = WebviewUrl::External(youdao_url.clone());
                let app_handle = app.handle().clone();
                let win_counter = std::sync::atomic::AtomicU32::new(0);
                let mut builder = WebviewWindowBuilder::new(app, "main", url)
                    .title("")
                    // 未登录：登录卡片尺寸；已登录（Cookie 存在）：直接大窗口，跳过卡片。
                    .inner_size(
                        if start_main { MAIN_W } else { LOGIN_W },
                        if start_main { MAIN_H } else { LOGIN_H },
                    )
                    .min_inner_size(400.0, 400.0)
                    // 初始隐藏：等 on_page_load 按目标页切好尺寸后再显示。
                    .visible(false)
                    .initialization_script(SIGNIN_PANEL_JS)
                    // 主窗口内点击站外链接（非白名单域）时，交给系统默认浏览器打开，
                    // App 内保持原页面不变。第三方登录弹窗（on_new_window）不受此限制。
                    .on_navigation(should_allow_navigation);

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

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn allows_internal_hosts() {
        assert!(is_internal_host("note.youdao.com"));
        assert!(is_internal_host("youdao.com"));
        assert!(is_internal_host("urswebzj.nosdn.127.net"));
        assert!(is_internal_host("open.weixin.qq.com"));
        assert!(is_internal_host("c.dun.163.com"));
    }

    #[test]
    fn rejects_external_hosts() {
        assert!(!is_internal_host("example.com"));
        assert!(!is_internal_host("youdao.com.evil.example"));
        assert!(!is_internal_host("notyoudao.com"));
        assert!(!is_internal_host(""));
    }

    #[test]
    fn non_http_schemes_are_allowed() {
        let about: tauri::Url = "about:blank".parse().unwrap();
        assert!(should_allow_navigation(&about));
    }
}

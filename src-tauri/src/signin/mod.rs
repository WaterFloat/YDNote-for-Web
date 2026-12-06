//! 签到模块（骨架）。
//! 协议已验证：见 docs/checkin-reverse-engineering.md。
//! 决策待定：签到请求在 Rust 侧发（用 reqwest 规避 WebView CORS）还是前端 fetch。

// TODO(Stage 0)：读取 WebView Cookie 中的 YNOTE_CSTK + 登录 Cookie。
// TODO(Stage 0)：拼接客户端参数集（product=YNOTE 等）。
// TODO(Stage 0)：POST /yws/mapi/user?method=getSignStatus|checkin。

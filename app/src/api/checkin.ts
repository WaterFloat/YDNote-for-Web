/**
 * 签到 API（骨架，协议已验证，见 docs/checkin-reverse-engineering.md）。
 *
 * 端点：POST https://note.youdao.com/yws/mapi/user?method=getSignStatus|checkin&...
 * 关键：网页登录 Cookie + YNOTE_CSTK + 完整客户端参数集。
 *
 * TODO(实现)：
 *  - 决定在 Rust 侧发请求（规避 WebView CORS）还是前端 fetch。
 *  - 从 WebView Cookie 读取 YNOTE_CSTK。
 *  - 拼接 sev/cstk/requestId + product=YNOTE 等客户端参数。
 */

export type SignStatus = { isSignIn: number; time?: number };
export type CheckinResult = { success: number; space?: number; total?: number; time?: number };

export const SIGN_ENDPOINT = 'https://note.youdao.com/yws/mapi/user';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function buildClientParams(method: 'getSignStatus' | 'checkin', cstk: string): URLSearchParams {
  const p = new URLSearchParams({
    method,
    sev: 'j1',
    cstk,
    requestId: crypto.randomUUID(),
    product: 'YNOTE',
    device_type: 'mac',
    keyfrom: 'note.8.2.100.mac',
    os: 'Darwin',
    os_ver: '23.0',
    vendor: 'website',
    vendornew: 'website',
    ClientVer: '8.2.100',
    _appName: 'ynote',
    _platform: 'mac',
    _system: 'macOS',
  });
  return p;
}

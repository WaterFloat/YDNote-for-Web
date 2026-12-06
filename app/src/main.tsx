// Stage 0 桌面 PoC：全屏 iframe 加载有道云笔记 + 顶部签到工具栏。
// 目标验证：macOS WKWebView（Tauri）能加载 note.youdao.com 并完成登录。
import './style.css';

const YOUDAO_URL = 'https://note.youdao.com/';

function bootstrap() {
  const root = document.getElementById('root');
  if (!root) return;

  root.innerHTML = `
    <div class="shell">
      <header class="toolbar">
        <span class="brand">有道云笔记</span>
        <div class="spacer"></div>
        <button id="btn-signin" class="btn" type="button">签到</button>
        <span id="signin-status" class="status"></span>
      </header>
      <iframe id="ynote-frame" class="webview" src="${YOUDAO_URL}" title="有道云笔记"></iframe>
    </div>
  `;

  const btn = document.getElementById('btn-signin') as HTMLButtonElement | null;
  const status = document.getElementById('signin-status') as HTMLSpanElement | null;
  btn?.addEventListener('click', async () => {
    if (status) status.textContent = '签到请求（PoC 占位，待接 Rust IPC）';
    // TODO(Stage 0.1)：调用 Rust 命令执行签到（规避 WebView CORS）。
    // try {
    //   const r = await invoke('checkin');
    //   if (status) status.textContent = `success=${r.success}`;
    // } catch (e) { if (status) status.textContent = String(e); }
  });

  console.info('[ynote-wrapper] PoC shell loaded, iframe ->', YOUDAO_URL);
}

bootstrap();

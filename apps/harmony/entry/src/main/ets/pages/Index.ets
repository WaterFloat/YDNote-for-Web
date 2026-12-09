import webview from '@ohos.web.webview';
import common from '@ohos.app.ability.common';
import window from '@ohos.window';
import dataPreferences from '@ohos.data.preferences';
import util from '@ohos.util';

// 「上次是否已在主界面」的落盘位置。必须与 EntryAbility.ets 里的同名常量一致。
const PREF_STORE = 'ydnote_shell';
const PREF_KEY_PHASE_MAIN = 'phaseMain';

// 有道云笔记网页版入口（注意：/ 是官网营销页，/web/ 才是网页版）
const YOUDAO_URL = 'https://note.youdao.com/web/';

// 登录卡片固定尺寸（vp），与官网 .login-main 的 451px 宽一致。
// 关键：Web 组件固定为该尺寸 → 视口恒为 451px → ArkWeb 不会因窗口放大而重算缩放
// （实测窗口变大时 vvScale 从 1 跳到 2.269，根源是官网 body{min-width:1024px}
//  与 meta viewport 在 ArkWeb 里的交互；固定视口可绕开）。
const CARD_W_VP = 451;
// 卡片自身高度（vp），与注入脚本里 .login-main 的 height 一致（780px）。
// 这里只作为 Web 视口的高度上限：视口永远不会比卡片更高，
// 屏幕更高时多余空间留给云背景，卡片自然居中悬浮。
const CARD_H_VP = 780;

// 笔记列表三栏能完整显示所需的最小窗口宽（vp）。低于此值就展开窗口。
// 依据真机实测：773.6vp 时右侧预览与列表底部被裁，展开到最大化后三栏齐全。
// 全屏态窗口宽 1120vp、用户手动调大的窗口都高于此值，不会误触发。
const MAIN_MIN_W_VP = 900;

// 允许在 App 内加载的域（有道同源 + 登录/授权域）。其余主框架导航拉起系统浏览器。
const ALLOWED_HOST_SUFFIXES: string[] = [
  'note.youdao.com',
  'youdao.com',
  'urswebzj.nosdn.127.net',
  'nosdn.127.net',
  'weixin.qq.com',
  'open.weixin.qq.com',
  'wx.qq.com',
  'wx2.qq.com',
  'qq.com',
  'connect.qq.com',
  'graph.qq.com',
  'weibo.com',
  'weibo.cn',
  'sina.com.cn',
  'passport.weibo.cn',
  'open.weibo.cn',
  'apple.com',
  'appleid.apple.com',
  'alipay.com',
  'dingtalk.com'
];

/**
 * 主页面：ArkWeb 承载有道云笔记网页版。
 *
 * - javaScriptOnDocumentStart 注入「卡片式登录开关」+ signin-panel.js 增强脚本
 *   （签到 / 界面精简 / 登录页改造 / Markdown 预览锁定，与桌面端同一套逻辑）。
 * - onLoadIntercept 拦截主框架导航：站外链接拉起系统默认浏览器，App 内保持原页面。
 */
@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();
  @State scripts: Array<ScriptItem> = [];
  @State loaded: boolean = false;
  // 是否仍在登录页。登录页阶段 Web 固定卡片尺寸；进入主界面后铺满窗口。
  @State onLoginPage: boolean = true;
  // 登录页 Web 组件高度（vp）= min(卡片高 780, 内容区可用高)。
  // 窗口态可用高恰好 780（窗口按 卡片 780 + 标题栏实测高 定尺寸）；
  // 全屏态可用高 669，视口被压到内容区，再交网页内部等比缩放卡片。
  // 不能这里直接缩 Web 组件：ArkWeb 的 .scale() 只缩外框、不缩网页内容，内容会被裁。
  @State webHeightVp: number = CARD_H_VP;
  // 增强脚本文本（rawfile 读取一次，切换模式时复用，避免重复读文件）
  private injectJs: string = '';

  aboutToAppear(): void {
    // 读取注入脚本（rawfile），与桌面端共用同一份 signin-panel.js
    try {
      const ctx = getContext(this);
      const buf: Uint8Array = ctx.resourceManager.getRawFileContentSync('inject/signin-panel.js');
      // 用 TextDecoder 解码。注意不能用 String.fromCharCode(...buf)：
      // 3.5 万字节展开成 3.5 万个实参会顶到 V8 实参上限（约 65535），有 RangeError 风险。
      const decoder = util.TextDecoder.create('utf-8');
      this.injectJs = decoder.decodeWithStream(buf, { stream: false });
      this.rebuildScripts();
      console.info(`inject scripts ready, bytes=${buf.length}`);
    } catch (e) {
      console.error(`load inject script failed: ${JSON.stringify(e)}`);
    }
    // 缩放比由根容器 onAreaChange 驱动（见 build），无需在此预计算。
  }

  /**
   * 根据根容器「真实可用尺寸」调整 Web 组件高度（vp）。
   *
   * 为什么不用 display.height：整块屏幕物理高包含系统标题栏/状态栏/导航条，
   * 这些是 App 内容区之外的装饰。根容器 onAreaChange 给的高度已扣完全部系统装饰，最准。
   *
   * 为什么不能靠 ArkUI 的 .scale() 缩 Web：实测该属性只缩渲染外框、不缩网页内容，
   * 卡片白区变小但内部 logo/文字仍原尺寸并被裁（2026-12-08 截图坐实）。
   * 正解：把 Web 高度压到可用高度 → 网页 window.innerHeight 变成真实可用的高度 →
   * 注入脚本 fitCardScale() 用 CSS transform 缩放卡片 DOM（内容与角标一起等比缩）。
   *
   * 高度就取 min(卡片高, 可用高)，不再判断「是不是全屏」：
   * 旧版用 areaW > 451×1.2 猜全屏，分屏/宽窗口会误判，而这个判断本来就不必要——
   * 窗口态可用高恰好 780（EntryAbility 按 卡片 780 + 标题栏 实测高 定窗口），
   * 全屏态可用高 669，两者都被 min() 正确覆盖。
   */
  private applyCardFit(areaW: number, areaH: number): void {
    if (!areaW || !areaH) return;
    const h = Math.min(CARD_H_VP, areaH);
    if (Math.abs(h - this.webHeightVp) > 0.5) {
      this.webHeightVp = h;
      console.info(`[ydnote] webHeightVp=${h.toFixed(1)} `
        + `areaW=${areaW.toFixed(1)} areaH=${areaH.toFixed(1)}`);
      this.pushViewH(h);
    }
  }

  /**
   * 把「内容区可用高度」告知网页（vp），网页侧 fitCardScale() 以此为准计算缩放比。
   *
   * 为什么不让网页自己用 window.innerHeight：软键盘弹出时 ArkWeb 会单独把网页视口压矮
   * （实测 670 → 372），但壳层内容区并未变化、Web 组件高度也没变。网页若跟着 innerHeight 走，
   * 整张登录卡片会被压到缩放下限（实测 scale=0.5）。以壳层为准天然免疫键盘。
   *
   * 页面尚未就绪时调用会抛异常（controller 未附着），忽略即可：
   * 新文档加载完成时再推一次（onPageEnd），此时网页侧本来也能拿到正确的 innerHeight 兜底。
   */
  private pushViewH(h: number): void {
    try {
      this.controller
        .runJavaScript(`window.__ynoteSetViewH && window.__ynoteSetViewH(${h.toFixed(1)})`)
        .catch((e: Error) => {
          console.warn(`pushViewH failed: ${JSON.stringify(e)}`);
        });
    } catch (e) {
      console.warn(`pushViewH exception: ${JSON.stringify(e)}`);
    }
  }

  /**
   * 记录「当前是否已在主界面」到应用级 preferences。
   *
   * 用途：下次冷启动时 EntryAbility 读它决定要不要先把窗口缩成登录卡片。
   * 不用 PersistentStorage——实测在 UIAbility 启动阶段读不到磁盘值（见 EntryAbility 注释）。
   * 用 putSync + flushSync：落盘是同步的，避免用户紧接着强杀进程时写入丢失。
   */
  private savePhaseMain(isMain: boolean): void {
    try {
      const ctx = getContext(this) as common.UIAbilityContext;
      const store = dataPreferences.getPreferencesSync(ctx, { name: PREF_STORE });
      store.putSync(PREF_KEY_PHASE_MAIN, isMain ? 'true' : 'false');
      store.flushSync();
    } catch (e) {
      console.warn(`savePhaseMain failed: ${JSON.stringify(e)}`);
    }
  }

  /**
   * 登录完成后把窗口展开回正常大小。
   *
   * 背景：自由多窗启动时窗口为了容纳登录卡片被缩到 451×817vp（EntryAbility 里做的），
   * 登录完成后这个尺寸装不下笔记列表，必须展开。只有「启动时确实缩过」才处理一次
   * （`cardWindowShrunk` 标记由 EntryAbility 在 resize 成功后写入），
   * 避免把用户自己调好的窗口反复覆盖。
   *
   * 首选 `maximize()`（API 12 起）；设备不支持会抛 801，此时退回启动前记下的原始矩形。
   *
   * 必须显式传 `EXIT_IMMERSIVE`：`maximize()` 的默认呈现是 `ENTER_IMMERSIVE`，
   * 最大化后窗口进入沉浸式、内容顶到系统状态栏下面，标题栏只在鼠标悬停热区时才浮现
   * （2026-12-09 实测截图：标题栏与左下角头像被状态栏压掉一截）。
   * 笔记应用要的是普通最大化——标题栏正常显示在状态栏下方。
   */
  private expandAfterLogin(): void {
    // 只处理一次：避免用户之后手动调好的窗口被再次导航覆盖。
    // 注意标记写入时机——必须在「窗口确实已展开」或「判定不需要展开」后才写，
    // 否则 maximize 失败时会被误标记为已处理，再也没机会重试。
    if (AppStorage.get<boolean>('mainWindowExpanded') === true) return;
    try {
      const ctx = getContext(this) as common.UIAbilityContext;
      window.getLastWindow(ctx).then((w: window.Window) => {
        let widthVp = -1;
        try {
          widthVp = px2vp(w.getWindowProperties().windowRect.width);
        } catch (e) {
          console.warn(`read window width failed: ${JSON.stringify(e)}`);
        }
        // 判据是「当前窗口装不装得下笔记列表」，而不是「本次启动有没有缩过窗」。
        // 旧逻辑用 cardWindowShrunk 守卫，漏掉了「已登录冷启动 → 跳过缩窗 →
        // 窗口仍是上次遗留的小浮动窗(实测 773.6vp) → 进主界面也不展开」这一路
        // （2026-12-09 用户重新登录后截图复现：列表右侧与底部被裁）。
        // 全屏态窗口宽 1120vp > 阈值，不会触发；用户调大的窗口同理不覆盖。
        console.info(`[ydnote] expandCheck widthVp=${widthVp.toFixed(1)} threshold=${MAIN_MIN_W_VP}`);
        if (widthVp > 0 && widthVp >= MAIN_MIN_W_VP) {
          AppStorage.setOrCreate('mainWindowExpanded', true);
          return;
        }
        w.maximize(window.MaximizePresentation.EXIT_IMMERSIVE).then(() => {
          AppStorage.setOrCreate('mainWindowExpanded', true);
          console.info('[ydnote] window maximized after login');
        }).catch((e: Error) => {
          console.warn(`maximize after login failed: ${JSON.stringify(e)}, fallback to prevRect`);
          AppStorage.setOrCreate('mainWindowExpanded', true);
          this.restorePrevRect(w);
        });
      }).catch((e: Error) => {
        console.warn(`getLastWindow failed: ${JSON.stringify(e)}`);
      });
    } catch (e) {
      console.warn(`expandAfterLogin exception: ${JSON.stringify(e)}`);
    }
  }

  /**
   * `maximize()` 不可用时的兜底：恢复到 EntryAbility 记录的启动前矩形。
   * 值缺失或非法就什么都不做——宁可窗口小一点，也不能把窗口尺寸写成 0。
   */
  private restorePrevRect(w: window.Window): void {
    const pw = AppStorage.get<number>('cardWinPrevW');
    const ph = AppStorage.get<number>('cardWinPrevH');
    const px = AppStorage.get<number>('cardWinPrevX');
    const py = AppStorage.get<number>('cardWinPrevY');
    if (pw === undefined || ph === undefined || pw <= 0 || ph <= 0) {
      console.warn('[ydnote] prevRect missing, skip restore');
      return;
    }
    w.resize(pw, ph).then(() => {
      if (px !== undefined && py !== undefined) {
        w.moveWindowTo(px, py).catch((e: Error) => {
          console.warn(`restore move failed: ${JSON.stringify(e)}`);
        });
      }
      console.info(`[ydnote] window restored px=${pw}x${ph}`);
    }).catch((e: Error) => {
      console.warn(`restore resize failed: ${JSON.stringify(e)}`);
    });
  }

  /**
   * 拼装注入脚本。开关必须和增强脚本拼成同一段文本注入：
   * 分成两个 script 项时开关脚本一旦没执行，signin-panel.js 会回退默认 true，
   * 导致非卡片场景仍被改造（2026-12-07 实测踩到）。
   *
   * 登录形态已统一为卡片档（2026-12-08 用户确认）：无论窗口是自由多窗还是全屏，
   * 网页侧一律走 card 档——body 透明、注入 logo、蓝云交给原生层铺。
   * 窗口尺寸的差异由壳层（EntryAbility）单独处理，与网页档位解耦。
   */
  private rebuildScripts(): void {
    if (!this.injectJs) return;
    const flag = 'window.__YNOTE_CARD_LOGIN__ = true;\n';
    // ArkWeb 的 navigator.onLine 实测恒为 false（即使 XHR 正常 200）：
    // weblogin.js 的 refreshCode() 以它为前置判断，false 时直接 showToast('当前无网络')，
    // 二维码请求 /login/acc/qrcode/gen 根本不会发出。修正误报并保留真实事件更新能力。
    // 详见 docs/harmony-porting.md 踩坑 15。
    const onlineFix = `
(function () {
  var state = true;
  try {
    Object.defineProperty(navigator, 'onLine', { get: function () { return state; }, configurable: true });
    window.addEventListener('offline', function () { state = false; });
    window.addEventListener('online', function () { state = true; });
    console.info('[ydnote] navigator.onLine patched: ArkWeb reported false');
  } catch (e) {}
})();
`;
    this.scripts = [{ script: flag + onlineFix + this.injectJs, scriptRules: ['*'] }];
  }

  /**
   * 返回键：优先让 WebView 后退（第三方登录授权页 → 登录页）。
   * 有道第三方登录走 window.open(oauthUrl)，授权页仍在同一 WebView 后退栈中；
   * 没有后退栈时才返回 false，交给系统退出应用。
   */
  onBackPress(): boolean {
    try {
      if (this.controller.accessBackward()) {
        this.controller.backward();
        console.info('[ydnote] back -> webview backward');
        return true;
      }
    } catch (e) {
      console.warn(`onBackPress failed: ${JSON.stringify(e)}`);
    }
    return false;
  }

  build() {
    Stack() {
      // 蓝云背景层（官网 5 张云朵图合成，含 body 底色 #dee8ff）。
      // 只在登录页显示：窗口态时窗口本身仅 451×780vp，Web 卡片把它完全盖住（等效隐藏）；
      // 全屏态窗口变大，背景自然露出。无需判断窗口状态，靠几何关系天然实现两档。
      if (this.onLoginPage) {
        Image($r('app.media.ynote_login_bg'))
          .width('100%')
          .height('100%')
          .objectFit(ImageFit.Cover)
      }

      Web({ src: '', controller: this.controller })
        .javaScriptAccess(true)
        // ArkWeb 默认关闭 DOM Storage，localStorage 会是 null。
        // 有道网页版的内联脚本与 main.js 启动时第一句就用 localStorage.getItem，
        // 不开启会导致主应用崩溃、页面永远停在启动页。
        .domStorageAccess(true)
        // 显式启用 meta viewport 解析（SDK web.d.ts:6174，默认 true，写明以防 UA 差异）。
        .metaViewport(true)
        // 关键：ArkWeb 默认开启 overview mode，会把网页缩小以适应屏幕宽度（SDK web.d.ts:6058）。
        // 关闭后按 1:1 渲染（2026-12-08 验证 scale=1）。
        .overviewModeAccess(false)
        .initialScale(100)
        // 禁止手势缩放（SDK web.d.ts:5914）。网页自身缩放会让卡片忽大忽小、
        // 配合 body{min-width:1024px} 产生横向滚动；固定视口 + 禁缩放双管齐下。
        .zoomAccess(false)
        .javaScriptOnDocumentStart(this.scripts)
        .onControllerAttached(() => {
          // 无论注入脚本是否读取成功都加载页面：
          // 脚本失败只应影响增强功能，不应把页面一起卡死。
          if (!this.loaded) {
            this.loaded = true;
            if (this.scripts.length === 0) {
              console.warn('inject scripts empty, load page without enhancements');
            }
            this.controller.loadUrl(YOUDAO_URL);
          }
        })
        .onPageEnd((event) => {
          // 新文档就绪：把当前可用高度推给网页（每次导航都是全新文档，之前的注入值随文档销毁）。
          this.pushViewH(this.webHeightVp);
          // 登录页阶段 Web 固定卡片尺寸（视口恒定 → scale=1，卡片纵向不变）；
          // 进入主界面后铺满窗口，让笔记列表正常使用全屏。
          const atLogin = event.url.indexOf('/signIn') !== -1;
          // 先落盘当前阶段：登录页是独立服务端页面 /signIn/index.html，会触发真实导航，判据可靠。
          // 必须写在下面的提前返回之前——首次进入登录页时 atLogin 与初值相同会提前 return，
          // 那时如果把写入放到后面就漏掉了（用户登录态失效回登录页时尤其明显）。
          this.savePhaseMain(!atLogin);
          if (this.onLoginPage === atLogin) return;
          this.onLoginPage = atLogin;
          console.info(`[ydnote] page phase -> ${atLogin ? 'login' : 'main'} url=${event.url.slice(0, 80)}`);
          // 登录完成 → 把启动时缩小的窗口展开回正常大小
          if (!atLogin) {
            this.expandAfterLogin();
          }
        })
        .onConsole((event) => {
          // 把网页控制台输出转到 hilog，便于定位页面级报错
          if (event) {
            console.info(`[page-console] ${event.message.getMessage()}`);
          }
          return false;
        })
        .onErrorReceive((event) => {
          if (event) {
            const req = event.request.getRequestUrl();
            const info = event.error.getErrorInfo();
            const code = event.error.getErrorCode();
            console.error(`[page-error] code=${code} url=${req} info=${info}`);
          }
        })
        .onLoadIntercept((event) => {
          return this.interceptNavigation(event.data);
        })
        // 登录页固定卡片尺寸（纵向恒定）；主界面铺满窗口。
        // 登录页宽度固定 451vp（视口宽度恒定，网页按 451px 布局，不横向重排）；
        // 高度取 webHeightVp：窗口态 780（满卡片高）、全屏态压到可用高（≈669）。
        // 网页内 window.innerHeight 随之变真，注入脚本 fitCardScale() 据此等比缩卡片。
        .width(this.onLoginPage ? CARD_W_VP : '100%')
        .height(this.onLoginPage ? this.webHeightVp : '100%')
        // Web 组件自带不透明白底：登录页网页 body 已设 transparent，但白色仍来自组件底层。
        // 缩放后若不置透明，白色仍是 451vp 满宽，卡片缩到 386vp 就会浮在白底中间。
        // 只在「确实缩过」时置透明（webHeightVp < 卡片高 780 即全屏态）：
        // 窗口态视口与卡片同高，白底无需透明；一旦透明，窗口底边会漏出云色条。
        .backgroundColor(this.onLoginPage && this.webHeightVp < CARD_H_VP
          ? Color.Transparent : Color.White)
    }
    .width('100%')
    .height('100%')
    // 根容器尺寸变化（启动、窗口↔全屏切换）时重算 Web 高度。
    // area 是「内容区」尺寸：已扣掉系统标题栏/状态栏/导航条，比 display.height 更准。
    .onAreaChange((_oldArea: Area, newArea: Area) => {
      // Area.width/height 运行时为数字（vp）；断言后与卡片尺寸同单位比较。
      this.applyCardFit(newArea.width as number, newArea.height as number);
    })
  }

  /**
   * 拦截主框架导航：站外链接拉起系统浏览器并阻止 App 内导航；
   * 白名单域与子资源放行。
   */
  private interceptNavigation(request: WebResourceRequest): boolean {
    try {
      // 仅拦截主框架导航，避免误拦页面脚本/图片等子资源
      if (!request.isMainFrame()) {
        return false;
      }
      const url = request.getRequestUrl();
      if (!url || !/^https?:\/\//i.test(url)) {
        return false;
      }
      const host = this.parseHost(url);
      if (!host) {
        return false;
      }
      if (ALLOWED_HOST_SUFFIXES.some((d) => host === d || host.endsWith('.' + d))) {
        return false; // 白名单：App 内正常导航
      }
      // 站外：拉起系统默认浏览器，App 内保持原页面
      const ctx = getContext(this) as common.UIAbilityContext;
      ctx.openLink(url).catch((e: Error) => {
        console.warn(`openLink failed: ${JSON.stringify(e)}`);
      });
      return true; // 阻止 App 内导航
    } catch (e) {
      console.warn(`interceptNavigation failed: ${JSON.stringify(e)}`);
      return false;
    }
  }

  /** 从 URL 中解析主机名（ArkTS 无全局 URL，用正则提取）。 */
  private parseHost(url: string): string {
    const m = url.match(/^https?:\/\/([^/:?#]+)/i);
    return m ? m[1].toLowerCase() : '';
  }
}

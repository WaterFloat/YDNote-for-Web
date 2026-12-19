/*
 * 签到增强（嵌入原生头像菜单）：模仿官方客户端。
 *
 * 核心：网页版本身内置完整签到代码，但被 isElectron()=false 门控隐藏。
 * 本脚本不篡改 isElectron，而是：
 *   1. hook XHR+fetch 捕获网页版自己的 user meta（q/u/nn）——绕过易盾 df
 *   2. 同源 fetch 调用 getSignStatus / checkin
 *   3. 用 MutationObserver 在头像菜单弹出时，把签到区块作为首个 <li> 插入菜单
 *
 * 无独立浮层、不遮挡原生菜单；菜单收回后区块随之消失，下次展开自动重建。
 * 同源运行于 note.youdao.com/web/，Cookie/CSTK 自动携带。
 */
(function () {
  'use strict';

  // ---------- 登录形态：初始模式 + 运行时切换 ----------
  // 初始模式由壳层注入的 __YNOTE_CARD_LOGIN__ 决定（默认 true，桌面端恒卡片）。
  // 鸿蒙自由多窗切全屏时，壳层调用 window.__ynoteSetLoginMode('official') 原地切换，
  // 不重载页面：只翻 <html data-ynote-mode> 属性，两套 CSS 规则立即互换生效。
  // 所有运行时判断一律读当前属性，绝不使用初始常量，否则切换后仍按旧模式处理。
  var initialMode = (typeof window.__YNOTE_CARD_LOGIN__ === 'boolean' && !window.__YNOTE_CARD_LOGIN__)
    ? 'official' : 'card';
  function currentMode() {
    try {
      var root = document.documentElement;
      var v = root && root.getAttribute('data-ynote-mode');
      if (v === 'card' || v === 'official') return v;
    } catch (e) {}
    return initialMode;
  }
  function isCard() { return currentMode() === 'card'; }
  try {
    document.documentElement.setAttribute('data-ynote-mode', initialMode);
    // 壳层可能在页面尚未加载完时就切了窗口模式：切换脚本会先写 pending，
    // 这里在文档启动时读取并应用，避免切换丢失。
    var pending = window.__YNOTE_PENDING_MODE__;
    if (pending === 'card' || pending === 'official') {
      document.documentElement.setAttribute('data-ynote-mode', pending);
    }
    console.info('[ydnote-inject] initialMode=' + initialMode + ' pending=' + pending);
  } catch (e) {}

  // 对外暴露：壳层通过 runJavaScript 调用，纯属性翻转，幂等无残留。
  // 标题：卡片档清空（桌面 Overlay 标题栏不显示文字），官方档恢复官方标题。
  var ORIGINAL_TITLE = '';
  try { ORIGINAL_TITLE = document.title || ''; } catch (e) {}
  window.__ynoteSetLoginMode = function (mode) {
    if (mode !== 'card' && mode !== 'official') return false;
    try { document.documentElement.setAttribute('data-ynote-mode', mode); } catch (e) {}
    try {
      if (location.href.indexOf('/signIn') !== -1) {
        document.title = (mode === 'card') ? '' : ORIGINAL_TITLE;
      }
    } catch (e) {}
    try { console.info('[ydnote-inject] login mode -> ' + mode); } catch (e) {}
    return true;
  };
  window.__ynoteGetLoginMode = currentMode;

  // ---------- 登录页外围元素：尽早注入双套 CSS，靠属性选择器切换 ----------
  // initialization_script 在文档创建时、任何 DOM 节点出现之前执行。
  // 两套规则同时注入：<html data-ynote-mode="card"> 命中卡片档，
  // <html data-ynote-mode="official"> 命中官方档。切换只改属性，CSS 立即生效，不闪现。
  // 只在登录页注入：initialization_script 在每次文档创建时执行，
  // 此刻 location.href 已是目标页 URL；主界面 /web/ 不注入。
  (function earlyLoginCss() {
    try {
      var href = location.href || '';
      if (href.indexOf('/signIn') === -1) return; // 非登录页，不注入
      // 两档共同点：隐藏顶部导航（.hd）、版权区（.ft）。
      var css = '.hd,.ft{display:none !important;}'
        // ===== 卡片档：窗口本身就是卡片尺寸，body 透明、卡片贴窗口 =====
        + 'html[data-ynote-mode="card"],html[data-ynote-mode="card"] body{'
        + 'background:transparent !important;overflow:hidden !important;margin:0 !important;'
        + 'padding:0 !important;width:100% !important;height:100% !important;'
        // 官网 body{min-width:1024px} 把布局宽度撑到 1024px，可视视口仅 451vp，
        // 多出的 573px 让页面能横向滚动（实测用户手指一滑卡片左移、右侧留白）。
        // 强制归零 min-width/width，从根源消除横向滚动空间（不影响登录功能与验证码）。
        + 'min-width:0 !important;max-width:100% !important;}'
        + 'html[data-ynote-mode="card"] body{position:fixed !important;left:0 !important;'
        + 'top:0 !important;}'
        + 'html[data-ynote-mode="card"] .bg,html[data-ynote-mode="card"] .login-top{display:none !important;}'
        // 官方 CSS 有 .bd .login-main{margin-top:60px/30px !important}，需同等或更高特异性覆盖
        + 'html[data-ynote-mode="card"] body .bd .login-main,'
        + 'html[data-ynote-mode="card"] body .login-main{margin:0 !important;margin-top:0 !important;}'
        + 'html[data-ynote-mode="card"] body .bd{padding:0 !important;margin:0 !important;'
        + 'height:100% !important;display:block !important;}'
        // .bd 是官网的页面主体容器，自身带白底、宽 451px、高 100%。
        // 卡片等比缩到 386vp 后，这层白底仍是 451vp 满宽，二维码角标就飘在白底中间、
        // 不再贴卡片角（2026-12-08 像素实测：白区 966px、卡片 966px 边缘对不上角标位置）。
        // 但只能在「确实缩过」时置透明：窗口态卡片 780px < 视口 808px，底部 28px 原本由 .bd
        // 白底补齐，一旦透明就会在窗口底边漏出云色条。故用 data-ynote-fit 属性做开关，
        // 由 fitCardScale() 在 s<1 时置 scaled、s=1 时移除，两态互不干扰。
        + 'html[data-ynote-mode="card"][data-ynote-fit="scaled"] body .bd'
        + '{background:transparent !important;}'
        // 二维码角标：官网 top:4px/right:4px 让三角尖角正好贴卡片右上角，
        // 但自由多窗窗口右上角是系统圆角（半径约 15-19vp），把尖角裁掉半截。
        // 卡片档整体内移，让 54vp 三角完全避开圆角区（实测左右各留 ~18vp 即完整）。
        + 'html[data-ynote-mode="card"] .bd .login-main .login-type-switch'
        + '{top:18px !important;right:18px !important;}'
        // 注入 logo 只在卡片档显示；官方 logo（搬进卡片后）只在官方档显示
        + 'html[data-ynote-mode="card"] .ynote-official-logo{display:none !important;}'
        + 'html[data-ynote-mode="official"] .ynote-login-logo-wrap{display:none !important;}'
        // ===== 官方档：保留蓝云背景，卡片钉在视口正中，高度交给内容自适应 =====
        + 'html[data-ynote-mode="official"],html[data-ynote-mode="official"] body{overflow:hidden !important;}'
        + 'html[data-ynote-mode="official"] body .bd .login-main,'
        + 'html[data-ynote-mode="official"] body .login-main{position:fixed !important;'
        + 'left:50% !important;top:50% !important;transform:translate(-50%,-50%) !important;'
        + 'margin:0 !important;height:auto !important;}'
        // 卡片档：卡片增高以容纳顶部 logo（官方 CSS 固定 height:620px，需覆盖）
        + 'html[data-ynote-mode="card"] body .bd .login-main,'
        + 'html[data-ynote-mode="card"] body .login-main{height:780px !important;margin:0 !important;}'
        // 注入 logo 容器：卡片档占独立布局高度，官方档绝对定位叠进卡片顶部留白
        + 'html[data-ynote-mode="card"] .ynote-login-logo-wrap{width:100%;box-sizing:border-box;'
        + 'height:150px;display:flex;flex-direction:column;align-items:center;'
        + 'justify-content:center;-webkit-user-select:none;user-select:none;}'
        + 'html[data-ynote-mode="official"] .ynote-login-logo-wrap{position:absolute;left:0;right:0;'
        + 'top:12px;display:flex;flex-direction:column;align-items:center;'
        + 'pointer-events:none;-webkit-user-select:none;user-select:none;}'
        // 表单首行紧贴 logo 容器下端（仅卡片档）
        + 'html[data-ynote-mode="card"] .ynote-login-logo-wrap + *{margin-top:0 !important;}'
        + '.ynote-login-logo{display:flex;flex-direction:column;align-items:center;'
        + '-webkit-user-select:none;user-select:none;}'
        + 'html[data-ynote-mode="card"] .ynote-login-logo{transform:translateY(45px);}'
        + 'html[data-ynote-mode="official"] .ynote-login-logo{transform:scale(0.78);'
        + 'transform-origin:top center;}';

      // 上面 CSS 一解析即生效，杜绝「先完整显示再隐藏」的闪现。
      var style = document.createElement('style');
      style.setAttribute('data-ynote-login-css', '1');
      var txt = document.createTextNode(css);
      style.appendChild(txt);
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}
  })();

  // ---------- 卡片档：锁住网页自身滚动，禁止页面内容被手指拖动 ----------
  // 根因：官网 body{min-width:1024px} 令布局宽度 1024px > 可视视口 451vp，
  // 多出的宽度让 ArkWeb 允许横向滚动；用户一滑，卡片左移、右侧留白（2026-12-08 截图实测）。
  // CSS 已用 min-width:0 + position:fixed 消除滚动空间；这里再加滚动归零兜底，
  // 兼容 ArkWeb compositor 层触摸滚动不触发 scroll 事件的情况。
  // 注意：只在 card 档、且值非 0 时写回，不 preventDefault 任何 touchmove，
  // 因此易盾滑块的横向拖动（动的是元素 transform）不受影响。
  (function lockCardScroll() {
    // 守卫：本逻辑只服务登录页卡片（修 1024−451 横向滚动）。桌面端 data-ynote-mode
    // 恒为 card 且脚本每个文档都执行，若不限定路径，rAF 会在主界面 /web/ 也每帧
    // 强制 scroll=0，可能顶回文档级滚动。非登录页直接不启动循环。
    if (location.href.indexOf('/signIn') === -1) return;
    try {
      function isCard() {
        return document.documentElement.getAttribute('data-ynote-mode') === 'card';
      }
      function zeroScroll() {
        try {
          if (!isCard()) return;
          var de = document.documentElement;
          if (de && (de.scrollLeft || de.scrollTop)) {
            de.scrollLeft = 0;
            de.scrollTop = 0;
          }
          if (document.body && (document.body.scrollLeft || document.body.scrollTop)) {
            document.body.scrollLeft = 0;
            document.body.scrollTop = 0;
          }
          if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
        } catch (e) {}
      }
      window.addEventListener('scroll', zeroScroll, true);
      window.addEventListener('touchmove', zeroScroll, { passive: true });
      // rAF 循环兜底：compositor 层滚动不触发事件时仍能被拉回
      (function tick() {
        zeroScroll();
        requestAnimationFrame(tick);
      })();
    } catch (e) {}
  })();

  // ---------- 卡片档：视口比卡片矮时，网页内部等比缩放整张卡片 ----------
  // 场景：全屏态内容区高 669vp < 卡片 780px，卡片顶出屏幕，右上角二维码角标被裁（2026-12-08 截图）。
  // 两条错路都试过并排除：
  //   ① ArkUI 的 Web 组件 .scale()：实测只缩渲染外框，网页内容仍原尺寸并被裁（logo 只剩右半）；
  //   ② 只改 Web 外框高度：卡片顶部回来了，但底部协议行又被裁（780px 没变）。
  // 正解：对 .login-main 施加 CSS transform: scale()。这是 DOM 真缩放，
  // 绝对定位的二维码角标作为子节点一起缩，边界不再溢出屏幕。
  // 只用「缩」不用「放大/补位移」：窗口态视口 808 > 卡片 780，s 恒为 1、transform 清空，
  // 窗口态零回归；若在这里做垂直居中，窗口态反而会把卡片顶出底部（实测推演）。
  (function fitCardScale() {
    // 兜底值：仅在 DOM 尚未布局（offsetHeight=0）或取不到 computed style 时使用，
    // 正常路径一律运行时读实测值，避免「CSS 里改 780、JS 里忘了改」的双写问题。
    var FALLBACK_CARD_H = 780;  // 与上方 CSS 的 height:780px 一致
    var FALLBACK_SLACK = 18;    // 与上方 CSS 的角标 top:18px 一致
    var MIN_SCALE = 0.5;        // 下限保护：极扁窗口也不至于缩到点不中
    var el = null;
    var lastH = -1;
    var lastS = -1;
    var tries = 0;

    // 卡片实测高度与顶部内边距：
    // - 用 offsetHeight 而非 getBoundingClientRect().height：后者会被本函数施加的
    //   transform 缩放污染，越缩越小；offsetHeight 是布局盒高度，不受 transform 影响。
    // - 容忍带取 paddingTop：卡片顶部内边距正好等于二维码角标的 top 偏移，
    //   裁掉 ≤paddingTop 只吃掉卡片自身留白，视觉无损，因此这个区间的溢出不必缩放。
    function metrics(node) {
      var h = node.offsetHeight || 0;
      if (!(h > 0)) h = FALLBACK_CARD_H;
      var slack = FALLBACK_SLACK;
      try {
        var pt = parseFloat(getComputedStyle(node).paddingTop);
        if (pt > 0 && pt < 80) slack = pt;
      } catch (e) {}
      return { cardH: h, slack: slack };
    }

    // 可用高度以「壳层告知的内容区高度」为准，缺失时才退回 window.innerHeight。
    // 为什么不能直接用 innerHeight：软键盘弹出时 ArkWeb 会自行把网页视口压矮
    // （实测 670 → 372，2026-12-08 截图），但此时壳层内容区并未变化、Web 组件高度也没变。
    // 若跟着 innerHeight 走，整张卡片会被压到下限比例（实测 scale=0.5，登录页缩成一小坨）。
    // 壳层在 onAreaChange / 页面加载完成时通过 __ynoteSetViewH(vp) 注入，天然免疫键盘。
    function curH() {
      var v = window.__YNOTE_VIEW_H__;
      if (typeof v === 'number' && v > 0) return v;
      return window.innerHeight || 0;
    }
    window.__ynoteSetViewH = function (h) {
      if (typeof h !== 'number' || !(h > 0)) return false;
      window.__YNOTE_VIEW_H__ = h;
      lastH = -1;
      apply();
      return true;
    };

    function apply() {
      try {
        if (!el || !el.isConnected) el = document.querySelector('.login-main');
        if (!el) return;
        // 官方档由 CSS 自己 transform:translate(-50%,-50%) 定位，清掉内联避免互相覆盖
        if (document.documentElement.getAttribute('data-ynote-mode') !== 'card') {
          if (el.style.transform) { el.style.transform = ''; lastS = -1; }
          document.documentElement.removeAttribute('data-ynote-fit');
          return;
        }
        var h = curH();
        if (!h) return;
        var m = metrics(el);
        var s = 1;
        if (h < m.cardH - m.slack) {
          s = h / m.cardH;
          if (s < MIN_SCALE) s = MIN_SCALE;
          s = Math.round(s * 1000) / 1000;
          // 缩不到 1% 就当不缩：这种量级肉眼看不见，缩了反而会在卡片两侧各漏出
          // 不到 1vp 的云边（实测窗口态视口与卡片高只差舍入误差）。
          if (s >= 0.99) s = 1;
        }
        if (s === lastS) return;
        if (s >= 1) {
          el.style.transform = '';
          // 未缩放：还原 .bd 白底（窗口态靠它补齐卡片下方的 28px）
          document.documentElement.removeAttribute('data-ynote-fit');
        } else {
          el.style.transformOrigin = 'top center';
          el.style.transform = 'scale(' + s + ')';
          // 已缩放：让 .bd 透明，云背景直抵卡片边缘，二维码角标回到卡片角上
          document.documentElement.setAttribute('data-ynote-fit', 'scaled');
        }
        lastS = s;
        tries = 0;
        console.info('[ydnote-inject] cardFit scale=' + s + ' h=' + h
          + ' cardH=' + m.cardH + ' slack=' + m.slack
          + ' src=' + (window.__YNOTE_VIEW_H__ > 0 ? 'shell' : 'innerHeight'));
      } catch (e) {}
    }

    // rAF 轮询可用高度：ArkWeb 在组件尺寸变化时不一定派发 resize，每帧只读一个属性，
    // 代价可忽略（与 lockCardScroll 的每帧读法同量级）。读 curH() 而非 innerHeight，
    // 软键盘引起的视口变化因此不会触发重算。
    // 另加一条自愈：首次成功应用前（lastS 仍为 -1）持续重试，最多 600 帧（≈10s）。
    // 否则「卡片元素晚于本脚本出现」或「首次 offsetHeight 还是 0」会让缩放永远不生效。
    function tick() {
      try {
        var h = curH();
        if (h !== lastH) { lastH = h; apply(); }
        else if (lastS === -1 && tries < 600) { tries++; apply(); }
      } catch (e) {}
      requestAnimationFrame(tick);
    }

    window.addEventListener('resize', function () { lastH = -1; apply(); });
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', apply);
    } else {
      apply();
    }
    requestAnimationFrame(tick);
  })();

  // ---------- 增强功能设置：持久化开关（预览锁定默认开、额外签到默认关）----------
  // 只存布尔开关，不读/存/上报任何账号、Cookie、URL 值。
  var SETTINGS = (function () {
    var K_LOCK = '__ynoteLockPreview';
    var K_EXTRA = '__ynoteExtraCheckin';
    function getRaw(k, dflt) {
      try {
        var v = window.localStorage.getItem(k);
        return v === null ? dflt : v;
      } catch (e) { return dflt; }
    }
    function setRaw(k, v) {
      try { window.localStorage.setItem(k, String(v)); } catch (e) {}
    }
    return {
      lockPreview: function () { return getRaw(K_LOCK, '1') !== '0'; },
      setLockPreview: function (v) { setRaw(K_LOCK, v ? '1' : '0'); },
      extraCheckin: function () { return getRaw(K_EXTRA, '0') === '1'; },
      setExtraCheckin: function (v) { setRaw(K_EXTRA, v ? '1' : '0'); }
    };
  })();

  // MD 预览锁定：开关开启时只拦截 md_mode 一个 key；关闭后恢复原生存取。
  (function previewLockBySetting() {
    var KEY = 'md_mode', VIEW = '3';
    var origGet = Storage.prototype.getItem;
    var origSet = Storage.prototype.setItem;
    try {
      Storage.prototype.getItem = function (k) {
        if (k === KEY && SETTINGS.lockPreview()) return VIEW;
        return origGet.call(this, k);
      };
      Storage.prototype.setItem = function (k, v) {
        if (k === KEY && SETTINGS.lockPreview()) v = VIEW;
        return origSet.call(this, k, v);
      };
    } catch (e) {}
  })();

  var BLOCK_ID = '__ynote_signin_block';
  var TARGETS = ['开通会员', '官网', '客户端下载', '云协作'];
  // 紧凑型侧栏只有图标、无文字，文本匹配会失效；用 svg <use> 的图标 id 精确定位（两种模式都稳定）。
  var ICON_IDS = ['sidebar_cloudCollaboration', 'sidebar_website', 'sidebar_downloadClient'];

  // ---------- 工具 ----------
  function cookie(name) {
    var m = document.cookie.match(new RegExp('(^|;\\s*)' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[2]) : '';
  }
  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0, v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
  function fmtGB(bytes) {
    bytes = Number(bytes) || 0;
    return bytes ? (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB' : '0 GB';
  }
  function fmtMB(bytes) {
    return (Number(bytes || 0) / 1024 / 1024).toFixed(0) + ' MB';
  }

  // ---------- 隐藏左侧推广块 / 入口 ----------
  // 用 href + <use> 图标 id + 文本三重匹配，纯 JS 遍历（不依赖 CSS 属性选择器，兼容 WKWebView）。
  // 紧凑型侧栏只有图标无文字，文本匹配失效，靠 href / 图标 id 命中。
  var BAD_HREFS = [
    'note.youdao.com/group',          // 云协作
    'note.youdao.com/?keyfrom=ydoc',  // 官网
    'note.youdao.com/download.html'   // 客户端下载
  ];
  function isBadLink(el) {
    var href = el.getAttribute && el.getAttribute('href') || '';
    var i, k;
    for (i = 0; i < BAD_HREFS.length; i++) {
      if (href.indexOf(BAD_HREFS[i]) >= 0) return true;
    }
    // 子级 <use> 的图标 id（探测确认：#sidebar_cloudCollaboration / #sidebar_website / #sidebar_downloadClient）
    var uses = el.querySelectorAll ? el.querySelectorAll('use') : [];
    for (i = 0; i < uses.length; i++) {
      var id = uses[i].getAttribute('href') || uses[i].getAttribute('xlink:href') || '';
      for (k = 0; k < ICON_IDS.length; k++) {
        if (id.indexOf(ICON_IDS[k]) >= 0) return true;
      }
    }
    // 文本兜底（展开型，含「开通会员」）
    var txt = (el.textContent || '').replace(/\s+/g, '');
    if (TARGETS.indexOf(txt) >= 0) return true;
    return false;
  }
  function hidePromos() {
    // 不依赖节点标记 FLAG 早退：Angular 重渲染会创建新节点（无标记），若靠标记就会
    // 漏掉、等下一轮才隐藏 → 用户看到「出现→突然消失」。display:none 重复设置幂等无害。
    // 1) 可点击项（<a>/<button>/<li>）——紧凑型图标项与展开型文字项都在这里
    var links = document.querySelectorAll('a,button,li');
    for (var i = 0; i < links.length; i++) {
      var el = links[i];
      var rect = el.getBoundingClientRect();
      if (!rect || rect.left > 220 || rect.width < 10 || rect.height < 10) continue;
      if (!isBadLink(el)) continue;
      try { el.style.setProperty('display', 'none', 'important'); } catch (e) {}
    }
    // 2) 非链接的纯文字节点（展开型「开通会员」等可能不在 <a> 内）
    var all = document.querySelectorAll('*');
    for (var j = 0; j < all.length; j++) {
      var node = all[j];
      var text = (node.textContent || '').replace(/\s+/g, '').trim();
      if (TARGETS.indexOf(text) < 0) continue;
      var r = node.getBoundingClientRect();
      if (!r || r.left > 220) continue;
      var target = node;
      var p = node.parentElement;
      if (p && (p.textContent || '').replace(/\s+/g, '').length <= text.length + 10) target = p;
      try { target.style.setProperty('display', 'none', 'important'); } catch (e) {}
    }
    // 3) 紧凑型 VIP 小图标：展开型是文字「开通会员」（已被上面隐藏），
    //    紧凑型变成 <img class="vip-icon-collapse">（无文字无 <use>），单独隐藏其图标项容器。
    var vipImgs = document.querySelectorAll('img.vip-icon-collapse, img[src*="vip/common-small"]');
    for (var v = 0; v < vipImgs.length; v++) {
      var vi = vipImgs[v];
      var vt = vi, cur = vi.parentElement, hop = 0;
      // 向上找到尺寸仍是「图标项」的最近祖先（整体隐藏，不留空白占位）
      while (cur && hop++ < 4) {
        var cr = cur.getBoundingClientRect();
        if (cr.width <= 70 && cr.height <= 70 && cr.width >= 12 && cr.height >= 12) vt = cur;
        else break;
        cur = cur.parentElement;
      }
      try { vt.style.setProperty('display', 'none', 'important'); } catch (e) {}
    }
  }

  // ---------- 捕获网页版 user meta（q/u/nn）----------
  // 网页版 getUserMeta() 带易盾 df，能成功；我们的 fetch 缺 df 会拿到 ll/tt/df。
  // hook 住页面自身请求，读取成功响应里的 q/u。
  var capturedUser = null;   // { total, used, name, uid, is_vip, hasPassword }
  var capturedPhone = null;  // { bound, account, tp }

  // 捕获到 user meta 后立刻同步到头像菜单 / 托盘共用的 state.space。
  // 之前只在 refreshState()（1.5s / 60s）里搬一次，重启后首屏常是 null，
  // 导致托盘卡片读到 0GB/未签到。hook 安装早于 state 赋值，故做存在性判断。
  function syncCapturedSpace(url) {
    if (!capturedUser) return;
    if (typeof state === 'undefined' || !state) return;
    state.space = capturedUser;
    if (typeof updateBlock === 'function') updateBlock();
    try {
      if (typeof TRAY_BRIDGE !== 'undefined' && TRAY_BRIDGE && typeof TRAY_BRIDGE.push === 'function')
        TRAY_BRIDGE.push();
    } catch (e) {}
    // user meta 到位说明 cstk/cookie 已就绪，补一次当天签到状态查询。
    // 排除 getSignStatus 自身响应，避免它若带 q/u 时递归。
    if (typeof url !== 'string' || url.indexOf('method=getSignStatus') < 0) {
      try { refreshSignStatus(); } catch (e) {}
    }
  }

  // 解析 VIP 状态：兼容 boolean / 数字 / 字符串（"0" 也是真值，不能直接 !!）。
  // 官方 bundle：vipInfo.is_vip = (userType !== NORM)，另有 is_svip；
  // getUserType() 返回 0=普通 1=VIP 2=SVIP。综合 is_vip/is_svip/userType 判断。
  function parseIsVip(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v === 1 || v === 2;
    if (typeof v === 'string') return v === '1' || v === '2' || v.toLowerCase() === 'true';
    return false;
  }
  function vipFromMeta(d) {
    // 优先显式 is_vip / is_svip
    if (d.is_vip === true || d.is_vip === 1 || d.is_vip === '1' ||
        d.is_svip === true || d.is_svip === 1 || d.is_svip === '1') return true;
    // 退回到 userType（0=NORM 普通）
    if ('userType' in d) return parseIsVip(d.userType);
    return false;
  }

  function captureFromText(url, text) {
    try {
      // 1) user meta：/yws/mapi/user?method=get → q/u/nn/uid/is_vip/password
      if (url.indexOf('/yws/mapi/user') >= 0) {
        var d = JSON.parse(text);
        d = d.data || d;
        if (d && (d.q || d.u)) {
          if (!capturedUser) {
            capturedUser = {
              total: Number(d.q) || 0,
              used: Number(d.u) || 0,
              name: d.nn || '',
              uid: d.uid || '',
              is_vip: vipFromMeta(d),
              hasPassword: typeof d.password === 'string' ? d.password.length > 0 : undefined
            };
          } else {
            // 后续响应刷新用量与额度（头像菜单与托盘卡片共用这份数据，不能冻结在首次捕获值）
            if (d.q || d.u) {
              if (d.q) capturedUser.total = Number(d.q) || 0;
              if (d.u) capturedUser.used = Number(d.u) || 0;
            }
            // 用量到账后立即推给托盘面板，不等 60 秒轮询。
            try { if (window.__ynoteTray) window.__ynoteTray.push(); } catch (e) {}
            if (d.nn && !capturedUser.name) capturedUser.name = d.nn;
            if (d.uid && !capturedUser.uid) capturedUser.uid = d.uid;
            if ('is_vip' in d || 'is_svip' in d || 'userType' in d)
              capturedUser.is_vip = vipFromMeta(d);
            if (typeof d.password === 'string' && capturedUser.hasPassword === undefined)
              capturedUser.hasPassword = d.password.length > 0;
          }
          // 立刻把捕获到的空间数据同步给头像菜单/托盘共用 state，
          // 并补查当天签到状态，不再等 1.5s / 60s 定时器。
          syncCapturedSpace(url);
        }
      }
      // 2) 手机号：/login/acc/auth?method=getTpInfo → isCellphoneBound/cellphoneAccount
      if (url.indexOf('/login/acc/auth') >= 0) {
        var p = JSON.parse(text);
        p = p.data || p;
        if (p && ('isCellphoneBound' in p || 'cellphoneAccount' in p)) {
          capturedPhone = {
            bound: !!p.isCellphoneBound,
            account: p.cellphoneAccount || '',
            tp: p.tp || ''
          };
        }
      }
    } catch (e) {}
  }
  function installXhrHook() {
    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) { this.__ynoteUrl = u; return origOpen.apply(this, arguments); };
    var origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      var self = this;
      this.addEventListener('load', function () {
        if (self.status === 200) captureFromText(self.__ynoteUrl, self.responseText);
      });
      return origSend.apply(this, arguments);
    };
  }
  function installFetchHook() {
    var origFetch = window.fetch;
    if (!origFetch) return;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      return origFetch.apply(this, arguments).then(function (resp) {
        if ((url.indexOf('/yws/mapi/user') >= 0 || url.indexOf('/login/acc/auth') >= 0) && resp.clone) {
          resp.clone().text().then(function (t) { captureFromText(url, t); }).catch(function () {});
        }
        return resp;
      });
    };
  }
  try { installXhrHook(); } catch (e) {}
  try { installFetchHook(); } catch (e) {}

  function probeSpace() { return capturedUser; }

  // ---------- 签到 API ----------
  function cstk() { return cookie('YNOTE_CSTK'); }
  // 平台检测：客户端签到参数（device_type / keyfrom / _platform / _system）按实际平台给出，
  // 服务端凭这些参数识别"这是桌面客户端"（见 docs/checkin-reverse-engineering.md §2.4）。
  // 桌面三端（macOS/Windows/Linux）都复用同一份注入脚本，故用 UA/platform 探测。
  // 只对 Windows / Linux 桌面做差异化；macOS、Android、HarmonyOS 与未知平台一律回退到
  // **已验证**的 Mac 参数（macOS 实测签到成功），避免 Android/鸿蒙（UA 含 Linux 字样）
  // 被误判成 Linux 桌面而改变签到行为。Windows/Linux 参数为按官方客户端约定推导
  // （_platform=pc / linux），真机待验证，服务端若忽略差异则直接沿用 Mac 即可。
  var YNOTE_PLATFORM = (function () {
    var ua = navigator.userAgent || '';
    var plat = navigator.platform || '';
    var isAndroid = /Android/i.test(ua) || /Android/i.test(plat);
    var isHarmony = /HarmonyOS|OpenHarmony|ArkWeb/i.test(ua) || /HarmonyOS/i.test(plat);
    var isWin = /Windows/i.test(ua) || /^Win/i.test(plat);
    var isLinux = (/Linux/i.test(ua) || /Linux/i.test(plat)) && !isAndroid && !isHarmony;
    if (isWin) {
      var m = ua.match(/Windows NT ([\d.]+)/);
      return { dt: 'Windows', _platform: 'pc', _system: 'Windows', os: 'Windows_NT', os_ver: m ? m[1] : '10.0' };
    }
    if (isLinux) {
      return { dt: 'Linux', _platform: 'linux', _system: 'Linux', os: 'Linux', os_ver: '' };
    }
    // 默认 macOS（已验证参数）；Android / HarmonyOS 未差异化，沿用 Mac 参数
    return { dt: 'Mac', _platform: 'mac', _system: 'macOS', os: 'Darwin', os_ver: '23.0' };
  })();
  async function getSignStatus() {
    var r = await fetch(
      '/yws/mapi/user?method=getSignStatus&sev=j1&device_type=' + YNOTE_PLATFORM.dt + '&cstk=' + encodeURIComponent(cstk()),
      { method: 'POST', credentials: 'include', body: '' }
    );
    return await r.json();
  }
  async function doCheckin() {
    var simple = '/yws/mapi/user?method=checkin&sev=j1&device_type=' + YNOTE_PLATFORM.dt + '&cstk=' + encodeURIComponent(cstk());
    var r = await fetch(simple, { method: 'POST', credentials: 'include', body: '' });
    var data = await r.json();
    if (data && data.success === 1) return data;
    var dtl = YNOTE_PLATFORM.dt.toLowerCase();
    var p = new URLSearchParams({
      method: 'checkin', sev: 'j1', cstk: cstk(), requestId: uuid(),
      product: 'YNOTE', device_type: dtl, keyfrom: 'note.8.2.100.' + dtl,
      os: YNOTE_PLATFORM.os, os_ver: YNOTE_PLATFORM.os_ver, vendor: 'website', vendornew: 'website',
      ClientVer: '8.2.100', _appName: 'ynote', _platform: YNOTE_PLATFORM._platform, _system: YNOTE_PLATFORM._system
    });
    var r2 = await fetch('/yws/mapi/user?' + p.toString(), { method: 'POST', credentials: 'include', body: '' });
    return await r2.json();
  }

  // ---------- 额外签到（看视频领空间，method=reward）----------
  // 只在用户显式点击时调用；不自动、不静默。默认关闭且带风险提示。
  var REWARD_PARAMS = 'businessType=ADVERT_VIDEO&businessCode=151';
  async function getRewardStatus() {
    var q = REWARD_PARAMS + '&device_type=' + encodeURIComponent(YNOTE_PLATFORM.dt)
      + '&cstk=' + encodeURIComponent(cstk());
    var r = await fetch('/yws/mapi/user?method=reward&' + q, { method: 'GET', credentials: 'include' });
    var d = await r.json();
    if (d && d.data && typeof d.data.rewarded === 'number') return d.data.rewarded;
    return d && typeof d.rewarded === 'number' ? d.rewarded : null;
  }
  async function claimReward() {
    var q = REWARD_PARAMS + '&cstk=' + encodeURIComponent(cstk());
    var r = await fetch('/yws/mapi/user?method=reward&' + q, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: ''
    });
    return await r.json();
  }

  // ---------- 状态 ----------
  var state = { signed: null, space: null, msg: '', rewarded: null };

  // ---------- 托盘菜单桥（桌面三端菜单栏图标）----------
  // 菜单栏图标的原生菜单要显示账号/空间/签到状态，并支持从菜单直接签到。
  // Rust 侧通过 invoke('tray_state', ...) 接收本端状态去更新菜单；菜单点击时 Rust 调
  // window.__ynoteTray.checkin()/reward() 回到这里执行。非桌面端（鸿蒙/Android）没有
  // __TAURI_INTERNALS__，invoke 自动跳过，不影响原有头像菜单逻辑。
  var TRAY_BRIDGE = (function () {
    function invoke(cmd, payload) {
      try {
        var internals = window.__TAURI_INTERNALS__;
        if (!internals || typeof internals.invoke !== 'function') return;
        internals.invoke(cmd, payload);
      } catch (e) {}
    }
    function payload() {
      var s = state.space || {};
      return {
        name: s.name || (cookie('P_INFO') ? '有道用户' : '有道云笔记'),
        vip: !!s.is_vip,
        used: Number(s.used) || 0,
        total: Number(s.total) || 0,
        signed: state.signed === true,
        signedUnknown: state.signed === null,
        rewarded: state.rewarded === 1,
        rewardUnknown: state.rewarded === null,
        extra: SETTINGS.extraCheckin(),
        msg: state.msg || ''
      };
    }
    function push() { invoke('tray_state', payload()); }
    function snapshot() { try { return payload(); } catch (e) { return null; } }
    function applyCheckin(res) {
      if (res && res.success === 1) {
        state.signed = true;
        state.msg = '签到成功 +' + fmtMB(res.space || 2097152);
        if (state.space && res.space) state.space.total += Number(res.space);
      } else {
        state.msg = '签到：' + JSON.stringify(res).slice(0, 40);
      }
      push();
      updateBlock();
    }
    function applyReward(res) {
      if (res && res.success === 1) {
        state.rewarded = 1;
        state.msg = '额外签到成功 +' + fmtMB(res.space || 1048576);
        if (state.space && res.space) state.space.total += Number(res.space);
      } else {
        state.msg = '额外签到：' + JSON.stringify(res).slice(0, 40);
      }
      push();
      updateBlock();
    }
    return {
      push: push,
      snapshot: snapshot,
      checkin: function () {
        return doCheckin().then(applyCheckin).catch(function () {
          state.msg = '签到失败'; push(); updateBlock();
        });
      },
      reward: function () {
        return claimReward().then(applyReward).catch(function () {
          state.msg = '额外签到失败'; push(); updateBlock();
        });
      }
    };
  })();
  window.__ynoteTray = TRAY_BRIDGE;

  function refreshState() {
    state.space = probeSpace();
    refreshSignStatus();
    if (SETTINGS.extraCheckin()) {
      getRewardStatus().then(function (v) {
        if (state.rewarded !== v) { state.rewarded = v; TRAY_BRIDGE.push(); updateBlock(); }
      }).catch(function () { state.rewarded = null; });
    } else {
      state.rewarded = null;
    }
    TRAY_BRIDGE.push(); // 同步给托盘菜单
  }

  // 查询当天签到状态：异步到账后同步给头像菜单和托盘。
  // 抽出成独立函数，供 refreshState() 与捕获到 user meta 时共用。
  function refreshSignStatus() {
    getSignStatus().then(function (st) {
      state.signed = st && st.isSignIn === 1;
      TRAY_BRIDGE.push();
      updateBlock();
    }).catch(function () { state.signed = null; });
  }

  // ---------- 插入原生菜单 ----------
  // 网页版头像菜单项：消息通知 / 个人信息 / 主题模式 / 账号设置 / 导入笔记 / 帮助中心 / 退出登录
  // 用文字锚点 + 容器尺寸定位，不依赖 ul/li 标签名（Angular 编译后结构不确定）。
  var ANCHORS = ['消息通知', '个人信息', '主题模式', '账号设置', '导入笔记', '帮助中心', '退出登录'];

  function findLeafByText(text) {
    var all = document.querySelectorAll('div,span,li,a,p');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      // 叶子级：自身文字精确等于锚点（允许前后空白）
      if ((el.textContent || '').trim() === text && el.children.length === 0) return el;
    }
    return null;
  }

  // 定位"消息通知"这一菜单项（菜单第一项），返回 {parent, before} 供 insertBefore。
  // 不猜容器、不靠宽高范围——直接插在第一项前面，必然落在菜单顶部。
  function findMenuInsertPoint() {
    // 先确认菜单确实展开（"退出登录"叶子可见）
    var logout = findLeafByText('退出登录');
    if (!logout) return null;
    var lr = logout.getBoundingClientRect();
    if (lr.width === 0 || lr.height === 0) return null;

    var leaf = findLeafByText('消息通知');
    if (!leaf) return null;
    // 往上找代表"单个菜单项"的元素：横向撑满、高度 20~60px
    var item = leaf;
    for (var d = 0; d < 5 && item && item.parentElement; d++) {
      var r = item.getBoundingClientRect();
      if (r.width >= 100 && r.height >= 20 && r.height <= 60) {
        return { parent: item.parentElement, before: item };
      }
      item = item.parentElement;
    }
    return null;
  }

  // 检测深色主题：读取相邻菜单项「消息通知」的实际文字颜色亮度。
  // 文字越亮(rgb 接近白) → 深色背景 → 深色主题。返回 true/false。
  function isDarkTheme() {
    // 网页主题由 Angular 组件上的 .theme-dark / .theme-light class 控制（bundle 逆向确认），
    // 这是稳定标记，不随头像菜单展开/收起动画变化，避免主题签名抖动造成重建闪烁。
    if (document.querySelector('.theme-dark')) return true;
    if (document.querySelector('.theme-light')) return false;
    // 回退：看 body 背景
    var bc = getComputedStyle(document.body).backgroundColor;
    var m = bc.match(/\d+/g);
    if (m && m.length >= 3) return ( parseInt(m[0]) + parseInt(m[1]) + parseInt(m[2]) ) / 3 < 128;
    return false;
  }

  function buildBlock() {
    var dark = isDarkTheme();
    var T = dark
      ? { blockBg: 'rgba(255,255,255,.05)', border: '#3a3a3a', name: '#e8e8e8',
          sub: '#a0a0a0', track: '#4a4a4a', btnOff: '#5a5a5a', msg: '#4caf78', vip: '#e6c15a' }
      : { blockBg: 'linear-gradient(135deg,#f7f3ff,#eef5ff)', border: '#eee', name: '#333',
          sub: '#666', track: '#e0e0e0', btnOff: '#9e9e9e', msg: '#27ae60', vip: '#b8860b' };

    var li = document.createElement('div');
    li.id = BLOCK_ID;
    li.setAttribute('style',
      'list-style:none;padding:10px 14px;margin:0 0 4px;border-bottom:1px solid ' + T.border + ';' +
      'background:' + T.blockBg + ';font-family:-apple-system,"PingFang SC",sans-serif;' +
      'width:auto;box-sizing:border-box;cursor:default;');

    var space = state.space;
    var name = space && space.name ? space.name : (cookie('P_INFO') ? '有道用户' : '有道云笔记');
    // VIP 徽章仅当用户确实是 VIP 时显示（此前写死，非 VIP 也显示）。
    var vipBadge = (space && space.is_vip)
      ? '<span style="font-size:9px;color:' + T.vip + ';border:1px solid ' + T.vip + ';border-radius:3px;padding:0 3px;line-height:13px">VIP</span>'
      : '';
    var nameHtml =
      '<div style="display:flex;align-items:center;gap:5px;font-size:13px;font-weight:600;color:' + T.name + '">' +
      '<span>' + escapeHtml(name) + '</span>' + vipBadge + '</div>';

    var spaceHtml = '';
    if (space && space.total > 0) {
      var pct = Math.min(100, Math.round(space.used / space.total * 100));
      spaceHtml =
        '<div style="font-size:11px;color:' + T.sub + ';margin:5px 0 3px">' +
        fmtGB(space.used) + ' / ' + fmtGB(space.total) + '</div>' +
        '<div style="height:4px;background:' + T.track + ';border-radius:2px;overflow:hidden">' +
        '<div style="height:100%;width:' + pct + '%;background:' + (pct >= 80 ? '#e67e22' : '#4a90e2') + '"></div></div>';
    }

    var label = state.signed === null ? '查询中…' : (state.signed ? '已签到' : '签到');
    var btnStyle = state.signed
      ? 'background:' + T.btnOff + ';cursor:default'
      : 'background:#2ecc71;cursor:pointer';
    var btnHtml =
      '<button type="button" data-ynote-checkin="1" style="margin-top:8px;width:100%;border:0;border-radius:4px;' +
      'padding:5px;color:#fff;font-size:12px;' + btnStyle + '"' +
      (state.signed ? ' disabled' : '') + '>' + label + '</button>';

    // 额外签到：仅在设置开启时显示；默认关闭 + 风险提示。
    var extraHtml = '';
    if (SETTINGS.extraCheckin()) {
      var rewardLabel = state.rewarded === 1 ? '今日已领取' : (state.rewarded === null ? '查询额外签到…' : '额外签到 +1MB');
      var rewardDisabled = (state.rewarded === 1 || state.rewarded === null || !state.signed);
      extraHtml =
        '<div style="font-size:10px;color:#e67e22;margin-top:7px;line-height:1.4">⚠ 额外签到绕过官方广告流程，有账号风险，请谨慎使用</div>'
        + '<button type="button" data-ynote-reward="1" style="margin-top:5px;width:100%;border:0;border-radius:4px;'
        + 'padding:5px;color:#fff;font-size:12px;'
        + (rewardDisabled ? 'background:' + T.btnOff + ';cursor:default' : 'background:#f39c12;cursor:pointer') + '"'
        + (rewardDisabled ? ' disabled' : '') + '>' + rewardLabel + '</button>';
    }

    var msgHtml = state.msg ? '<div style="font-size:11px;color:' + T.msg + ';margin-top:5px">' + escapeHtml(state.msg) + '</div>' : '';

    li.innerHTML = nameHtml + spaceHtml + btnHtml + extraHtml + msgHtml;
    return li;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // 计算当前应渲染内容的签名：数据 + 主题。只有签名变化才重建，避免无谓 remove/insert 造成闪烁。
  function blockSig() {
    var s = state;
    var spacePart = s.space ? (s.space.name || '') + '|' + (s.space.used || 0) + '|' + (s.space.total || 0) : '';
    return [s.signed, s.msg || '', spacePart, s.rewarded,
      SETTINGS.extraCheckin() ? 'x' : '-', isDarkTheme() ? 'd' : 'l'].join('~~');
  }

  function updateBlock() {
    var point = findMenuInsertPoint();
    var existing = document.getElementById(BLOCK_ID);
    var sig = blockSig();

    // 菜单收起时不主动 remove：块会随菜单容器一起隐藏；若此时 remove，展开动画中
    // findMenuInsertPoint 时有时无，会造成 remove/insert 抖动（用户看到的"一闪而过"）。
    // 菜单展开后下面的幂等/重建逻辑会自动把它放回正确位置。
    if (!point) return;

    // 幂等：块已在正确位置且内容/主题未变 → 什么都不做（消除闪烁的关键）。
    if (existing && existing.__sig === sig && existing.nextSibling === point.before && existing.parentNode === point.parent) {
      return;
    }

    // 确实需要重建：先移除旧的，再插入新的。
    if (existing) existing.remove();
    var block = buildBlock();
    block.__sig = sig;
    point.parent.insertBefore(block, point.before);
  }

  function onCheckinClick(e) {
    var rewardBtn = e.target.closest ? e.target.closest('[data-ynote-reward]') : null;
    if (rewardBtn) {
      if (rewardBtn.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      rewardBtn.disabled = true;
      rewardBtn.textContent = '领取中…';
      claimReward().then(function (res) {
          if (res && res.success === 1) {
            state.rewarded = 1;
            state.msg = '额外签到成功 +' + fmtMB(res.space || 1048576);
            if (state.space && res.space) state.space.total += Number(res.space);
          } else {
            state.msg = '额外签到：' + JSON.stringify(res).slice(0, 40);
          }
          TRAY_BRIDGE.push();
          updateBlock();
        }).catch(function () {
          state.msg = '额外签到失败';
          TRAY_BRIDGE.push();
          updateBlock();
        });
      return;
    }
    var btn = e.target.closest ? e.target.closest('[data-ynote-checkin]') : null;
    if (!btn || btn.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    btn.disabled = true;
    btn.textContent = '签到中…';
    doCheckin().then(function (res) {
      if (res && res.success === 1) {
        state.signed = true;
        state.msg = '签到成功 +' + fmtMB(res.space || 2097152);
        if (state.space && res.space) state.space.total += Number(res.space);
      } else {
        state.msg = '签到：' + JSON.stringify(res).slice(0, 40);
      }
      TRAY_BRIDGE.push();
      updateBlock();
    }).catch(function (err) {
      state.msg = '签到失败';
      TRAY_BRIDGE.push();
      updateBlock();
    });
  }

  // ---------- 删除头像菜单中的「账号信息 / 账号设置」项 ----------
  // 用户要求移除该项：找到可见叶子后向上定位到菜单项容器整体隐藏。
  // Angular 重渲染会重建菜单，故在 observer/poll 中反复调用（幂等，不反复改 DOM）。
  var ACCT_HIDDEN_FLAG = '__ynoteAcctItemHidden';
  function hideAccountItem() {
    var texts = ['账号设置', '账号信息'];
    var all = document.querySelectorAll('div,span,li,a,p');
    for (var i = 0; i < all.length; i++) {
      var leaf = all[i];
      if (leaf.children.length !== 0) continue;
      var t = (leaf.textContent || '').trim();
      if (texts.indexOf(t) < 0) continue;
      var lr = leaf.getBoundingClientRect();
      if (lr.width === 0 || lr.height === 0) continue; // 跳过隐藏的模板副本
      // 向上找到「菜单项」容器（横向撑满、高 20~60）
      var item = leaf;
      for (var d = 0; d < 5 && item && item.parentElement; d++) {
        var ir = item.getBoundingClientRect();
        if (ir.width >= 100 && ir.height >= 20 && ir.height <= 60) break;
        item = item.parentElement;
      }
      if (item && !item[ACCT_HIDDEN_FLAG]) {
        try { item.style.setProperty('display', 'none', 'important'); item[ACCT_HIDDEN_FLAG] = true; } catch (e) {}
      }
      return;
    }
  }

  // ---------- 登录页精简：只保留中间白卡片（功能全部保留） ----------
  // 登录页是服务端独立页（/signIn/index.html），结构类名稳定：
  //   .bg（浅蓝渐变+云朵+logo） .hd（首页|多平台下载导航） .ft（版权）
  //   .bd > .login-main（白卡片，含手机号/邮箱/二维码/第三方/注册全部功能，保留）
  // 隐藏外围三层 + body 透明，配合 Rust 透明窗口 + on_page_load 缩窗，
  // 让标题栏正好贴合白卡片；卡片内部 DOM 一个都不动，功能完整保留。

  // 官方 logo 图标 SVG（从登录页 .bg-logo 提取的前 4 个 path，即蓝色圆角方块+白色笔），
  // 放大到 64×64 居中显示，下方配「有道云笔记」文字，仿官方客户端登录页。
  var LOGO_SVG = '<svg viewBox="0 0 30 32" width="64" height="64" xmlns="http://www.w3.org/2000/svg">'
    + '<path fill-rule="evenodd" clip-rule="evenodd" d="M6.39293 1.15527H23.296C26.8267 1.15527 29.6889 4.01749 29.6889 7.54816V24.4513C29.6889 27.9819 26.8267 30.8442 23.296 30.8442H6.39293C2.86226 30.8442 0 27.9819 0 24.4513V7.54816C0 4.01749 2.86226 1.15527 6.39293 1.15527Z" fill="#5B89FE"/>'
    + '<path opacity="0.8" fill-rule="evenodd" clip-rule="evenodd" d="M23.3102 14.9689L15.5697 22.7094C15.4097 22.8694 15.1964 22.9689 14.976 22.9831L8.36972 23.4844C8.08172 23.5058 7.82219 23.3991 7.63374 23.2107C7.44885 23.0258 7.33862 22.7627 7.35996 22.4747L7.8613 15.8685C7.87552 15.6445 7.97504 15.4311 8.13504 15.2711L15.8791 7.52711C16.2453 7.16089 16.839 7.16089 17.2053 7.52711L23.3137 13.6356C23.68 14.0053 23.68 14.5991 23.3102 14.9689Z" fill="white"/>'
    + '<path fill-rule="evenodd" clip-rule="evenodd" d="M20.2594 10.5852L7.63011 23.2145C7.47011 23.0011 7.43452 23.0083 7.37763 22.7558C7.3563 22.667 7.34921 22.5745 7.35632 22.4785L7.85767 15.8723C7.87189 15.6483 7.97145 15.4349 8.13145 15.2749L15.9145 7.49182C16.2594 7.14693 16.8176 7.14693 17.1661 7.49182L20.2594 10.5852Z" fill="white"/>'
    + '<path fill-rule="evenodd" clip-rule="evenodd" d="M7.6301 23.2144C7.45943 23.0259 7.43451 23.0082 7.37762 22.7557L7.6301 23.2144Z" fill="white"/>'
    + '</svg>';
  var LOGO_FLAG = '__ynoteLoginLogo';

  // 在卡片顶部插入 logo（图标+文字）。
  // 两档都插入同一个 DOM，显隐/定位/缩放全部由上面双套 CSS 按 data-ynote-mode 控制，
  // 切换时只翻属性、零 JS 副作用——这是能原地切换而不重载的关键。
  function injectLoginLogo(card) {
    if (card[LOGO_FLAG]) return;
    try {
      var wrap = document.createElement('div');
      wrap.className = 'ynote-login-logo-wrap';
      var logo = document.createElement('div');
      logo.className = 'ynote-login-logo';
      logo.innerHTML = LOGO_SVG
        + '<div style="margin-top:10px;font-size:20px;font-weight:600;color:#333;-webkit-user-select:none;user-select:none;">有道云笔记</div>';
      wrap.appendChild(logo);
      card.insertBefore(wrap, card.firstChild);
      card[LOGO_FLAG] = true;
    } catch (e) {}
  }

  /**
   * 登录页精简：DOM 一次性准备（两档共用），视觉差异全交给双套 CSS。
   * - 卡片档：CSS 隐藏蓝云背景 .bg + 外围 .hd/.ft/.login-top，body 透明、卡片贴窗口。
   * - 官方档：CSS 保留蓝云背景，只隐藏 .hd/.ft，官方居中布局不动，隐藏注入 logo、
   *   显示官方 logo。
   * 切换只翻 <html data-ynote-mode>，不需要重新删建 DOM。
   * 两档都完整保留卡片内登录能力（手机号 / 邮箱 / 扫码 / 第三方 / 注册）。
   */
  function tidyLoginPage() {
    var card = document.querySelector('.login-main');
    if (!card) return; // 不是登录页
    injectLoginLogo(card);
    // 两档都把官方 .bg-logo 搬进卡片顶部：卡片档由 CSS 隐藏它（改用注入 logo），
    // 官方档显示它。搬移动作幂等，且只做一次，切换时不再动 DOM。
    try {
      var bgLogo = document.querySelector('.bg-logo');
      if (bgLogo && !card.contains(bgLogo) && !card.querySelector('.ynote-official-logo')) {
        bgLogo.classList.add('ynote-official-logo');
        bgLogo.style.setProperty('position', 'absolute', 'important');
        bgLogo.style.setProperty('left', '50%', 'important');
        bgLogo.style.setProperty('top', '22px', 'important');
        bgLogo.style.setProperty('transform', 'translateX(-50%)', 'important');
        bgLogo.style.setProperty('margin', '0', 'important');
        card.appendChild(bgLogo);
      }
    } catch (e) {}
  }

  // ---------- 初始化 ----------
  // 左下角视图切换栏（.view-container，官方 app-view-toggle）前面插入「后退/刷新」两个按钮，
  // 与官方三个按钮（.btn-column，24×24，inline-flex 居中，border-radius 4px）风格一致。
  // 5 个按钮统一间距、整体左右居中。
  var NAV_FLAG = '__ynoteNavBtns';
  var NAV_SVG_BACK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" '
    + 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M19 12H5M12 19l-7-7 7-7"/></svg>';
  var NAV_SVG_REFRESH = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" '
    + 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
  function injectNavButtons() {
    // 展开态与紧凑态是两个独立的 .view-container（分别在 .expand-layout / .collapse-layout 内），
    // 必须遍历全部，只取第一个会导致紧凑态没有按钮。
    var boxes = document.querySelectorAll('.view-container');
    if (!boxes.length) return;
    // 布局交给样式表按「展开/紧凑」两种模式分别处理，绝不写内联 !important
    // （内联会压掉官方 .sidebar .collapse-layout .view-container{flex-direction:column-reverse}）。
    if (!window.__ynoteNavStyle) {
      var st = document.createElement('style');
      st.textContent =
        // 展开态：横排、等距、整体居中
        '.view-container{display:flex !important;align-items:center !important;'
        + 'justify-content:center !important;gap:6px !important;}'
        + '.view-container .btn-column{margin:0 !important;}'
        + '.view-container .ynote-nav-btn{color:var(--text-3,#666);}'
        // 紧凑态：官方是竖排（column-reverse），只调间距与居中，不改方向
        + '.sidebar .collapse-layout .view-container{flex-direction:column-reverse !important;'
        + 'justify-content:flex-start !important;gap:4px !important;}'
        + '.sidebar .collapse-layout .view-container .btn-column{margin:0 !important;}'
        // 官方 footer 固定 height:76px（且 .sidebar-collapse-content-item 还写死 34px），
        // 只够放 2 个按钮；多 2 个会被裁掉。改为自适应高度，分割线随之上移。
        + '.sidebar .collapse-layout .sidebar-collapse-footer-view{height:auto !important;'
        + 'min-height:76px !important;padding-top:10px !important;padding-bottom:10px !important;}';
      (document.head || document.documentElement).appendChild(st);
      window.__ynoteNavStyle = true;
    }

    function makeBtn(svg, title, onClick) {
      var b = document.createElement('div');
      b.className = 'btn-column ynote-nav-btn';
      b.setAttribute('title', title);
      b.style.cssText = 'width:24px;height:24px;display:inline-flex;justify-content:center;'
        + 'align-items:center;border-radius:4px;cursor:pointer;box-sizing:border-box;'
        + 'flex:none;';
      b.innerHTML = svg;
      b.addEventListener('mouseenter', function () { b.style.background = 'var(--fill-2, rgba(0,0,0,.06))'; });
      b.addEventListener('mouseleave', function () { b.style.background = ''; });
      b.addEventListener('click', onClick);
      return b;
    }
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      if (box[NAV_FLAG]) continue;
      box.insertBefore(makeBtn(NAV_SVG_BACK, '后退', function () {
        try { history.back(); } catch (e) {}
      }), box.firstChild);
      box.insertBefore(makeBtn(NAV_SVG_REFRESH, '刷新', function () {
        try { location.reload(); } catch (e) {}
      }), box.children[1] || null);
      box[NAV_FLAG] = true;
    }
  }

  // ---------- 增强功能设置（左侧栏入口 + 面板）----------
  // 严格锚点：只认可见的「回收站/垃圾箱/Trash」整行，且所在容器足够大才注入。
  // 找不到锚点就宁可不显示，避免旧版把入口插进最左侧窄栏的问题。
  var SETTINGS_ID = '__ynotePowerSettings';
  var SETTINGS_PANEL_ID = '__ynotePowerSettingsPanel';
  var SETTINGS_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" '
    + 'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<circle cx="12" cy="12" r="3"></circle>'
    + '<path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06-.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.56 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"></path>'
    + '</svg>';

  function isOwnedSettingsNode(node) {
    while (node && node.nodeType === 1) {
      if (node.id === SETTINGS_ID || node.id === SETTINGS_PANEL_ID) return true;
      if (node.dataset && node.dataset.ynoteSettingsOwned === '1') return true;
      node = node.parentNode;
    }
    return false;
  }
  function markOwnedSettings(node) {
    if (node && node.dataset) node.dataset.ynoteSettingsOwned = '1';
    return node;
  }
  function findTrashRow() {
    var roots = document.querySelectorAll('[class*="sidebar"],[class*="side-bar"]');
    for (var r = 0; r < roots.length; r++) {
      var root = roots[r];
      var rect = root.getBoundingClientRect();
      // 旧版用 40px 宽度门槛，误插最左窄栏；这里只认真正的侧栏主体。
      if (rect.width < 150 || rect.height < 300) continue;
      var leaves = root.querySelectorAll('a,button,li,span,div');
      for (var i = 0; i < leaves.length; i++) {
        var leaf = leaves[i];
        if (leaf.children.length || isOwnedSettingsNode(leaf)) continue;
        var text = (leaf.textContent || '').replace(/\s+/g, '');
        if (text !== '回收站' && text !== '垃圾箱' && text !== 'Trash') continue;
        var lr = leaf.getBoundingClientRect();
        if (lr.width === 0 || lr.height === 0) continue;
        var row = leaf;
        for (var d = 0; d < 6 && row && row !== root; d++) {
          var rr = row.getBoundingClientRect();
          if (rr.width >= 120 && rr.height >= 24 && rr.height <= 60 && row.parentElement) return row;
          row = row.parentElement;
        }
      }
    }
    // 紧凑侧栏没有可见文字，回落到图标识别。
    return findCompactTrashRow();
  }
  // 紧凑侧栏：回收站是 34×34 的 .sidebar-collapse-content-item，无可见文字，
  // 靠 yTooltipTitle/title/aria-label 或 <use> 的 href 识别。只认官方紧凑项，避免误插窄栏。
  function findCompactTrashRow() {
    var items = document.querySelectorAll('.sidebar-collapse-content-item');
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (isOwnedSettingsNode(item)) continue;
      var r = item.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.width > 80 || r.height > 80) continue;
      var label = (item.getAttribute('yTooltipTitle') || '') + ' '
        + (item.getAttribute('title') || '') + ' '
        + (item.getAttribute('aria-label') || '') + ' '
        + (item.getAttribute('yTooltipContent') || '');
      var uses = item.querySelectorAll('use');
      for (var j = 0; j < uses.length; j++) {
        label += ' ' + (uses[j].getAttribute('href') || '') + ' '
          + (uses[j].getAttribute('xlink:href') || '');
      }
      if (/回收站|垃圾箱|trash|recycle/i.test(label)) return item;
    }
    return null;
  }
  function isCompactRow(row) {
    if (!row) return false;
    var cls = ' ' + (row.className || '') + ' ';
    if (cls.indexOf(' sidebar-collapse-content-item ') >= 0) return true;
    var rr = row.getBoundingClientRect();
    return rr.width > 0 && rr.width < 80;
  }
  function panelHtml() {
    return '<div data-ynote-settings-drag="1" style="display:flex;align-items:center;justify-content:space-between;'
      + 'margin:-16px -16px 12px;padding:12px 16px 0;cursor:move;user-select:none;'
      + 'border-radius:10px 10px 0 0;">'
      + '<strong style="font-size:15px">增强功能设置</strong>'
      + '<button type="button" data-ynote-settings-close="1" style="border:0;background:transparent;'
      + 'font-size:18px;cursor:pointer;color:inherit">×</button></div>'
      + '<label style="display:flex;align-items:center;gap:8px;margin:10px 0;cursor:pointer">'
      + '<input type="checkbox" data-ynote-setting="lock"' + (SETTINGS.lockPreview() ? ' checked' : '') + '>'
      + '<span>锁定 Markdown 预览模式</span></label>'
      + '<div style="font-size:11px;opacity:.7;margin:-6px 0 14px 24px">开启后始终以预览模式打开 Markdown</div>'
      + '<label style="display:flex;align-items:center;gap:8px;margin:10px 0;cursor:pointer">'
      + '<input type="checkbox" data-ynote-setting="extra"' + (SETTINGS.extraCheckin() ? ' checked' : '') + '>'
      + '<span>额外签到入口（默认关闭）</span></label>'
      + '<div style="font-size:11px;color:#e67e22;margin:0 0 10px 24px;line-height:1.5">'
      + '⚠ 额外签到会绕过官方广告流程，有账号风险；开启后仍需手动点击才会领取。</div>'
      ;
  }
  function openSettingsPanel() {
    var old = document.getElementById(SETTINGS_PANEL_ID);
    if (old) { old.remove(); return; }
    var panel = markOwnedSettings(document.createElement('div'));
    panel.id = SETTINGS_PANEL_ID;
    // 定位样式必须放在 panel 本体（旧下载面板的做法）：内层再包定位 div 会导致 left/top 改不到元素。
    panel.setAttribute('style',
      'position:fixed;z-index:2147483647;left:0;top:0;'
      + 'width:340px;max-width:calc(100vw - 48px);'
      + 'background:var(--bg-body,#fff);color:var(--text-primary,#333);'
      + 'border:1px solid var(--border-color,#ddd);border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.22);'
      + 'padding:16px;font-family:inherit;font-size:13px;');
    panel.innerHTML = panelHtml();
    document.body.appendChild(panel);
    // 默认居中：用真实渲染尺寸算中心。拖动沿用旧版「正在下载」面板的可行写法。
    var box = panel.getBoundingClientRect();
    panel.style.left = Math.max(0, (window.innerWidth - box.width) / 2) + 'px';
    panel.style.top = Math.max(0, (window.innerHeight - box.height) / 2) + 'px';
    var drag = panel.querySelector('[data-ynote-settings-drag]');
    if (drag) drag.addEventListener('mousedown', function (e) {
      if (e.target.getAttribute && e.target.getAttribute('data-ynote-settings-close')) return;
      e.preventDefault();
      var startX = e.clientX, startY = e.clientY, box = panel.getBoundingClientRect();
      var ox = box.left, oy = box.top;
      function move(ev) {
        panel.style.left = Math.max(0, Math.min(window.innerWidth - box.width, ox + ev.clientX - startX)) + 'px';
        panel.style.top = Math.max(0, Math.min(window.innerHeight - 40, oy + ev.clientY - startY)) + 'px';
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    panel.addEventListener('change', function (e) {
      var key = e.target && e.target.getAttribute && e.target.getAttribute('data-ynote-setting');
      if (key === 'lock') {
        SETTINGS.setLockPreview(!!e.target.checked);
        try { window.localStorage.setItem('md_mode', e.target.checked ? '3' : '1'); } catch (err) {}
      } else if (key === 'extra') {
        SETTINGS.setExtraCheckin(!!e.target.checked);
        if (!e.target.checked) { state.rewarded = null; updateBlock(); }
        else { refreshState(); }
      }
    });
  }
  function injectSettingsEntry() {
    if (location.href.indexOf('/signIn') !== -1) return;
    var existing = document.getElementById(SETTINGS_ID);
    var row = findTrashRow();
    if (!row || !row.parentNode) {
      if (existing) existing.remove();
      return;
    }
    var parent = row.parentNode;
    var compact = isCompactRow(row);
    if (existing && existing.parentNode === parent && existing.previousSibling === row
        && isCompactRow(existing) === compact) {
      existing.setAttribute('title', '增强功能设置');
      return;
    }
    if (existing) existing.remove();
    var entry = markOwnedSettings(document.createElement('div'));
    entry.id = SETTINGS_ID;
    entry.setAttribute('role', 'button');
    entry.setAttribute('title', '增强功能设置');
    if (compact) {
      // 紧凑侧栏：34×34 纯图标，复用官方 .sidebar-collapse-content-item 样式，不写文字。
      entry.className = 'sidebar-collapse-content-item';
      entry.style.cssText = 'display:flex;align-items:center;justify-content:center;'
        + 'box-sizing:border-box;width:34px;height:34px;min-height:34px;'
        + 'margin:2px auto;padding:0;border-radius:4px;cursor:pointer;';
      entry.innerHTML = SETTINGS_SVG;
      var svg = entry.querySelector('svg');
      if (svg) { svg.setAttribute('width', '16'); svg.setAttribute('height', '16'); }
    } else {
      entry.className = row.className || '';
      entry.style.cssText = row.style.cssText
        + ';display:flex;align-items:center;box-sizing:border-box;width:100%;height:36px;'
        + 'line-height:36px;cursor:pointer;';
      entry.innerHTML = SETTINGS_SVG + '<span style="margin-left:8px">增强功能设置</span>';
    }
    entry.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openSettingsPanel();
    });
    parent.insertBefore(entry, row.nextSibling);
  }

  function init() {
    if (!document.body) { setTimeout(init, 50); return; }
    hidePromos();
    hideAccountItem();
    tidyLoginPage();
    injectNavButtons();
    injectSettingsEntry();
    // 签到状态依赖 cstk/cookie 就绪，首次延后 1.5s；logo/隐藏外围不等它。
    setTimeout(refreshState, 1500);
    setInterval(refreshState, 60000);

    // 关键：Angular 重渲染会新建 DOM 节点（无我们的隐藏标记），若只靠定时器轮询，
    // 新节点会在「出现」后等到下一轮才被隐藏 → 用户看到「出现→突然消失」闪烁。
    // 用 MutationObserver 在节点插入后同一帧内合帧隐藏，肉眼看不到空档。
    // rAF 合帧避免每次 mutation 都全量遍历（性能）；一帧 ≤16ms，远快于人的感知。
    var scheduled = false;
    function applyAll() {
      scheduled = false;
      hidePromos();
      hideAccountItem();
      tidyLoginPage();
      injectNavButtons();
      injectSettingsEntry();
      // 防止官方脚本把 document.title 改回去（仅卡片档：桌面 Overlay 标题栏会显示文字）。
      // 运行时读当前模式，切到官方档后不再清空，标题恢复官方值。
      if (isCard() && location.href.indexOf('/signIn') !== -1 && document.title !== '') {
        try { document.title = ''; } catch (e) {}
      }
      if (findMenuInsertPoint()) updateBlock();
    }
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      (window.requestAnimationFrame || function (f) { setTimeout(f, 16); })(applyAll);
    }
    var obs = new MutationObserver(schedule);
    obs.observe(document.body, { childList: true, subtree: true });

    // 低频兜底：DOM 静止时 observer 不触发；500ms 校准一次，幂等无副作用。
    setInterval(applyAll, 500);

    // 事件委托：签到按钮、额外签到、设置面板关闭按钮
    document.addEventListener('click', function (e) {
      var close = e.target.closest ? e.target.closest('[data-ynote-settings-close]') : null;
      if (close) {
        e.preventDefault();
        e.stopPropagation();
        var p = document.getElementById(SETTINGS_PANEL_ID);
        if (p) p.remove();
        return;
      }
      onCheckinClick(e);
    }, true);
  }

  // 尽早初始化：早期 CSS 已在文档创建时隐藏外围，logo 由 MutationObserver
  // 在 .login-main 出现的同一帧插入。固定 3 秒延迟会导致「先无 logo → 后出现」闪现。
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

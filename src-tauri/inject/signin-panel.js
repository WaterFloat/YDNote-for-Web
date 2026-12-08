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

  // ---------- 登录页外围元素：尽早用 CSS 隐藏，避免 DOM 渲染闪现 ----------
  // initialization_script 在文档创建时、任何 DOM 节点出现之前执行。
  // 这里先注入 <style>，CSS 规则对随后插入的 .bg/.hd/.ft 立即生效，
  // 不会出现「先显示完整网页再被 JS 隐藏」的闪现。
  // 只在登录页注入：initialization_script 在每次文档创建时执行，
  // 此刻 location.href 已是目标页 URL。登录页直接无条件隐藏外围（CSS 先于 DOM 生效），
  // 主界面 /web/ 不注入，不影响正常页面。
  (function earlyLoginCss() {
    try {
      var href = location.href || '';
      if (href.indexOf('/signIn') === -1) return; // 非登录页，不注入
      var css = ''
        + 'html,body{background:transparent !important;overflow:hidden !important;margin:0 !important;padding:0 !important;width:100% !important;height:100% !important;}'
        + '.bg,.hd,.ft{display:none !important;}'
        // 官方 CSS 有 .bd .login-main{margin-top:60px/30px !important}，需同等或更高特异性覆盖
        + 'body .bd .login-main,body .login-main{margin:0 !important;margin-top:0 !important;}'
        + 'body .bd{padding:0 !important;margin:0 !important;height:100% !important;display:block !important;}';

      // 登录页完整隐藏：.login-main 是白卡片，其余外围元素全隐藏
      css += '.login-top{display:none !important;}';

      // 上面 CSS 一解析即生效，杜绝「先完整显示再隐藏」的闪现。
      var style = document.createElement('style');
      style.setAttribute('data-ynote-login-css', '1');
      var txt = document.createTextNode(css);
      style.appendChild(txt);
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}
  })();

  // ---------- 强制 MD 文件恒为「预览模式」----------
  // 逆向 bundle：MD 模式存 localStorage["md_mode"]，枚举 "1"=分屏编辑 "2"=所见即所得 "3"=预览(View)。
  // resetEditorMode() 在每次打开 MD 时执行 localStorage.getItem("md_mode") 决定模式，
  // 所以记住了上次模式。劫持 getItem→恒返回 "3"、setItem→恒写入 "3"，全链路锁定预览。
  // 副作用：当前会话里手动切换模式写入的 md_mode 被强制为 "3"，下次打开必然预览（这正是需求）。
  (function forceMdPreviewMode() {
    var KEY = 'md_mode', VIEW = '3';
    try {
      var origGet = Storage.prototype.getItem;
      Storage.prototype.getItem = function (k) {
        return (k === KEY) ? VIEW : origGet.call(this, k);
      };
      var origSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        return origSet.call(this, k, (k === KEY ? VIEW : v));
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
            // 后续响应补齐字段
            if (d.nn && !capturedUser.name) capturedUser.name = d.nn;
            if (d.uid && !capturedUser.uid) capturedUser.uid = d.uid;
            if ('is_vip' in d || 'is_svip' in d || 'userType' in d)
              capturedUser.is_vip = vipFromMeta(d);
            if (typeof d.password === 'string' && capturedUser.hasPassword === undefined)
              capturedUser.hasPassword = d.password.length > 0;
          }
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

  // ---------- 状态 ----------
  var state = { signed: null, space: null, msg: '' };
  function refreshState() {
    state.space = probeSpace();
    getSignStatus().then(function (st) {
      state.signed = st && st.isSignIn === 1;
      updateBlock(); // 若菜单正展开，刷新显示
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

    var msgHtml = state.msg ? '<div style="font-size:11px;color:' + T.msg + ';margin-top:5px">' + escapeHtml(state.msg) + '</div>' : '';

    li.innerHTML = nameHtml + spaceHtml + btnHtml + msgHtml;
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
    return [s.signed, s.msg || '', spacePart, isDarkTheme() ? 'd' : 'l'].join('~~');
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
      updateBlock();
    }).catch(function (err) {
      state.msg = '签到失败';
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
  var LOGIN_HIDDEN_FLAG = '__ynoteLoginHidden';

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
  // macOS 用标准 Visible 标题栏，系统原生拖动，不需要自定义拖动条。
  // logo 放进固定高度容器并垂直居中：容器上边=卡片顶端、下边=表单首行，
  // logo 居中 ⇒ 上方留白 B == 下方留白 A，纯布局保证，不做任何 DOM 测量/transform。
  function injectLoginLogo(card) {
    if (card[LOGO_FLAG]) return;
    try {
      var wrap = document.createElement('div');
      wrap.className = 'ynote-login-logo-wrap';
      wrap.style.cssText = 'width:100%;box-sizing:border-box;'
        + 'height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;'
        + '-webkit-user-select:none;user-select:none;';
      var logo = document.createElement('div');
      logo.className = 'ynote-login-logo';
      // 固定下移 45px（不测量、不累积）：B 增大、A 减小；
      // 切到扫码页时官方覆盖层正好盖住下移后的 logo。
      logo.style.cssText = 'display:flex;flex-direction:column;align-items:center;'
        + 'transform:translateY(45px);'
        + '-webkit-user-select:none;user-select:none;';
      logo.innerHTML = LOGO_SVG
        + '<div style="margin-top:10px;font-size:20px;font-weight:600;color:#333;-webkit-user-select:none;user-select:none;">有道云笔记</div>';
      wrap.appendChild(logo);
      card.insertBefore(wrap, card.firstChild);
      // 表单容器上外边距清零，使表单首行紧贴容器下端 → A==B 精确成立
      var form = wrap.nextElementSibling;
      if (form) {
        try { form.style.setProperty('margin-top', '0', 'important'); } catch (e) {}
      }
      card[LOGO_FLAG] = true;
    } catch (e) {}
  }

  function tidyLoginPage() {
    var card = document.querySelector('.login-main');
    if (!card) return; // 不是登录页
    injectLoginLogo(card);
    var hideSel = ['.bg', '.hd', '.ft'];
    for (var i = 0; i < hideSel.length; i++) {
      var nodes = document.querySelectorAll(hideSel[i]);
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        if (n[LOGIN_HIDDEN_FLAG]) continue;
        try { n.style.setProperty('display', 'none', 'important'); n[LOGIN_HIDDEN_FLAG] = true; } catch (e) {}
      }
    }
    // body/html 透明 + 禁止滚动：窗口只显示白卡片，卡片外露出桌面，且不应出现滚动条
    try {
      document.body.style.setProperty('background', 'transparent', 'important');
      document.body.style.setProperty('overflow', 'hidden', 'important');
      document.body.style.setProperty('width', '100%', 'important');
      document.body.style.setProperty('height', '100%', 'important');
      document.body.style.setProperty('margin', '0', 'important');
      var de = document.documentElement;
      if (de) {
        de.style.setProperty('background', 'transparent', 'important');
        de.style.setProperty('overflow', 'hidden', 'important');
        de.style.setProperty('width', '100%', 'important');
        de.style.setProperty('height', '100%', 'important');
      }
    } catch (e) {}
    // 隐藏 Overlay 标题栏上的网页标题文字（登录页不需要）
    try { document.title = ''; } catch (e) {}

    // 卡片增高以容纳顶部 logo（官方 CSS 固定 height:620px，需覆盖）
    try { card.style.setProperty('height', '780px', 'important'); } catch (e) {}

    // 卡片顶到内容区上沿（标题栏贴合卡片），清掉原 margin-top
    try { card.style.setProperty('margin', '0', 'important'); } catch (e) {}
    var bd = card.parentElement;
    if (bd && bd.classList && bd.classList.contains('bd')) {
      try {
        bd.style.setProperty('padding', '0', 'important');
        bd.style.setProperty('margin', '0', 'important');
        bd.style.setProperty('height', '100%', 'important');
      } catch (e) {}
    }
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

  function init() {
    if (!document.body) { setTimeout(init, 50); return; }
    hidePromos();
    hideAccountItem();
    tidyLoginPage();
    injectNavButtons();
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
      // 防止官方脚本把 document.title 改回去（Overlay 标题栏会显示文字）
      if (location.href.indexOf('/signIn') !== -1 && document.title !== '') {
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

    // 事件委托：签到按钮点击
    document.addEventListener('click', onCheckinClick, true);
  }

  // 尽早初始化：早期 CSS 已在文档创建时隐藏外围，logo 由 MutationObserver
  // 在 .login-main 出现的同一帧插入。固定 3 秒延迟会导致「先无 logo → 后出现」闪现。
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

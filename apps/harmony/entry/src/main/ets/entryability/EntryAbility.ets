import UIAbility from '@ohos.app.ability.UIAbility';
import Want from '@ohos.app.ability.Want';
import AbilityConstant from '@ohos.app.ability.AbilityConstant';
import window from '@ohos.window';
import display from '@ohos.display';
import webview from '@ohos.web.webview';
import deviceInfo from '@ohos.deviceInfo';
import dataPreferences from '@ohos.data.preferences';

// 「上次离开时是否已在主界面」的落盘位置。与 pages/Index.ets 里的同名常量必须保持一致。
const PREF_STORE = 'ydnote_shell';
const PREF_KEY_PHASE_MAIN = 'phaseMain';

// 卡片宽度（vp）：来自官网登录卡片自身 CSS 宽度（451px），跨设备恒定，不是设备相关值。
const CARD_WIDTH_VP = 451;
// 卡片自身高度（vp）：官网原为 620px，为容纳注入的 logo 容器加到 780px（见 signin-panel.js）。
const CARD_CONTENT_H_VP = 780;
// 系统标题栏高度首猜值（vp）。真实值只能 loadContent 之后用 getWindowDecorHeight() 读，
// 这里先按 SDK 声明的合法下限猜一个，页面加载完成后再校正（见 correctCardWindow）。
// 之所以不再沿用旧的 808：808 是桌面端窗口尺寸搬过来的，它靠「808 − 标题栏 37 = 771 内容高」
// 让 780 的卡片只被裁 9px、正好落进顶部留白——是撞对的，标题栏不是 37 的设备立刻出问题。
const DECOR_H_GUESS_VP = 37;

/**
 * 有道云笔记网页套壳 —— 入口 Ability。
 *
 * 登录形态统一为卡片式（2026-12-08 用户确认）：
 * - 网页侧一律走 card 档（body 透明、注入 logo、蓝云交给原生层铺），
 *   由 Index.ets 注入，与窗口状态无关。
 * - 窗口尺寸按形态区分：自由多窗 → 缩到卡片尺寸并居中；
 *   全屏 / 分屏 / 普通启动 → 保持系统窗口尺寸，蓝云背景铺满、卡片居中显示。
 * 这样两种形态的登录页观感一致，差异只在窗口本身大小。
 */
export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    // 初始化 Web 引擎（全局，须在任何 Web 组件创建前调用）
    try {
      webview.WebviewController.initializeWebEngine();
    } catch (e) {
      console.error(`initializeWebEngine failed: ${JSON.stringify(e)}`);
    }
  }

  /**
   * 读「上次是否已在主界面」，决定启动时还要不要把窗口缩成登录卡片。
   *
   * 用 `@ohos.data.preferences` 而不是 `PersistentStorage`：实测 PersistentStorage 绑的是
   * UI 实例的存储——页面里写能落盘，但 UIAbility 的 onCreate/onWindowStageCreate 阶段
   * `persistProp` 读回来永远是默认值（2026-12-09 实测：磁盘里已是 "true"，读到的仍是 "false"），
   * 拿它做启动期判定必然失效。preferences 是应用级既有 API，Ability 与页面读写同一个文件。
   *
   * 值统一用字符串：preferences 的 ValueType 是联合类型，字符串便于核对，也不受序列化影响。
   */
  private readLastPhaseMain(): boolean {
    try {
      const store = dataPreferences.getPreferencesSync(this.context, { name: PREF_STORE });
      const v = store.getSync(PREF_KEY_PHASE_MAIN, 'false');
      console.info(`[ydnote] lastPhaseMain raw=${JSON.stringify(v)}`);
      return v === 'true';
    } catch (e) {
      console.warn(`readLastPhaseMain failed: ${JSON.stringify(e)}`);
      return false;
    }
  }
  onWindowStageCreate(windowStage: window.WindowStage): void {
    const mainWindow = windowStage.getMainWindowSync();

    // 判定是否需要把窗口缩到卡片尺寸（自由多窗）。网页样式档位已统一为 card，
    // 不再由窗口状态决定，故此判定只作用于窗口几何，不影响注入脚本。
    //
    // 上一个会话已经登录进主界面时直接跳过：这一步只是给「登录卡片」腾尺寸，
    // 已登录用户根本看不到登录页，缩了就要马上展开，白闪一下（2026-12-09 实测）。
    const lastPhaseMain = this.readLastPhaseMain();
    let shrinkWindow = false;
    if (lastPhaseMain) {
      console.info('[ydnote] skip shrink: last session already in main page');
    } else {
      shrinkWindow = this.shouldShrinkWindow(mainWindow);
    }

    const loadPage = (): void => {
      // 加载页面（ArkWeb 承载有道网页）
      windowStage.loadContent('pages/Index', (err) => {
        if (err && err.code) {
          console.error(`loadContent failed: ${JSON.stringify(err)}`);
        }
        // 标题栏高度只能等 loadContent 生效后读（SDK 明确要求）。
        // 与首猜值不同则按实测值二次校正窗口高度。
        if (shrinkWindow) {
          this.correctCardWindow(mainWindow);
        }
      });
    };

    if (shrinkWindow) {
      // 记下缩放前的矩形（px）：登录成功后要展开窗口，最大化失败时用它兜底恢复。
      this.recordPrevRect(mainWindow);
      // 自由多窗：必须等窗口 resize 完成后再 loadContent。
      // ArkWeb 的 Web 视口在组件创建时按当时窗口尺寸固化；若 resize 与 loadContent 并行，
      // 视口会固化为 resize 前的全屏尺寸（实测 1024vp），页面被缩小塞进卡片窗口，
      // 表现为卡片只占窗口左上角、右侧与下方大片白屏（2026-12-08 实测踩到）。
      this.applyCardWindow(mainWindow, CARD_CONTENT_H_VP + DECOR_H_GUESS_VP)
        .then(() => {
          // 只在确实缩成功时置标记，页面据此决定「登录后要不要展开」。
          AppStorage.setOrCreate('cardWindowShrunk', true);
          loadPage();
        })
        .catch((e: Error) => {
          console.warn(`applyCardWindow rejected: ${JSON.stringify(e)}`);
          loadPage();
        });
    } else {
      loadPage();
    }

  }

  /**
   * 记录「缩到卡片尺寸之前」的窗口矩形（px），存进 AppStorage 供页面读取。
   *
   * 用途：登录成功后要把窗口展开回正常大小。首选 `maximize()`；若设备不支持
   * （SDK 会抛 801 Capability not supported），退回到这里记下的原始矩形。
   * 三个值分开存：AppStorage 对复杂对象的序列化行为不做依赖。
   */
  private recordPrevRect(win: window.Window): void {
    try {
      const r = win.getWindowProperties().windowRect;
      AppStorage.setOrCreate('cardWinPrevW', r.width);
      AppStorage.setOrCreate('cardWinPrevH', r.height);
      AppStorage.setOrCreate('cardWinPrevX', r.left);
      AppStorage.setOrCreate('cardWinPrevY', r.top);
      console.info(`[ydnote] prevRect px=${r.width}x${r.height} at ${r.left},${r.top}`);
    } catch (e) {
      console.warn(`recordPrevRect failed: ${JSON.stringify(e)}`);
    }
  }

  /**
   * 页面加载完成后校正窗口（唯一校正点，此时窗口几何已稳定）。
   *
   * 两件事一起做，都用实测数据：
   * 1. 标题栏高度：只能 loadContent 生效后读（SDK 要求）。首猜 37vp，若设备不是这个值
   *    （SDK 合法区间 [37,112]，2in1 / 竖屏 / 定制 ROM 都可能不同）就按实测值重算外层高。
   * 2. 窗口实际尺寸：resize 的 Promise 在窗口管理器生效前就 resolve，此刻读到的仍是旧 rect
   *    （实测误报 773.6×580.2vp，而实际已是 451×817vp），所以不能在 resize 回调里校验，
   *    必须挪到这里。偏差超过 2vp 才重设，避免密度换算出舍入误差导致来回 resize。
   *
   * 首猜准确且尺寸正确时（当前平板就是），直接返回、不触发任何二次 resize ——
   * 也就不会碰到「resize 导致 Web 视口重新固化」那条历史坑。
   */
  private correctCardWindow(win: window.Window): void {
    try {
      const decor = win.getWindowDecorHeight();
      const targetOuterVp = CARD_CONTENT_H_VP + decor;
      let actualWVp = 0;
      let actualHVp = 0;
      try {
        const rect = win.getWindowProperties().windowRect;
        actualWVp = px2vp(rect.width);
        actualHVp = px2vp(rect.height);
      } catch (e) {
        console.warn(`read windowRect failed: ${JSON.stringify(e)}`);
      }
      const decorWrong = Math.abs(decor - DECOR_H_GUESS_VP) >= 0.5;
      const sizeWrong = actualWVp > 0 &&
        (Math.abs(actualWVp - CARD_WIDTH_VP) > 2 || Math.abs(actualHVp - targetOuterVp) > 2);
      console.info(`[ydnote] decorHeight=${decor} targetOuterVp=${targetOuterVp} `
        + `actual=${actualWVp.toFixed(1)}x${actualHVp.toFixed(1)}vp `
        + `decorWrong=${decorWrong} sizeWrong=${sizeWrong}`);
      if (!decorWrong && !sizeWrong) return;
      this.applyCardWindow(win, targetOuterVp).catch((e: Error) => {
        console.warn(`correctCardWindow resize failed: ${JSON.stringify(e)}`);
      });
    } catch (e) {
      console.warn(`correctCardWindow failed: ${JSON.stringify(e)}`);
    }
  }

  /**
   * 窗口状态 → 是否自由多窗（决定是否把窗口缩到卡片尺寸，与网页样式档位无关）：
   * - FLOATING（自由悬浮）/ MAXIMIZE（自由多窗最大化）→ 缩窗口；
   * - FULL_SCREEN（全屏）/ SPLIT_SCREEN（分屏）/ MINIMIZE / UNDEFINED → 保持系统窗口。
   *
   * 判定只看窗口状态，不再看设备类型：实测设备 API 26 下自由多窗 maximize 上报 MAXIMIZE
   * （SDK 明确：targetAPI ≥14 报 MAXIMIZE，<14 报 FULL_SCREEN）。
   * UNDEFINED 是 getWindowStatus 早期可能返回的值，保守按「保持系统窗口」处理。
   */
  private isFreeformStatus(status: window.WindowStatusType): boolean {
    return status === window.WindowStatusType.FLOATING ||
      status === window.WindowStatusType.MAXIMIZE;
  }

  private shouldShrinkWindow(win: window.Window): boolean {
    try {
      let status: window.WindowStatusType = window.WindowStatusType.UNDEFINED;
      try {
        status = win.getWindowStatus();
      } catch (e) {
        console.warn(`getWindowStatus failed: ${JSON.stringify(e)}`);
      }
      const shrink = this.isFreeformStatus(status);
      console.info(`[ydnote] deviceType=${deviceInfo.deviceType} windowStatus=${status} shrinkWindow=${shrink}`);
      return shrink;
    } catch (e) {
      // 判定异常时保守回退为「保持系统窗口」
      console.warn(`shouldShrinkWindow failed: ${JSON.stringify(e)}`);
      return false;
    }
  }

  /**
   * 把窗口缩到卡片尺寸并居中。
   *
   * @param outerHVp 窗口「外层高度」(vp)，含系统标题栏；宽度恒为卡片宽。
   * @returns Promise：调用方须在 resize 完成后才 loadContent，否则 Web 视口会固化在旧尺寸。
   *          任何一步失败都 resolve（而非 reject），保证页面一定能加载。
   *
   * 单位换算用 vp2px() 而不是 displayInfo.densityPixels：屏密度与应用当前虚拟像素比可能不一致
   * （实测同一台平板：自由多窗 2.125、全屏 2.5，系统在窗口尺寸变化时会重算），
   * 拿屏密度手算会让 451vp 变成 383vp。
   * 尺寸是否真的生效不在这里校验：resize 的 Promise 早于窗口管理器生效就 resolve，
   * 此刻 windowRect 还是旧值（实测会误报），校验统一放到 correctCardWindow。
   */
  private applyCardWindow(win: window.Window, outerHVp: number): Promise<void> {
    return new Promise<void>((resolve) => {
      try {
        const displayInfo = display.getDefaultDisplaySync();
        const w = Math.round(vp2px(CARD_WIDTH_VP));
        const h = Math.round(vp2px(outerHVp));
        const x = Math.round((displayInfo.width - w) / 2);
        const y = Math.round((displayInfo.height - h) / 2);
        console.info(`[ydnote] card window resize px=${w}x${h} at ${x},${y} `
          + `targetVp=${CARD_WIDTH_VP}x${outerHVp.toFixed(1)}`);

        win.resize(w, h).then(() => {
          console.info('[ydnote] card window resized');
          win.moveWindowTo(x, y).then(() => {
            console.info('[ydnote] card window moved');
            resolve();
          }).catch((e: Error) => {
            // 移动失败不影响尺寸，继续加载
            console.warn(`card window move failed: ${JSON.stringify(e)}`);
            resolve();
          });
        }).catch((e: Error) => {
          // 窗口式模式下 resize 可能受限；保持原状仍要加载页面
          console.warn(`card window resize failed: ${JSON.stringify(e)}`);
          resolve();
        });
      } catch (e) {
        console.warn(`applyCardWindow failed: ${JSON.stringify(e)}`);
        resolve();
      }
    });
  }
}

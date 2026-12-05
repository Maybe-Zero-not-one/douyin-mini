/**
 * 内容脚本主体：读设置 → 切 html 上的类 → 给目标元素打标记。
 *
 * 三条硬约束（别的都可以商量，这三条不行）：
 *   1. 不删节点、不改列表结构 —— 抖音的滚动吸附和虚拟列表一破就卡；
 *   2. 视觉 100% 由 content.css 承担，这里只切类、只打属性；
 *   3. 认不出就不动 —— 每个 mark 都先查锚点，缺了直接返回。
 *
 * 观测范围只限三个容器，且合并到 ~16ms 一次；不做整页 subtree 观察。
 */
(function () {
  'use strict';

  var S = globalThis.DYJSettings;
  var R = globalThis.DYJRules;
  if (!S || !R) return;

  var LOG = '[douyin-mini]';
  var LIVE = location.hostname === 'live.douyin.com';
  var root = document.documentElement;

  var state = S.normalizeSettings(null);
  var booted = false;
  var markTimer = 0;
  var uiTimer = 0;
  var observer = null;
  var rafId = 0;
  var lastHref = location.href;
  var progressBox = null;
  var progressFill = null;
  var progressUnknown = null;
  var folded = Object.create(null);
  var lastMode = 'theater';

  function q(sel, scope) { return (scope || document).querySelector(sel); }
  function qa(sel, scope) { return Array.prototype.slice.call((scope || document).querySelectorAll(sel)); }
  function txt(el) { return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function log() {
    try { console.log.apply(console, [LOG].concat(Array.prototype.slice.call(arguments))); } catch (e) { /* ignore */ }
  }
  function attr(el, name, on) {
    if (!el) return;
    if (on) { if (!el.hasAttribute(name)) el.setAttribute(name, ''); }
    else if (el.hasAttribute(name)) el.removeAttribute(name);
  }

  // ────────────────────────────── 应用状态 ──────────────────────────────

  function apply(next) {
    state = S.normalizeSettings(next);
    var on = state.mode !== 'off';

    root.classList.toggle('dyj-on', on);
    for (var i = 0; i < S.MODES.length; i++) {
      var m = S.MODES[i];
      root.classList.toggle('dyj-mode-' + m, on && state.mode === m);
    }
    root.classList.toggle('dyj-nav-drawer', on && state.nav === 'drawer');
    root.classList.toggle('dyj-nav-hide', on && state.nav === 'hide');
    root.classList.toggle('dyj-topbar', on && state.topbar);
    root.classList.toggle('dyj-search-right', on && state.searchRight);
    root.classList.toggle('dyj-rail', on && state.rail);
    root.classList.toggle('dyj-overlay', on && state.overlay);
    root.classList.toggle('dyj-cmtop', on && state.cmtop);
    root.classList.toggle('dyj-cmhead', on && state.cmhead);
    root.classList.toggle('dyj-promo', on && state.promo);

    // 直播：总开关 + 逐项
    var lv = LIVE && on && state.live;
    root.classList.toggle('dyj-live', LIVE);
    root.classList.toggle('dyj-live-gift', lv && state.liveGift);
    root.classList.toggle('dyj-live-banner', lv && state.liveBanner);
    root.classList.toggle('dyj-live-rank', lv && state.liveRank);
    root.classList.toggle('dyj-live-rec', lv && state.liveRec);
    root.classList.toggle('dyj-live-clean', lv && state.liveClean);
    root.classList.toggle('dyj-live-fill', lv && state.liveFill);

    if (!on) {
      clearMarks();
      stopProgress();
      return;
    }

    measure();
    scheduleMark();
    syncNavZone();

    // 换档/改设置会改变布局（侧栏收放、铺满），量位置必须等 layout 稳下来再量两次
    setTimeout(function () { try { measure(); } catch (e) { /* ignore */ } }, 80);
    setTimeout(function () { try { measure(); } catch (e) { /* ignore */ } }, 400);

    if (state.progress) startProgress();
    else stopProgress();
  }

  /**
   * 抽屉的左缘热区。
   * 之前只写了 CSS、没建元素 —— 影院档导航收进去以后，鼠标没有地方可以「唤出」，
   * 表现就是"看不到抽屉"。这里补上真正的那 12px。
   */
  var navZone = null;
  function syncNavZone() {
    var need = state.mode !== 'off' && state.nav === 'drawer';
    if (need && !navZone) {
      navZone = document.createElement('div');
      navZone.className = 'dyj-nav-zone';
      document.body.appendChild(navZone);
    } else if (!need && navZone) {
      navZone.remove();
      navZone = null;
    }
  }

  /** 实测写入 CSS 变量：抽屉宽度 / 铺满时的横向补偿。 */
  function measure() {
    var nav = q('#douyin-navigation');
    if (nav) {
      var w = Math.round(nav.getBoundingClientRect().width);
      if (w > 80) root.style.setProperty('--dyj-nav-w', w + 'px');
      var bg = '';
      try { bg = getComputedStyle(nav).backgroundColor || ''; } catch (e) { /* ignore */ }
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
        root.style.setProperty('--dyj-nav-bg', bg);
      }
    }
    var rc = q('#douyin-right-container');
    var stage = q('.slider-video');
    if (rc && stage) {
      var dx = Math.round(stage.getBoundingClientRect().x - rc.getBoundingClientRect().x);
      if (dx > 0) root.style.setProperty('--dyj-sx', dx + 'px');
      else root.style.removeProperty('--dyj-sx');
    }

    // 头像区宽度：搜索块要靠到它左边。
    // 注意页面上可能有好几个 live-avatar：顶栏一个，别处（弹层/推荐区）还有 x 远超视口宽的副本。
    // 取不到可见头像时退回"顶栏右缘 - 62px"（头像 33 + 间距 12 + 边距，实测值），
    // 不能因此不设位移，否则搜索框会停在居中位 —— 换档时看起来就在"中间/靠右"来回跳。
    var hdrBox = null;
    try { hdrBox = q('header').getBoundingClientRect(); } catch (e) { hdrBox = null; }
    var av = visibleAvatar();
    var targetRight = 0;

    if (av) {
      var ar = av.getBoundingClientRect();
      targetRight = Math.round(ar.left - 12);
      var gap = Math.round(window.innerWidth - ar.left + 8);
      if (gap > 0 && gap < 400) root.style.setProperty('--dyj-header-right', gap + 'px');
    } else if (hdrBox) {
      targetRight = Math.round(hdrBox.right - 62);
    }

    var sb = q('header [data-dyj-search]');
    if (sb && targetRight) {
      // 两步：① 归零后量真实位置；② 写进去再量一次，差多少补多少
      root.style.setProperty('--dyj-search-shift', '0px');
      var base = sb.getBoundingClientRect();
      var shift = Math.round(targetRight - base.right);
      if (shift >= 0 && shift < 800) {
        root.style.setProperty('--dyj-search-shift', shift + 'px');
        var after = sb.getBoundingClientRect();
        var fix = Math.round(targetRight - after.right);
        if (Math.abs(fix) > 4 && Math.abs(fix) < 800) {
          root.style.setProperty('--dyj-search-shift', (shift + fix) + 'px');
        }
      }
    }
  }

  /** 顶栏里那个可见的头像（排除视口外/弹层里的副本）。 */
  function visibleAvatar() {
    var list = qa('[data-e2e="live-avatar"]');
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      if (r.left <= 0 || r.left >= window.innerWidth) continue;
      if (r.top < 0 || r.top > 120) continue;
      return list[i];
    }
    return null;
  }

  function scheduleMark() {
    if (markTimer) return;
    markTimer = setTimeout(function () {
      markTimer = 0;
      try { markAll(); } catch (e) { log('mark failed:', e && e.message); }
    }, 16);
  }

  /** 评论面板容器：贴齐视口（原本 top:-3 / 右缘溢出 17px，tab 行和关闭按钮都被裁掉一点）。 */
  function markCommentPanel() {
    var cl = q('[data-e2e="comment-list"]');
    if (!cl) return;
    var node = cl;
    for (var i = 0; i < 5 && node.parentElement; i++) {
      var p = node.parentElement;
      var cs = null;
      try { cs = getComputedStyle(p); } catch (e) { cs = null; }
      if (cs && (cs.position === 'fixed' || cs.position === 'absolute') &&
        p.getBoundingClientRect().width > 300) { node = p; break; }
      node = p;
    }
    attr(node, 'data-dyj-cmpanel', true);
  }

  function markAll() {
    markNav();
    markTopbar();
    markSearchBlock();
    markRail();
    markCommentPanel();
    markCommentTabs();
    markCommentHead();
    markPromo();
    markLive();
    maybeFoldComments();

    // 位置量算放在标记之后：markSearchBlock 没跑之前，`[data-dyj-search]` 还不存在，
    // 那时 measure 只能算出"没有位移"，搜索框就会停在居中位（用户看到的就是时中时右）。
    try { measure(); } catch (e) { log('measure failed:', e && e.message); }

    // 第一次标记完成 → 放行顶栏（CSS 里 dyj-ready 之前是透明的，防逐项闪现）
    root.classList.add('dyj-ready');
  }

  /**
   * 顶栏布局 B：搜索块右推，贴着头像左边。
   * 做法是给"最外层包着搜索按钮"的那一层加 data-dyj-search，CSS 里 margin-left:auto
   * + margin-right: --dyj-header-right（头像区宽度，由 measure 实测写入）。
   */
  function markSearchBlock() {
    var hdr = q('header');
    if (!hdr) return;
    var input = q('[data-e2e="searchbar-input"]', hdr);
    var btn = q('[data-e2e="searchbar-button"]', hdr);
    if (!input || !btn || !input.contains(btn) === false) { /* noop */ }
    if (!input || !btn) return;

    // "同时含输入框与搜索按钮的最小祖先"，再顺着等宽的父级往上吃到搜索块外层。
    // 只上溯等宽的层：一旦父级明显更宽就停，否则会吃到整条顶栏。
    var node = input;
    while (node && node !== hdr && !node.querySelector('[data-e2e="searchbar-button"]')) {
      node = node.parentElement;
    }
    if (!node || node === hdr) return;
    var w = node.getBoundingClientRect().width;
    while (node.parentElement && node.parentElement !== hdr) {
      var pw = node.parentElement.getBoundingClientRect().width;
      if (Math.abs(pw - w) > 4) break;
      node = node.parentElement;
      w = pw;
    }
    attr(node, 'data-dyj-search', true);
  }

  function clearMarks() {
    qa('[data-dyj-nav-hide],[data-dyj-topbar-hide],[data-dyj-rail-hide],[data-dyj-cm-tab],[data-dyj-product],[data-dyj-game],[data-dyj-footer],[data-dyj-mini],[data-dyj-live-hide]')
      .forEach(function (el) {
        ['data-dyj-nav-hide', 'data-dyj-topbar-hide', 'data-dyj-rail-hide', 'data-dyj-cm-tab',
          'data-dyj-product', 'data-dyj-game', 'data-dyj-footer', 'data-dyj-mini', 'data-dyj-live-hide']
          .forEach(function (n) { el.removeAttribute(n); });
      });
  }

  // ────────────────────────────── 各区标记 ──────────────────────────────

  /**
   * 导航：每个链接单独判定（交给纯函数），再决定标记打在哪一层。
   *
   * 为什么不能"上溯到导航的直接子级再判定"：导航外层往往是一个包住全部入口的大容器，
   * 那样 27 个链接会合并成一行，第一行的 href 是 /jingxuan → 判定为主入口 → 整条都不动。
   * 第一版就是这么写的，真机上是 0 个标记。
   */
  function markNav() {
    var nav = q('#douyin-navigation');
    if (!nav) return;

    var anchors = qa('a[href]', nav);
    var rows = anchors.map(function (a) {
      return { text: txt(a), href: a.getAttribute('href') || '' };
    });
    var hide = R.planNavHide(rows, { keep: state.navKeep });
    var hideSet = Object.create(null);
    hide.forEach(function (i) { hideSet[i] = true; });

    anchors.forEach(function (a, i) {
      if (!hideSet[i]) { attr(a, 'data-dyj-nav-hide', false); return; }
      attr(a, 'data-dyj-nav-hide', true);
      // 往上只吃"只包着这一个链接"的祖先（背景块、行间距）；遇到同层别的入口就停
      var el = a.parentElement;
      while (el && el !== nav && el.querySelectorAll('a[href]').length === 1) {
        attr(el, 'data-dyj-nav-hide', true);
        el = el.parentElement;
      }
    });

    // 没有链接的推广块（下载卡之类）：只吃纯文本祖先，碰到入口就停
    qa('*', nav).forEach(function (el) {
      if (el.children.length) return;
      var t = txt(el);
      if (!t || t.length > 40) return;
      if (!R.isPromoText(t) && !R.isCompliance(t)) return;
      var row = el;
      while (row.parentElement && row.parentElement !== nav &&
        row.parentElement.querySelectorAll('a[href]').length === 0) {
        row = row.parentElement;
      }
      attr(row, 'data-dyj-nav-hide', true);
    });

    // 侧栏最顶上的品牌 logo：<a> 直接子级、文本为空、指回 /jingxuan。
    // 它会被 matchNavItem 当成「精选」主入口保留，所以单独判一次。
    Array.prototype.forEach.call(nav.children, function (child) {
      if (String(child.tagName).toUpperCase() !== 'A') return;
      if (txt(child)) return;
      if (!/jingxuan/.test(child.getAttribute('href') || '')) return;
      attr(child, 'data-dyj-nav-hide', true);
    });
  }

  /** 顶栏：只隐"入口"，搜索与登录永远留。 */
  function markTopbar() {
    var hdr = q('header');
    if (!hdr) return;

    // 每次重算前先摘掉旧标记：几何值会随"已隐藏"变化，脏标记会越滚越大（踩过）
    qa('[data-dyj-topbar-hide]', hdr).forEach(function (el) {
      el.removeAttribute('data-dyj-topbar-hide');
    });

    qa('[data-e2e],a,button', hdr).forEach(function (el) {
      var kind = R.topbarKind(txt(el), el.getAttribute('href') || '');
      if (!kind || kind === 'search' || kind === 'login') return;
      attr(el, 'data-dyj-topbar-hide', true);
    });

    // 「壁纸」这类运营位没有 data-e2e、文本是叶子。
    // 只吃"按钮那一层"：最多上溯 2 层，且每层子节点不超过 2 个。
    // 教训：头像所在的用户区也在同一块运营位里，按几何宽度上溯会把头像一起干掉。
    qa('*', hdr).forEach(function (el) {
      if (el.children.length) return;
      if (!R.isWallpaperText(txt(el))) return;
      var row = el;
      for (var i = 0; i < 2 && row.parentElement; i++) {
        var p = row.parentElement;
        if (p.children.length > 2) break;
        row = p;
      }
      attr(row, 'data-dyj-topbar-hide', true);
    });
  }

  /** 互动栏：只隐「更多」，其余靠 CSS 的 opacity 隐退（zen 档）。 */
  function markRail() {
    qa('[data-e2e]').forEach(function (el) {
      var kind = R.railKind(el.getAttribute('data-e2e'));
      if (kind !== 'more') return;
      attr(el, 'data-dyj-rail-hide', true);
    });
  }

  function markCommentTabs() {
    qa('[role="tablist"] [role="tab"], [role="tablist"] > *').forEach(function (el) {
      var kind = R.commentTabKind(txt(el));
      if (!kind) return;
      el.setAttribute('data-dyj-cm-tab', kind);
    });

    // 面板里的 tablist：第一个 tab 是纯 SVG 的「AI」，没有文本、按文案认不到。
    // 只认"空文本 + 带 svg"的 tab，且限定在评论面板内，避免误伤别处的图标 tab。
    var panel = q('[data-dyj-cmpanel]');
    if (!panel) return;
    qa('[role="tab"]', panel).forEach(function (el) {
      if (txt(el)) return;
      if (!el.querySelector('svg')) return;
      el.setAttribute('data-dyj-cm-tab', 'cmai');
    });
  }

  /** 商品卡 / 购物卡 / 页脚 / 直播预览小窗。 */
  function markPromo() {
    qa('[data-e2e]').forEach(function (el) {
      var e = String(el.getAttribute('data-e2e') || '').toLowerCase();
      if (/product|shop|goods/.test(e)) attr(el, 'data-dyj-product', true);
      if (e === 'page-footer') attr(el, 'data-dyj-footer', true);
    });

    // 直播预览小窗：只给"小尺寸"的打标记；容器被复用放大后要能自动恢复
    qa('[data-e2e="feed-live"]').forEach(function (el) {
      var r = el.getBoundingClientRect();
      var small = r.width > 0 && r.width < 320;
      attr(el, 'data-dyj-mini', small);
    });

    // 左下角「游戏 XX」推广卡：只扫播放卡片，且只认以「游戏」开头的短文本叶子
    var card = q('.slider-video');
    if (card) {
      qa('*', card).forEach(function (el) {
        if (el.children.length || el.tagName === 'VIDEO') return;
        var t = txt(el);
        if (!t || t.length > 24) return;
        if (!/^游戏[:：\s]/.test(t)) return;
        var row = el;
        while (row.parentElement && row.parentElement !== card) row = row.parentElement;
        attr(row, 'data-dyj-game', true);
      });
    }
  }

  function markLive() {
    if (!LIVE || !state.live) return;

    if (state.liveGift) {
      // 礼物特效层 / 飘屏托盘
      qa('[class*="GiftTrayPlugin"],[class*="GiftEffectPlugin"]').forEach(function (el) {
        attr(el, 'data-dyj-live-gift', true);
      });

      // 画面下方那一排礼物 + 右下角的送礼生态入口：
      //   gifts-container      一排礼物图标（实测 1240×96 的横栏）
      //   gifts-switch         那个粉色送礼按钮（"更多"）
      //   recharge-btn         「充值」
      //   task-center-entrance 「做任务得奖励」
      // 播放设置类（quality / danmaku-setting / triple-screen）不在此列，一律保留。
      qa([
        '[data-e2e="gifts-container"]',
        '[data-e2e="gifts-switch"]',
        '[data-e2e="gift-btn"]',
        '[data-e2e="gift-panel"]',
        '[data-e2e="gift-bar"]',
        '[data-e2e="gift-setting"]',
        '[data-e2e="recharge-btn"]',
        '[data-e2e="task-center-entrance"]'
      ].join(',')).forEach(function (el) {
        attr(el, 'data-dyj-live-hide', true);
      });

      // 没有 e2e 锚点的礼物类容器：尺寸上保守，别把全屏特效层吃掉
      qa('[class*="gift"],[class*="Gift"]').forEach(function (el) {
        if (/GiftTrayPlugin|GiftEffectPlugin/.test(String(el.className))) return;
        var r = el.getBoundingClientRect();
        if (r.width > 380 && r.height > 380) return;
        attr(el, 'data-dyj-live-hide', true);
      });

      // 兜底：文案就是「礼物 / 送礼物 / 打赏 / 送礼」的小按钮
      qa('*').forEach(function (el) {
        if (el.children.length) return;
        if (!/^(礼物|送礼物|打赏|送礼)$/.test(txt(el))) return;
        var r = el.getBoundingClientRect();
        if (!r.width || r.width > 140) return;
        var row = el;
        for (var i = 0; i < 2 && row.parentElement; i++) {
          if (row.parentElement.children.length > 3) break;
          row = row.parentElement;
        }
        attr(row, 'data-dyj-live-hide', true);
      });
    }

    if (state.liveBanner) {
      qa('[data-e2e="exhibition-banner"],[class*="exhibition-banner"]').forEach(function (el) {
        attr(el, 'data-dyj-live-banner', true);
      });
    }
    if (state.liveRank) {
      qa([
        '[class*="RankList"]',
        '[class*="rank-list"]',
        '[class*="RankingList"]',
        '[data-e2e="live-rank"]',
        '[data-e2e="hour-rank-entrance"]'
      ].join(',')).forEach(function (el) {
        attr(el, 'data-dyj-live-rank', true);
      });

      // 右上角那些活动/成就入口（没有稳定 e2e，按文案认）
      qa('*').forEach(function (el) {
        if (el.children.length) return;
        if (!/^(开启成就挑战|成就挑战|小时榜|人气榜)$/.test(txt(el))) return;
        var row = el;
        for (var i = 0; i < 2 && row.parentElement; i++) {
          if (row.parentElement.children.length > 3) break;
          row = row.parentElement;
        }
        attr(row, 'data-dyj-live-rank', true);
      });
    }
    if (state.liveRec) {
      qa('[class*="RecommendRoom"],[class*="recommend-room"],[data-e2e="live-recommend"]').forEach(function (el) {
        attr(el, 'data-dyj-live-rec', true);
      });
    }
    // 画面吃到视口底：礼物栏（96px 高）收掉后画面下方空出一条，这里把播放器那几层撑到 100vh。
    // 与 liveFill（放大）解耦 —— 只要直播净化开着就生效，lite 档也填满，不需要先放大。
    // 用 offsetHeight 而不是 getBoundingClientRect：video 可能已被 scale 放大，rect 是视觉尺寸。
    if (LIVE && state.live) {
      var vt = q('video');
      if (vt) {
        var tt = vt;
        for (var kk = 0; kk < 4 && tt; kk++) {
          var th = tt.offsetHeight || 0;
          if (th >= window.innerHeight * 0.95) break;
          if (th > 0 && th < window.innerHeight * 0.5) break;
          attr(tt, 'data-dyj-live-tall', true);
          tt = tt.parentElement;
        }
      }
    }

    // 画面铺满 / 放大（与 liveClean 解耦：只想放大、不想极简也能用）。
    // 抖音给播放器写死 821×569，外面套 1663 宽的壳 —— 先给 video 与"还没够宽"的祖先打标记，
    // CSS 用 aspect-ratio 把容器撑开；放大靠 video 的 transform: scale(--dyj-live-zoom)。
    if (state.liveFill) {
      var v = q('video');
      if (v) {
        var n = v.parentElement;
        var guard = 0;
        while (n && guard < 5) {
          var nw = n.offsetWidth || 0;
          if (nw > window.innerWidth * 0.6) break;
          attr(n, 'data-dyj-live-wide', true);
          n = n.parentElement;
          guard++;
        }
        attr(v, 'data-dyj-live-wide', true);

        // 高度方向：礼物栏去掉后，画面下方空出一条（控制条那 88px）。
        // 让播放器一路吃到视口底 —— 只动"高度接近但不等于视口"的那几层，
        // 太小（<50% 视口）或已经够高（>=95%）的不碰。
        // 注意用 offsetHeight 而不是 getBoundingClientRect：video 已经被 scale 放大过，
        // rect 拿到的是视觉尺寸（2.4 倍），永远"够高"，循环会立刻退出（踩过）。
        var t = v;
        for (var k = 0; k < 4 && t; k++) {
          var th = t.offsetHeight || 0;
          if (th >= window.innerHeight * 0.95) break;
          if (th > 0 && th < window.innerHeight * 0.5) break;
          attr(t, 'data-dyj-live-tall', true);
          t = t.parentElement;
        }
      }
    }

    if (state.liveClean) {      // 极简布局：中间只留画面，右侧留评论/设置。
      // 左上角那条「头像 + 昵称」**保留**（要看得见主播是谁），只收掉关注按钮和"更多"；
      // 控制条（画质/音量/全屏）一律不动 —— 隐了就调不了。
      qa('[data-e2e="live-followbutton"],[data-e2e="live-follow-button"]').forEach(function (el) {
        attr(el, 'data-dyj-live-hide', true);
      });
      qa('footer,[data-e2e="page-footer"]').forEach(function (el) {
        attr(el, 'data-dyj-live-hide', true);
      });

      // 右上「654.8 万人看过」：只扫视口顶部 90px 内的短文本叶子
      qa('*').forEach(function (el) {
        if (el.children.length) return;
        var r = el.getBoundingClientRect();
        if (!r.width || r.top < 0 || r.top > 90) return;
        if (!/^\d+(\.\d+)?\s*万?\s*人看过$/.test(txt(el))) return;
        var row = el;
        for (var i = 0; i < 2 && row.parentElement; i++) {
          if (row.parentElement.children.length > 3) break;
          row = row.parentElement;
        }
        attr(row, 'data-dyj-live-hide', true);
      });
    }
  }

  /**
   * 评论区的"标题行"（/video/ 页里的「全部评论」+「热度 / 时间」两行）。
   * 弹层里那排 tab 走 markCommentTabs；这里只处理没有 tablist 的页面版评论区。
   */
  function markCommentHead() {
    if (!state.cmhead) return;
    qa('span,div,h3,p').forEach(function (el) {
      if (el.children.length) return;
      var t = txt(el);
      if (!/^全部评论(\s*\(\s*\d+\s*\))?$/.test(t) && !/^(按热度|按时间|最新)$/.test(t)) return;
      var r = el.getBoundingClientRect();
      if (!r.width) return;
      // 必须处在评论语义容器里，避免误伤别处的同名文案
      var host = null;
      try { host = el.closest('[data-e2e="comment-list"],[class*="comment"]'); } catch (e) { host = null; }
      if (!host) return;
      // 连"这一行"一起收：向上最多 2 层，但父级子节点 >2 就停 ——
      // 3 个以上说明已经吃到整个评论区外层了（那里面有评论列表和输入框）。
      var row = el;
      for (var i = 0; i < 2 && row.parentElement; i++) {
        if (row.parentElement.children.length > 2) break;
        row = row.parentElement;
      }
      attr(row, 'data-dyj-cmhead', true);
    });
  }

  // 直播的礼物栏 / 礼物特效 / 横幅由播放器插件延迟挂载，而且会整块重渲染：
  // MutationObserver 只盯着 nav / header / 播放器，覆盖不到它们，标记会被重渲染冲掉。
  // 直播站单独挂一个 1.5 秒的低速补扫，成本可以忽略。
  if (LIVE) {
    setInterval(function () {
      try { markLive(); } catch (e) { /* ignore */ }
    }, 1500);
  }

  /**
   * 详情页默认收起评论面板。
   * 只在 /video/ 页面、只在找到明确的关闭按钮时点一次；找不到就放弃（不猜）。
   */
  function maybeFoldComments() {
    if (!state.cmFold) return;
    if (!/^\/video\//.test(location.pathname)) return;
    if (folded[location.pathname]) return;

    var panel = q('[data-e2e="comment-list"], [class*="comment-panel"]');
    if (!panel) return;
    var r = panel.getBoundingClientRect();
    if (r.width < 200 || r.height < 100) return; // 没展开

    var closer = panel.querySelector('[data-e2e="comment-close"], [aria-label="关闭"], [aria-label="收起"]');
    folded[location.pathname] = true;
    if (!closer) return;
    try {
      closer.click();
      log('comment panel folded');
    } catch (e) { /* ignore */ }
  }

  // ────────────────────────────── 浮层显隐 ──────────────────────────────

  function showUi() {
    root.classList.add('dyj-ui-on');
    if (uiTimer) clearTimeout(uiTimer);
    uiTimer = setTimeout(hideUi, 2000);
  }

  function hideUi() {
    var v = q('video');
    if (v && v.paused === true) return; // 暂停时不收，跟抖音原生一致
    root.classList.remove('dyj-ui-on');
  }

  function installOverlay() {
    var last = 0;
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      var now = Date.now();
      if (now - last < 100) return;
      last = now;
      showUi();
    }, { passive: true });

    window.addEventListener('pointerleave', function () {
      if (uiTimer) clearTimeout(uiTimer);
      uiTimer = setTimeout(hideUi, 400);
    }, { passive: true });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) hideUi();
    });
  }

  // ────────────────────────────── 进度线 ──────────────────────────────

  function progressHost() {
    var stage = q('.slider-video');
    if (stage) {
      var host = stage.querySelector('[class*="basePlayerContainer"]') ||
        stage.querySelector('[class*="playerContainer"]') ||
        stage.querySelector('.xgplayer');
      if (host) return host;
    }
    return q('.xgplayer');
  }

  function ensureProgress() {
    var host = progressHost();
    if (!host) return false;
    if (!progressBox || !progressBox.isConnected || progressBox.parentElement !== host) {
      var box = document.createElement('div');
      box.className = 'dyj-progress';
      var fill = document.createElement('div');
      fill.className = 'dyj-progress-fill';
      box.appendChild(fill);
      host.appendChild(box);
      progressBox = box;
      progressFill = fill;
      progressUnknown = null;
    }
    return true;
  }

  function tick() {
    if (!progressFill || !progressBox) { rafId = 0; return; }
    var v = q('video');
    var unknown = true;
    if (v && !LIVE && isFinite(v.duration) && v.duration > 0) {
      var p = Math.min(1, Math.max(0, v.currentTime / v.duration));
      progressFill.style.transform = 'scaleX(' + p.toFixed(4) + ')';
      unknown = false;
    }
    if (unknown !== progressUnknown) {
      progressUnknown = unknown;
      if (unknown) progressBox.setAttribute('data-dyj-unknown', '');
      else progressBox.removeAttribute('data-dyj-unknown');
    }
    rafId = requestAnimationFrame(tick);
  }

  function startProgress() {
    if (!state.progress || LIVE) return;
    if (!ensureProgress()) return;
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  function stopProgress() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (progressBox && progressBox.parentElement) progressBox.remove();
    progressBox = null;
    progressFill = null;
    progressUnknown = null;
  }

  // ────────────────────────────── 观察与路由 ──────────────────────────────

  /**
   * 观察三个容器：导航、顶栏、播放卡片。
   * 抖音是 React 渲染，DOMContentLoaded 时 #douyin-navigation 在、header 可能还没挂上；
   * 所以缺目标就隔 800ms 再补齐（最多 6 次），不然顶栏永远不会被观察、也就永远不会标记。
   */
  function installObserver(attempt) {
    if (typeof MutationObserver !== 'function') return;
    var tries = attempt || 0;
    if (observer) observer.disconnect();

    var nav = q('#douyin-navigation');
    var hdr = q('header');
    var stage = q('.slider-video');
    var missing = (nav ? 0 : 1) + (hdr ? 0 : 1);

    observer = new MutationObserver(scheduleMark);
    [nav, hdr, stage].forEach(function (t) {
      if (t) observer.observe(t, { childList: true, subtree: true });
    });

    if (missing && tries < 6) {
      setTimeout(function () { installObserver(tries + 1); }, 800);
    }
  }

  function installRoute() {
    // SPA 路由：只比较字符串，不碰 DOM，成本可忽略。
    // 但**每次都顺手 measure 一次**：抖音的顶栏布局在 React 渲染后还会变（图片加载、用户区挂载），
    // 布局变化不会触发 MutationObserver，只靠标记那次量到的位置会偏 —— 表现就是搜索框时中时右。
    setInterval(function () {
      if (location.href !== lastHref) {
        lastHref = location.href;
        scheduleMark();
        if (state.progress) startProgress();
      }
      try { measure(); } catch (e) { /* ignore */ }
    }, 800);

    window.addEventListener('popstate', function () { lastHref = ''; });
  }

  // ────────────────────────────── 设置读写 ──────────────────────────────

  function persist(next) {
    state = S.normalizeSettings(next);
    try { browser.storage.local.set({ settings: state }); } catch (e) { log('storage write failed:', e && e.message); }
    apply(state);
  }

  function change(patch) {
    var next = Object.assign({}, state, patch);
    // 换档就套用该档预设；改开关则保持当前档位（会变成 custom）
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'mode')) {
      next = S.applyPreset(next, next.mode);
      if (next.mode !== 'off') lastMode = next.mode;
    }
    persist(next);
  }

  function installKeys() {
    document.addEventListener('keydown', function (e) {
      if (!state.shortcut || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      var k = String(e.key || '').toLowerCase();
      var handled = true;
      if (k === 'd') change({ mode: state.mode === 'off' ? lastMode : 'off' });
      else if (k === 'z') change({ mode: S.nextMode(state.mode) });
      else if (k === 's') root.classList.toggle('dyj-ui-on');
      else handled = false;
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }

  function installMessages() {
    try {
      browser.runtime.onMessage.addListener(function (msg) {
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type === 'dyj:status') {
          return Promise.resolve({
            ok: true,
            live: LIVE,
            mode: state.mode,
            label: S.modeLabel(state),
            state: state,
            hasNav: !!q('#douyin-navigation'),
            hasHeader: !!q('header'),
            hasStage: !!q('.slider-video')
          });
        }
        if (msg.type === 'dyj:change' && msg.patch && typeof msg.patch === 'object') {
          change(msg.patch);
          return Promise.resolve({ ok: true, mode: state.mode });
        }
        if (msg.type === 'dyj:nav') {
          var nav = q('#douyin-navigation');
          var items = [];
          var seenKeys = Object.create(null);
          if (nav) {
            qa('a[href]', nav).forEach(function (a) {
              var key = R.matchNavItem({ text: txt(a), href: a.getAttribute('href') || '' });
              if (!key || seenKeys[key]) return;
              seenKeys[key] = true;
              var label = key;
              for (var i = 0; i < R.NAV_ITEMS.length; i++) {
                if (R.NAV_ITEMS[i].key === key) { label = R.NAV_ITEMS[i].label; break; }
              }
              items.push({ key: key, label: label });
            });
          }
          return Promise.resolve({ ok: true, items: items, keep: state.navKeep });
        }
        return undefined;
      });
    } catch (e) { log('message channel unavailable:', e && e.message); }
  }

  // ────────────────────────────── 启动 ──────────────────────────────

  function boot() {
    if (booted) return;
    booted = true;

    apply(state);
    installOverlay();
    installKeys();
    installMessages();
    installRoute();

    try {
      browser.storage.local.get('settings').then(function (res) {
        var saved = res && res.settings;
        if (saved) {
          if (saved.mode && saved.mode !== 'off') lastMode = saved.mode;
          apply(saved);
        }
        measure();
        installObserver();
        scheduleMark();
        log('ready:', state.mode, LIVE ? 'live' : 'feed');
      }).catch(function (e) {
        log('storage read failed:', e && e.message);
        measure();
        installObserver();
        scheduleMark();
      });

      browser.storage.onChanged.addListener(function (changes, area) {
        if (area !== 'local' || !changes.settings) return;
        apply(changes.settings.newValue);
        measure();
        scheduleMark();
      });
    } catch (e) {
      log('storage unavailable:', e && e.message);
      measure();
      installObserver();
      scheduleMark();
    }
  }

  // 立刻启动，**不要等 DOMContentLoaded**：
  // 等它就意味着"页面已经画出来了、我们还没挂类"，CSS 里的 html.dyj-on 规则不匹配，
  // 顶栏那些本该隐掉的按钮会先亮相再消失（用户看到的就是"闪现一下"）。
  // boot 里所有 DOM 查询都能容忍 null，提前跑是安全的。
  boot();

  // 顶栏在"第一次标记完成"前先保持透明（见 CSS 的 dyj-ready），避免逐项闪现；
  // 兜底 600ms 无条件放行，保证任何异常下顶栏最终都会出现。
  setTimeout(function () { root.classList.add('dyj-ready'); }, 600);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      try { syncNavZone(); scheduleMark(); } catch (e) { /* ignore */ }
    }, { once: true });
  }
})();





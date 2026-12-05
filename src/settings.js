/**
 * 设置：默认值、档位预设、归一化、循环。
 *
 * 纯函数，不碰 browser.* —— 能在 Node / vm 里直接测（test/rules.test.mjs）。
 * 挂到 globalThis.DYJSettings，content script、popup 共用同一份。
 *
 * 为什么是「档位 + 开关」两层：
 *   日常只有一个决策（今天想多清静），档位负责这个；
 *   开关只做个别覆盖，改了任一开关就记成 mode:'custom'。
 *
 * 0.1.5 起每个"减法"都有独立开关（popup 里能逐项关掉），档位只是它们的预设组合。
 */
(function (g) {
  'use strict';

  var MODES = ['off', 'lite', 'theater', 'zen'];
  var NAV_MODES = ['keep', 'drawer', 'hide'];

  /** 每个档位覆盖哪些开关。缺的键用 DEFAULTS 兜。 */
  var PRESETS = {
    off: {
      nav: 'keep', topbar: false, rail: false, overlay: false, progress: false,
      cmtop: false, cmhead: false, promo: false, searchRight: false,
      live: false, liveGift: false, liveBanner: false, liveRank: false, liveRec: false, liveClean: false,
    liveFill: true, liveFill: false
    },
    lite: {
      nav: 'keep', topbar: true, rail: false, overlay: false, progress: false,
      cmtop: true, cmhead: true, promo: true, searchRight: true,
      live: true, liveGift: true, liveBanner: true, liveRank: false, liveRec: false, liveClean: false,
    liveFill: true, liveFill: true
    },
    theater: {
      nav: 'drawer', topbar: true, rail: false, overlay: true, progress: true,
      cmtop: true, cmhead: true, promo: true, searchRight: true,
      live: true, liveGift: true, liveBanner: true, liveRank: true, liveRec: false, liveClean: false,
    liveFill: true, liveFill: true
    },
    zen: {
      nav: 'hide', topbar: true, rail: true, overlay: true, progress: true,
      cmtop: true, cmhead: true, promo: true, searchRight: true,
      live: true, liveGift: true, liveBanner: true, liveRank: true, liveRec: true, liveClean: true, liveFill: true
    }
  };

  /** 开关键。cmFold / shortcut 不属于档位，永远取默认值。 */
  var FLAGS = [
    'topbar', 'rail', 'overlay', 'progress', 'cmtop', 'cmhead', 'promo', 'searchRight',
    'live', 'liveGift', 'liveBanner', 'liveRank', 'liveRec', 'liveClean', 'liveFill',
    'cmFold', 'shortcut'
  ];

  var DEFAULTS = {
    mode: 'lite',
    nav: 'keep',
    topbar: true,
    rail: false,
    overlay: false,
    progress: false,
    cmtop: true,
    cmhead: true,
    promo: true,
    searchRight: true,
    live: true,
    liveGift: true,
    liveBanner: true,
    liveRank: false,
    liveRec: false,
    liveClean: false,
    liveFill: true,
    cmFold: true,
    shortcut: true,
    navKeep: []
  };

  /** popup 里逐项开关的文案（顺序即展示顺序）。 */
  var SWITCHES = [
    { key: 'topbar', label: '顶栏入口精简', hint: '隐藏充值 / 客户端 / 通知 / 消息 / 投稿；搜索与头像永远留' },
    { key: 'searchRight', label: '搜索框靠右', hint: '搜索框右推、贴着头像左侧（关掉则保持抖音默认居中）' },
    { key: 'rail', label: '互动栏只留四件', hint: '点赞 / 评论 / 收藏 / 分享；其余（更多、听抖音、推荐人数）收起' },
    { key: 'overlay', label: '浮层自动隐退', hint: '鼠标静止 2 秒后收起标题、互动栏、控制条' },
    { key: 'progress', label: '自绘进度线', hint: '底部 2px 进度条（原生控制条隐退时用）' },
    { key: 'cmtop', label: '评论区顶部 tab 收起', hint: '弹层里那排 AI / TA的作品 / 评论 / 合集 / 相关推荐' },
    { key: 'cmhead', label: '评论区标题行收起', hint: '/video/ 页里的「全部评论」「热度/时间」那两行' },
    { key: 'cmFold', label: '评论面板默认收起', hint: '打开详情时不要自动展开评论' },
    { key: 'promo', label: '推广 / 页脚 / 下载卡', hint: '商品卡、游戏卡、备案页脚、「下载 APP」浮条' },
    { key: 'live', label: '直播站净化（总开关）', hint: '关掉后下面几项全部不生效' },
    { key: 'liveGift', label: '直播 · 礼物托盘与特效', hint: '飘屏礼物条、全屏礼物动画' },
    { key: 'liveBanner', label: '直播 · 展陈横幅', hint: '直播间顶部的活动横幅' },
    { key: 'liveRank', label: '直播 · 榜单与推荐位', hint: '贡献榜、猜你喜欢' },
    { key: 'liveClean', label: '直播 · 极简布局', hint: '中间只留直播画面：顶部频道条、右下角冗余按钮收掉，右侧只留评论 + 设置' },
    { key: 'liveFill', label: '直播 · 画面铺满', hint: '竖屏直播按容器裁切放大（object-fit: cover）—— 画面更大，但上下会被裁掉一点；关掉则完整显示、两侧留黑' },
    { key: 'shortcut', label: '快捷键', hint: 'Alt+Shift+D 开/关，Z 循环档位，S 手动显隐' }
  ];

  var LABELS = { off: '原样', lite: '轻简', theater: '影院', zen: '极简', custom: '自定义' };

  /** 与 rules.js 的 NAV_ITEMS 对应；这里只用来校验用户勾选的值。 */
  var NAV_KEYS = ['jingxuan', 'recommend', 'ai', 'follow', 'friend', 'mine', 'live', 'vs', 'series', 'microgame'];

  function bool(v, d) { return typeof v === 'boolean' ? v : d; }

  /** 合并默认值、校验档位、丢弃未知键。脏数据不崩，非法档位落回默认档。 */
  function normalizeSettings(input) {
    var src = (input && typeof input === 'object') ? input : {};
    var mode = MODES.indexOf(src.mode) >= 0 ? src.mode : DEFAULTS.mode;
    var preset = PRESETS[mode] || PRESETS[DEFAULTS.mode];
    var out = { mode: mode };
    out.nav = NAV_MODES.indexOf(src.nav) >= 0 ? src.nav : preset.nav;
    for (var i = 0; i < FLAGS.length; i++) {
      var k = FLAGS[i];
      var fallback = Object.prototype.hasOwnProperty.call(preset, k) ? preset[k] : DEFAULTS[k];
      out[k] = bool(src[k], fallback);
    }
    out.navKeep = Array.isArray(src.navKeep)
      ? src.navKeep.filter(function (v) { return NAV_KEYS.indexOf(v) >= 0; })
      : [];
    return out;
  }

  /** off → lite → theater → zen → off */
  function nextMode(mode) {
    var i = MODES.indexOf(mode);
    if (i < 0) return MODES[0];
    return MODES[(i + 1) % MODES.length];
  }

  /** 把档位预设摊平到一份完整设置上（换档时调用）。 */
  function applyPreset(state, mode) {
    var base = normalizeSettings(state);
    var next = normalizeSettings(Object.assign({}, base, PRESETS[mode] || {}, { mode: mode }));
    return next;
  }

  /** 用户改过任一开关 → 与当前档位预设不一致 → 视为自定义。 */
  function isCustom(state) {
    var s = normalizeSettings(state);
    var p = PRESETS[s.mode];
    if (!p) return true;
    if (s.nav !== p.nav) return true;
    for (var i = 0; i < FLAGS.length; i++) {
      var k = FLAGS[i];
      if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
      if (s[k] !== p[k]) return true;
    }
    return false;
  }

  function modeLabel(state) {
    var s = typeof state === 'string' ? { mode: state } : normalizeSettings(state);
    if (s.mode === 'off') return LABELS.off;
    return isCustom(s) ? LABELS.custom : (LABELS[s.mode] || s.mode);
  }

  g.DYJSettings = {
    MODES: MODES,
    NAV_MODES: NAV_MODES,
    PRESETS: PRESETS,
    FLAGS: FLAGS,
    DEFAULTS: DEFAULTS,
    LABELS: LABELS,
    SWITCHES: SWITCHES,
    NAV_KEYS: NAV_KEYS,
    normalizeSettings: normalizeSettings,
    nextMode: nextMode,
    applyPreset: applyPreset,
    isCustom: isCustom,
    modeLabel: modeLabel
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);


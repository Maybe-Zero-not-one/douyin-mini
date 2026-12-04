/**
 * 设置：默认值、档位预设、归一化、循环。
 *
 * 纯函数，不碰 browser.* —— 能在 Node / vm 里直接测（test/rules.test.mjs）。
 * 挂到 globalThis.DYJSettings，content script、popup 共用同一份。
 *
 * 为什么是「档位 + 开关」两层：
 *   日常只有一个决策（今天想多清静），档位负责这个；
 *   开关只做个别覆盖，改了任一开关就记成 mode:'custom'。
 */
(function (g) {
  'use strict';

  var MODES = ['off', 'lite', 'theater', 'zen'];
  var NAV_MODES = ['keep', 'drawer', 'hide'];

  /** 每个档位覆盖哪些开关。缺的键用 DEFAULTS 兜。 */
  var PRESETS = {
    off:     { nav: 'keep',   topbar: false, rail: false, overlay: false, progress: false, cmtop: false, live: false },
    lite:    { nav: 'keep',   topbar: true,  rail: false, overlay: false, progress: false, cmtop: true,  live: true  },
    theater: { nav: 'drawer', topbar: true,  rail: false, overlay: true,  progress: true,  cmtop: true,  live: true  },
    zen:     { nav: 'hide',   topbar: true,  rail: true,  overlay: true,  progress: true,  cmtop: true,  live: true  }
  };

  /** 开关键。cmFold / shortcut 不属于档位，永远取默认值。 */
  var FLAGS = ['topbar', 'rail', 'overlay', 'progress', 'cmtop', 'live', 'cmFold', 'shortcut'];

  var DEFAULTS = {
    mode: 'lite',
    nav: 'keep',
    topbar: true,
    rail: false,
    overlay: false,
    progress: false,
    cmtop: true,
    live: true,
    cmFold: true,
    shortcut: true,
    navKeep: []
  };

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
    normalizeSettings: normalizeSettings,
    nextMode: nextMode,
    applyPreset: applyPreset,
    isCustom: isCustom,
    modeLabel: modeLabel
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

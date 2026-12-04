/**
 * 语义匹配：导航项、顶栏入口、互动栏、评论顶部 tab、推广文案。
 *
 * 全部是纯函数（输入是值，输出是值），不碰 browser.* —— 这是「改版只是失效、
 * 不会把页面弄坏」的底盘，也是 test/rules.test.mjs 能在毫秒级跑完的原因。
 *
 * 选择器优先级：id > data-e2e > 文案/href > 结构 > 稳定类名片段 > 哈希类名（禁止）。
 * 实测（2026-11-30）：导航项 class 已哈希成 RZuwF26I AbEFhGHq，所以这里只用 href + 文案。
 */
(function (g) {
  'use strict';

  var NAV_ITEMS = [
    { key: 'jingxuan',  label: '精选',   href: /\/jingxuan/ },
    { key: 'recommend', label: '推荐',   href: /recommend=1/ },
    { key: 'ai',        label: 'AI抖音', href: /\/aisearch/ },
    { key: 'follow',    label: '关注',   href: /\/follow/ },
    { key: 'friend',    label: '朋友',   href: /\/friend/ },
    { key: 'mine',      label: '我的',   href: /\/user\/self/ },
    { key: 'live',      label: '直播',   href: /live\.douyin\.com/ },
    { key: 'vs',        label: '放映厅', href: /\/vs(\/|\?|$)/ },
    { key: 'series',    label: '短剧',   href: /\/series/ },
    { key: 'microgame', label: '小游戏', href: /\/microgame/ }
  ];

  /** 导航里的推广行（下载卡、电商、招聘……）。 */
  var PROMO_TEXT = [
    /下载\s*APP/i, /下载抖音/, /手机随时看/, /扫码登录/, /打开\s*APP/i,
    /充钻石|充值/, /广告投放/, /抖音电商/, /加入我们/, /关于我们/, /意见反馈/
  ];

  /** 备案与协议类页脚：纯噪声，任何档位都隐。 */
  var COMPLIANCE = [
    /京ICP备|京公网安备|ICP证/, /广播电视节目制作/, /增值电信业务/, /网络文化经营/,
    /信息网络传播视听/, /人服证字/, /互联网宗教/, /药品医疗器械/, /互联网新闻信息/,
    /网络谣言曝光台/, /有害信息举报/, /违法和不良信息/, /电子营业执照/, /^©|版权/,
    /用户服务协议/, /隐私政策/, /账号找回/, /联系我们/, /友情链接/, /站点地图/
  ];

  var TOPBAR = [
    { kind: 'download', re: /客户端|下载|下载APP/i },
    { kind: 'charge',   re: /充钻石|充值/ },
    { kind: 'notice',   re: /^通知$/ },
    { kind: 'im',       re: /^消息$|私信/ },
    { kind: 'post',     re: /投稿|发布作品|创作者中心/ },
    { kind: 'search',   re: /^搜索$/ },
    { kind: 'login',    re: /^登录$|^注册$/ }
  ];

  var CM_TABS = [
    { kind: 'cmai',      re: /^AI/ },
    { kind: 'cmworks',   re: /作品/ },
    { kind: 'cmcomment', re: /^评论/ },
    { kind: 'cmmix',     re: /合集/ },
    { kind: 'cmrec',     re: /相关推荐|^推荐$/ },
    { kind: 'cmhot',     re: /热点|热榜/ },
    { kind: 'cmsearch',  re: /大家都在搜/ }
  ];

  /** 右侧互动栏：data-e2e 值是实测最稳的那一组。 */
  var RAIL = {
    'video-player-digg': 'digg',
    'feed-comment-icon': 'comment',
    'video-player-collect': 'collect',
    'video-player-share': 'share',
    'video-play-more': 'more'
  };

  var AI_TEXT = /^(AI|问问\s*AI|AI\s*总结|识别画面)/i;

  function text(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  /** 导航项身份；认不出返回 null（调用方据此保持原样）。 */
  function matchNavItem(input) {
    var href = String((input && input.href) || '');
    var t = text(input && input.text);
    for (var i = 0; i < NAV_ITEMS.length; i++) {
      if (href && NAV_ITEMS[i].href.test(href)) return NAV_ITEMS[i].key;
    }
    for (var j = 0; j < NAV_ITEMS.length; j++) {
      if (t && t === NAV_ITEMS[j].label) return NAV_ITEMS[j].key;
    }
    return null;
  }

  function isPromoText(v) {
    var t = text(v);
    if (!t || t.length > 40) return false;
    for (var i = 0; i < PROMO_TEXT.length; i++) if (PROMO_TEXT[i].test(t)) return true;
    return false;
  }

  function isCompliance(v) {
    var t = text(v);
    if (!t) return false;
    for (var i = 0; i < COMPLIANCE.length; i++) if (COMPLIANCE[i].test(t)) return true;
    return false;
  }

  /**
   * 导航要隐哪些行。
   * rows: [{ text, href }]，返回下标数组。
   * opts.keep：用户勾选要保留的入口 key 列表。非空时"只留这些"，其余全隐；
   * 空数组则回到默认策略（AI 隐、推广与备案隐、其余保留）。
   */
  function planNavHide(rows, opts) {
    var list = Array.isArray(rows) ? rows : [];
    var keepAi = !!(opts && opts.keepAi);
    var keep = (opts && Array.isArray(opts.keep) && opts.keep.length) ? opts.keep : null;
    var hide = [];
    for (var i = 0; i < list.length; i++) {
      var row = list[i] || {};
      var t = text(row.text);
      var href = String(row.href || '');
      var key = matchNavItem({ text: t, href: href });

      if (!key) {
        if (isCompliance(t) || isPromoText(t)) hide.push(i);
        continue;
      }
      if (keep) {
        if (keep.indexOf(key) < 0) hide.push(i);
        continue;
      }
      if (key === 'ai' && !keepAi) { hide.push(i); continue; }
    }
    return hide;
  }

  /** 顶栏入口归类；认不出返回 null（保持原样）。 */
  function topbarKind(v, href) {
    var t = text(v);
    var h = String(href || '');
    if (/download\/pc|downloader/i.test(h)) return 'download';
    if (/creator\.douyin\.com/i.test(h)) return 'post';
    for (var i = 0; i < TOPBAR.length; i++) {
      if (TOPBAR[i].re.test(t)) return TOPBAR[i].kind;
    }
    return null;
  }

  /** 评论面板顶部 tab 归类。 */
  function commentTabKind(v) {
    var t = text(v);
    if (!t || t.length > 12) return null;
    for (var i = 0; i < CM_TABS.length; i++) {
      if (CM_TABS[i].re.test(t)) return CM_TABS[i].kind;
    }
    return null;
  }

  /** data-e2e → 互动栏语义名。 */
  function railKind(e2e) {
    return RAIL[String(e2e || '')] || null;
  }

  /** 文案像不像「AI 按钮」（左下文案下方那个小按钮）。 */
  function isAiButton(v) {
    var t = text(v);
    return !!t && t.length <= 12 && AI_TEXT.test(t);
  }

  /** 顶栏运营位里的「壁纸」入口：文本是叶子，挂在 PACE-ISLAND 里。 */
  function isWallpaperText(v) {
    var t = text(v);
    return t === '壁纸' || t === '壁纸壁纸';
  }

  g.DYJRules = {
    NAV_ITEMS: NAV_ITEMS,
    RAIL: RAIL,
    matchNavItem: matchNavItem,
    planNavHide: planNavHide,
    isPromoText: isPromoText,
    isCompliance: isCompliance,
    topbarKind: topbarKind,
    commentTabKind: commentTabKind,
    railKind: railKind,
    isAiButton: isAiButton,
    isWallpaperText: isWallpaperText
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

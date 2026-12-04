/**
 * 纯函数测试：不需要浏览器，毫秒级。
 *
 * 用 node:vm 直接执行 src/settings.js 与 src/rules.js —— 它们挂在 globalThis 上，
 * 正好能被 sandbox 接住，不需要给内容脚本加 export（那会破坏 content_scripts 的普通脚本加载）。
 *
 *   node test/rules.test.mjs
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', 'src');

const sandbox = vm.createContext({ console });
for (const name of ['settings.js', 'rules.js']) {
  const code = await fs.readFile(path.join(SRC, name), 'utf8');
  vm.runInContext(code, sandbox, { filename: name });
}
const S = sandbox.DYJSettings;
const R = sandbox.DYJRules;

let pass = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; }
  else { fails.push({ label, detail }); console.log(`  ✗ ${label}${detail ? '  → ' + detail : ''}`); }
}
function eq(a, b, label) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  ok(same, label, same ? '' : `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

// ── 设置归一化 ───────────────────────────────────────────────
eq(S.normalizeSettings(null).mode, 'lite', 'null 设置落回默认档 lite');
eq(S.normalizeSettings({ mode: 'nope' }).mode, 'lite', '非法档位落回默认档');
eq(S.normalizeSettings({ mode: 'zen' }).nav, 'hide', 'zen 档导航隐藏');
eq(S.normalizeSettings({ mode: 'zen' }).rail, true, 'zen 档互动栏隐退');
eq(S.normalizeSettings({ mode: 'theater' }).overlay, true, 'theater 档浮层隐退');
eq(S.normalizeSettings({ mode: 'off' }).topbar, false, 'off 档不精简顶栏');
eq(S.normalizeSettings({ mode: 'lite', topbar: false }).topbar, false, '用户值优先于预设');
eq(S.normalizeSettings({ mode: 'lite', nav: 'bogus' }).nav, 'keep', '非法 nav 落回预设');
eq(typeof S.normalizeSettings({ mode: 'lite', cmFold: 'yes' }).cmFold, 'boolean', '非布尔开关被纠正');
eq(S.normalizeSettings({ mode: 'lite', extra: 1 }).extra, undefined, '未知键被丢弃');

// ── 档位循环 ─────────────────────────────────────────────────
eq(S.nextMode('off'), 'lite', 'off → lite');
eq(S.nextMode('lite'), 'theater', 'lite → theater');
eq(S.nextMode('theater'), 'zen', 'theater → zen');
eq(S.nextMode('zen'), 'off', 'zen → off');
eq(S.nextMode('bogus'), 'off', '未知档 → 回到开头');

// ── 预设与自定义 ─────────────────────────────────────────────
const theater = S.applyPreset(S.normalizeSettings(null), 'theater');
eq(theater.nav, 'drawer', '套用 theater 预设 → 抽屉');
eq(theater.progress, true, '套用 theater 预设 → 进度线开');
eq(S.isCustom(theater), false, '刚套完预设不算自定义');
eq(S.isCustom({ ...theater, rail: true }), true, '改过开关 → 自定义');
eq(S.modeLabel(theater), '影院', '档位标签');
eq(S.modeLabel({ ...theater, rail: true }), '自定义', '自定义标签');

// ── 导航识别 ─────────────────────────────────────────────────
const navCases = [
  ['https://www.douyin.com/jingxuan?from_nav=1', '精选', 'jingxuan'],
  ['https://www.douyin.com/?recommend=1&from_nav=1', '推荐', 'recommend'],
  ['https://www.douyin.com/aisearch?from_nav=1', 'AI抖音', 'ai'],
  ['https://www.douyin.com/follow?from_nav=1', '关注', 'follow'],
  ['https://www.douyin.com/friend?from_nav=1', '朋友', 'friend'],
  ['https://www.douyin.com/user/self?from_nav=1', '我的', 'mine'],
  ['https://live.douyin.com/?from_nav=1', '直播', 'live'],
  ['https://www.douyin.com/vs?from_nav=1', '放映厅', 'vs'],
  ['https://www.douyin.com/series?from_nav=1', '短剧', 'series'],
  ['https://www.douyin.com/microgame?from_nav=1', '小游戏', 'microgame']
];
for (const [href, text, expect] of navCases) {
  eq(R.matchNavItem({ href, text }), expect, `导航识别：${text}`);
}
eq(R.matchNavItem({ href: '', text: '推荐' }), 'recommend', '只给文案也能认');
eq(R.matchNavItem({ href: 'https://example.com/x', text: '随便' }), null, '认不出返回 null');

// ── 导航藏谁 ─────────────────────────────────────────────────
const navRows = [
  { href: 'https://www.douyin.com/jingxuan?from_nav=1', text: '精选' },
  { href: 'https://www.douyin.com/aisearch?from_nav=1', text: 'AI抖音' },
  { href: 'https://www.douyin.com/downloadpage/pc', text: '下载抖音' },
  { href: 'https://beian.miit.gov.cn/', text: '京ICP备16016397号-3' },
  { href: '', text: '手机随时看更方便 下载 APP' },
  { href: 'https://www.douyin.com/aboutus/', text: '关于我们' },
  { href: '', text: '' },
  { href: 'https://www.douyin.com/htmlmap/hotauthor_0_1', text: '站点地图' }
];
const hidden = R.planNavHide(navRows);
eq(hidden.slice().sort((a, b) => a - b), [1, 2, 3, 4, 5, 7], '导航：AI/下载/备案/推广/关于/站点地图被隐，精选与空行保留');
eq(R.planNavHide(navRows, { keepAi: true }).indexOf(1), -1, 'keepAi 时保留 AI 入口');
eq(R.planNavHide([]), [], '空导航 → 什么都不动');

// 用户勾选"只留精选和推荐"：其余主入口也要隐掉
const keepOnly = R.planNavHide(navRows, { keep: ['jingxuan', 'recommend'] });
eq(keepOnly.slice().sort((a, b) => a - b), [1, 2, 3, 4, 5, 7], 'keep 模式：只留勾选的，其余全隐');
eq(R.planNavHide(navRows, { keep: [] }), [1, 2, 3, 4, 5, 7], 'keep 为空数组时回到默认策略');
eq(R.planNavHide(navRows, { keep: ['jingxuan'] }).indexOf(0), -1, 'keep 里的入口保留');

// ── 推广与备案文案 ───────────────────────────────────────────
ok(R.isPromoText('下载 APP'), '识别「下载 APP」');
ok(R.isPromoText('充钻石'), '识别「充钻石」');
ok(!R.isPromoText('这是一条很长的视频标题，讲的是怎么在雨天拍出电影感，顺便聊聊镜头选择'), '长文本不当推广');
ok(!R.isPromoText(''), '空文本不算');
ok(R.isCompliance('京公网安备11010802050006号'), '识别备案号');
ok(R.isCompliance('用户服务协议'), '识别协议链接');
ok(!R.isCompliance('今天吃什么'), '普通文本不算备案');

// ── 顶栏入口 ─────────────────────────────────────────────────
eq(R.topbarKind('客户端', 'https://www.douyin.com/download/pc/obj/x.exe'), 'download', '顶栏：客户端');
eq(R.topbarKind('通知', ''), 'notice', '顶栏：通知');
eq(R.topbarKind('消息', ''), 'im', '顶栏：消息');
eq(R.topbarKind('充钻石', ''), 'charge', '顶栏：充钻石');
eq(R.topbarKind('投稿', ''), 'post', '顶栏：投稿');
eq(R.topbarKind('搜索', ''), 'search', '顶栏：搜索（要保留）');
eq(R.topbarKind('登录', ''), 'login', '顶栏：登录（要保留）');
eq(R.topbarKind('', 'https://creator.douyin.com/creator-micro/home'), 'post', '顶栏：创作者中心按 href 识别');
eq(R.topbarKind('某个新按钮', ''), null, '认不出的顶栏项不动');

// ── 评论顶部 tab ─────────────────────────────────────────────
eq(R.commentTabKind('AI 总结'), 'cmai', '评论 tab：AI');
eq(R.commentTabKind('TA的作品'), 'cmworks', '评论 tab：作品');
eq(R.commentTabKind('评论 128'), 'cmcomment', '评论 tab：评论');
eq(R.commentTabKind('合集'), 'cmmix', '评论 tab：合集');
eq(R.commentTabKind('相关推荐'), 'cmrec', '评论 tab：相关推荐');
eq(R.commentTabKind('热点'), 'cmhot', '评论 tab：热点');
eq(R.commentTabKind('大家都在搜'), 'cmsearch', '评论 tab：大家都在搜');
eq(R.commentTabKind('说点什么...'), null, '认不出的 tab 不动');

// ── 互动栏 ───────────────────────────────────────────────────
eq(R.railKind('video-play-more'), 'more', '互动栏：更多');
eq(R.railKind('video-player-digg'), 'digg', '互动栏：点赞');
eq(R.railKind('unknown-e2e'), null, '未知 e2e 返回 null');

// ── AI 按钮 ──────────────────────────────────────────────────
ok(R.isAiButton('AI 总结'), '识别 AI 按钮');
ok(!R.isAiButton('这条文案很长很长很长很长很长'), '长文案不算 AI 按钮');

// ── 收尾 ─────────────────────────────────────────────────────
console.log(`\n纯函数测试 ${pass} 条，${fails.length ? `❌ ${fails.length} 条失败` : '✅ 全过'}`);
if (fails.length) {
  console.log('\n失败明细：');
  for (const f of fails) console.log(`  - ${f.label}${f.detail ? '\n    ' + f.detail : ''}`);
  process.exit(1);
}

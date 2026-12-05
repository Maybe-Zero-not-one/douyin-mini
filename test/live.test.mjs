/**
 * 真 Firefox 验证：装扩展 → 打开抖音 → 断言页面真的被改过。
 *
 * 做法照 split-proxy：一次性的 profile + `--remote-debugging-port` + WebDriver BiDi，
 * 用 `webExtension.install` 直接装 `src\` 目录，跑完删 profile。不碰日常 Firefox。
 *
 * 断言的都是「行为」，不是扩展内部状态：
 *   - <html> 上有没有 dyj-on / dyj-mode-*
 *   - 导航里有没有被标记的行、顶栏有没有被藏掉的入口
 *
 *   node test/live.test.mjs
 *   FX_BIN=D:\Firefox\firefox.exe（默认值就是它）
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', 'src');
const FIREFOX = process.env.FX_BIN || 'D:\\Firefox\\firefox.exe';
const NAV_TIMEOUT = Number(process.env.FX_NAV_TIMEOUT || 60000);
const SETTLE = Number(process.env.FX_SETTLE || 6000);

const results = [];
const ok = (cond, label, detail) => {
  results.push({ label, pass: !!cond, detail: cond ? '' : String(detail ?? '') });
  console.log(`  ${cond ? '✓' : '✗'} ${label}${cond ? '' : '   ' + (detail ?? '')}`);
};

const freePort = () => new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withBrowser(fn) {
  // FX_PROFILE_USE：直接用一个已登录的 profile（不复制、不删）
  // FX_PROFILE_SRC：从它复制 cookie/key/prefs 到临时 profile（更稳，避开 profile 内部状态）
  const useExisting = process.env.FX_PROFILE_USE;
  const copyFrom = process.env.FX_PROFILE_SRC;
  const profile = useExisting || path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'douyin-mini', 'fx-run');
  const port = await freePort();

  if (useExisting) {
    for (const f of ['sessionstore.jsonlz4', 'sessionstore-backups', 'lock', '.parentlock']) {
      await fs.rm(path.join(profile, f), { recursive: true, force: true }).catch(() => {});
    }
  } else {
    // 固定路径 + 每次清空：换新目录会让 Firefox 每次登记一条「配置文件 N」
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
    await fs.mkdir(profile, { recursive: true });
    if (copyFrom) {
      for (const f of ['cookies.sqlite', 'cookies.sqlite-wal', 'cookies.sqlite-shm', 'key4.db', 'prefs.js']) {
        await fs.copyFile(path.join(copyFrom, f), path.join(profile, f)).catch(() => {});
      }
      await fs.writeFile(path.join(profile, 'user.js'), [
        'user_pref("remote.active-protocols", 3);',
        'user_pref("browser.shell.checkDefaultBrowser", false);',
        'user_pref("datareporting.policy.dataSubmissionEnabled", false);'
      ].join('\n'), 'utf8');
    }
  }

  if (!await fs.stat(FIREFOX).then(() => true).catch(() => false)) {
    throw new Error(`找不到 Firefox：${FIREFOX}（用 FX_BIN 指过去）`);
  }

  const ff = spawn(FIREFOX, ['-no-remote', '-new-instance', '-headless',
    '--window-size=1440,900',
    '--remote-debugging-port', String(port), '-profile', profile, 'about:blank'], { stdio: 'ignore' });

  let up = false;
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
      if (r.status < 500) { up = true; break; }
    } catch { /* 还没起 */ }
  }
  if (!up) { ff.kill(); throw new Error('Firefox 没起来（远程调试端口没响应）'); }

  const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const logs = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id !== undefined) {
      const p = pending.get(m.id);
      if (p) { pending.delete(m.id); m.type === 'error' ? p.rej(new Error(`${m.error}: ${m.message}`)) : p.res(m.result); }
      return;
    }
    if (m.method === 'log.entryAdded') logs.push(m.params);
  });
  const call = (method, params = {}, ms = 30000) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('超时 ' + method)); } }, ms);
  });

  try {
    await call('session.new', { capabilities: {} });
    await call('session.subscribe', { events: ['log.entryAdded'] }).catch(() => {});
    const ctx = (await call('browsingContext.getTree', {})).contexts[0].context;
    return await fn({ call, ctx, logs, profile });
  } finally {
    try { await call('session.end', {}); } catch { /* 已关 */ }
    try { ws.close(); } catch { /* 已关 */ }
    ff.kill();
    await sleep(600);
    if (!useExisting) await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * BiDi 的返回值是 RemoteValue 包装：{ type:'object', value:[[k, RemoteValue], …] }。
 * 不解包的话 `.cls` 永远是 undefined —— 第一版就栽在这儿（断言全红但页面其实是对的）。
 */
function unwrap(v) {
  if (v == null) return undefined;
  switch (v.type) {
    case 'undefined': return undefined;
    case 'null': return null;
    case 'string':
    case 'number':
    case 'boolean':
    case 'bigint':
      return v.value;
    case 'array':
    case 'set':
      return (v.value || []).map(unwrap);
    case 'object':
    case 'map': {
      const out = {};
      for (const pair of (v.value || [])) {
        const k = Array.isArray(pair) ? pair[0] : null;
        const val = Array.isArray(pair) ? pair[1] : null;
        out[typeof k === 'string' ? k : unwrap(k)] = unwrap(val);
      }
      return out;
    }
    default:
      return v.value;
  }
}

async function evalJs(call, ctx, expression, ms = 20000) {
  const r = await call('script.evaluate', {
    expression,
    target: { context: ctx },
    awaitPromise: true,
    resultOwnership: 'none'
  }, ms);
  if (r && r.type === 'exception') throw new Error(r.exceptionDetails?.text || '脚本异常');
  if (r && r.result && r.result.type === 'exception') throw new Error(r.result.exceptionDetails?.text || '脚本异常');
  if (!r || !r.result) throw new Error('evaluate 没有返回结果');
  return unwrap(r.result);
}

async function nav(call, ctx, url, ms = NAV_TIMEOUT) {
  const t0 = Date.now();
  try {
    await call('browsingContext.navigate', { context: ctx, url, wait: 'complete' }, ms);
    return { ok: true, ms: Date.now() - t0 };
  } catch (error) {
    return { ok: false, ms: Date.now() - t0, error: error.message };
  }
}

/** 抖音是 React 渲染：类先挂上、顶栏后挂上，固定 sleep 会偶发假红。轮询到条件成立为止。 */
async function waitFor(call, ctx, expression, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if (await evalJs(call, ctx, expression)) return true;
    } catch { /* 页面切换中，重试 */ }
    await sleep(400);
  }
  return false;
}

// ══════════════════════════════════════════════════════════════════
console.log(`── 用 ${FIREFOX} 起一次性 profile ──`);

await withBrowser(async ({ call, ctx, logs }) => {
  let extId = null;
  try {
    const r = await call('webExtension.install', { extensionData: { type: 'path', path: SRC } });
    extId = r?.extension;
    ok(!!extId, `扩展装上了：${extId || '(无 id)'}`);
  } catch (error) {
    ok(false, '扩展装得上（manifest 合法）', error.message);
    return;
  }

  await sleep(1500);

  // ── 精选页（未登录也会停在这里） ──
  const page = await nav(call, ctx, 'https://www.douyin.com/jingxuan');
  ok(page.ok, `打开 www.douyin.com/jingxuan（${page.ms}ms）`, page.error);

  const settled = await waitFor(call, ctx, `(() =>
    /dyj-mode-/.test(document.documentElement.className) &&
    !!document.querySelector('#douyin-navigation [data-dyj-nav-hide]') &&
    !!document.querySelector('header [data-dyj-topbar-hide]')
  )()`, 20000);
  ok(settled, '内容脚本 20 秒内完成首轮标记（导航 + 顶栏）');

  const info = await evalJs(call, ctx, `(() => ({
    href: location.href,
    cls: document.documentElement.className,
    navHidden: document.querySelectorAll('#douyin-navigation [data-dyj-nav-hide]').length,
    navItems: document.querySelectorAll('#douyin-navigation a[href]').length,
    topbarHidden: document.querySelectorAll('header [data-dyj-topbar-hide]').length,
    hasNav: !!document.querySelector('#douyin-navigation')
  }))()`);

  ok(/dyj-on/.test(info.cls || ''), 'html 上有 dyj-on（内容脚本真的跑了）', info.cls);
  ok(/dyj-mode-(off|lite|theater|zen)/.test(info.cls || ''), '落在一个已知档位上', info.cls);
  ok(info.hasNav, '找到了 #douyin-navigation');
  ok(info.navHidden > 0, `导航里有 ${info.navHidden} 行被标记隐藏`, `nav 里共 ${info.navItems} 个链接，一个都没标记`);
  ok(info.topbarHidden > 0, `顶栏里有 ${info.topbarHidden} 个入口被标记隐藏`, '顶栏一个都没标记');

  // 被藏掉的到底是哪些 —— 防止"隐了个空 div 也算过"
  const navHiddenText = await evalJs(call, ctx, `(() => Array.from(document.querySelectorAll('#douyin-navigation [data-dyj-nav-hide]')).map(e => (e.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 20)).filter(Boolean).slice(0, 8))()`);
  ok(Array.isArray(navHiddenText) && navHiddenText.length > 0,
    `被藏的行有文案：${JSON.stringify(navHiddenText)}`, '被藏的行全是空文本');

  const topbarHidden = await evalJs(call, ctx, `(() => Array.from(document.querySelectorAll('header [data-dyj-topbar-hide]')).map(e => (e.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 10)).filter(Boolean).slice(0, 6))()`);
  ok(Array.isArray(topbarHidden) && topbarHidden.length > 0,
    `被藏的顶栏项：${JSON.stringify(topbarHidden)}`, '被藏的顶栏项全是空文本');

  // 搜索框必须还在（精简不是把功能删了）
  const searchAlive = await evalJs(call, ctx, `(() => { const el = document.querySelector('[data-e2e="searchbar-input"]'); return !!el && getComputedStyle(el).display !== 'none'; })()`);
  ok(searchAlive, '搜索框仍然可见');

  // 头像必须活着：「壁纸」那一排运营位和头像在同一个容器里，误伤会把头像一起干掉（踩过）
  const tb = await evalJs(call, ctx, `(() => {
    const hdr = document.querySelector('header');
    const av = Array.from(hdr.querySelectorAll('[data-e2e="live-avatar"]')).find(el => el.getBoundingClientRect().width > 0);
    const sb = hdr.querySelector('[data-dyj-search]');
    const wp = Array.from(hdr.querySelectorAll('*')).find(el => !el.children.length && (el.textContent || '').trim() === '壁纸');
    return {
      avatarX: av ? Math.round(av.getBoundingClientRect().x) : -1,
      searchRight: sb ? Math.round(sb.getBoundingClientRect().right) : -1,
      wallpaperVisible: !!(wp && wp.getBoundingClientRect().width > 0)
    };
  })()`);
  ok(tb.avatarX > 0, `顶栏头像可见（x=${tb.avatarX}）`, '头像被误伤了');
  ok(tb.wallpaperVisible === false, '「壁纸」按钮已隐藏', '「壁纸」还在');

  // 布局 B：搜索块贴着头像左侧（间距应远小于"居中"时的几百 px）
  const gap = tb.avatarX - tb.searchRight;
  ok(tb.searchRight > 0 && gap >= 0 && gap < 40, `搜索块贴在头像左侧（间距 ${gap}px）`, `间距 ${gap}px，布局 B 没生效`);

  // 标记必须真的落到 CSS 上（display:none），不是"打了个属性没人理"
  const navDisplay = await evalJs(call, ctx, `(() => {
    const el = document.querySelector('#douyin-navigation [data-dyj-nav-hide]');
    return el ? getComputedStyle(el).display : 'missing';
  })()`);
  ok(navDisplay === 'none', '被标记的导航行真的不显示了', String(navDisplay));

  const topbarDisplay = await evalJs(call, ctx, `(() => {
    const el = document.querySelector('header [data-dyj-topbar-hide]');
    return el ? getComputedStyle(el).display : 'missing';
  })()`);
  ok(topbarDisplay === 'none', '被标记的顶栏入口真的不显示了', String(topbarDisplay));

  // ── 快捷键换档：lite → theater → zen ──
  async function pressAltShiftZ() {
    await call('input.performActions', {
      context: ctx,
      actions: [{
        type: 'key',
        id: 'kbd',
        actions: [
          { type: 'keyDown', value: '\uE00A' }, // Alt
          { type: 'keyDown', value: '\uE008' }, // Shift
          { type: 'keyDown', value: 'z' },
          { type: 'keyUp', value: 'z' },
          { type: 'keyUp', value: '\uE008' },
          { type: 'keyUp', value: '\uE00A' }
        ]
      }]
    });
    await call('input.releaseActions', { context: ctx }).catch(() => {});
  }

  try {
    // 档位是持久化的（storage.local），登录 profile 里可能停在上次跑完的档上。
    // 所以这里不假设"起手是 lite"，而是按当前档推出下一个该是哪档，再断言真的切过去了。
    const MODES = ['off', 'lite', 'theater', 'zen'];
    const cur = await evalJs(call, ctx, `(() => { const m = document.documentElement.className.match(/dyj-mode-(off|lite|theater|zen)/); return m ? m[1] : null; })()`);
    const curIdx = MODES.indexOf(cur);
    ok(curIdx >= 0, `起手档位在三档之内（${cur}）`, String(cur));

    const next1 = MODES[(Math.max(curIdx, 0) + 1) % MODES.length];
    await pressAltShiftZ();
    const swapped = await waitFor(call, ctx, `/dyj-mode-${next1}/.test(document.documentElement.className)`, 6000);
    ok(swapped, `Alt+Shift+Z 从 ${cur} 切到 ${next1}`);

    if (next1 === 'theater') {
      const drawer = await evalJs(call, ctx, `/dyj-nav-drawer/.test(document.documentElement.className)`);
      ok(drawer, '影院档导航切成抽屉');
    }

    const next2 = MODES[(Math.max(curIdx, 0) + 2) % MODES.length];
    await pressAltShiftZ();
    const cls2 = await evalJs(call, ctx, 'document.documentElement.className');
    const m2 = (String(cls2).match(/dyj-mode-(off|lite|theater|zen)/) || [])[1] || null;
    const swapped2 = await waitFor(call, ctx, `/dyj-mode-${next2}/.test(document.documentElement.className)`, 6000);
    // off 档是"扩展在但不生效"：html 上不再挂 dyj-mode-*（甚至整套类都会被摘掉），
    // 所以 off 以"没有任何 mode 类"为准，别的档以"挂上了对应的类"为准。
    const offLike = !/dyj-mode-/.test(String(cls2));
    ok(swapped2 || (m2 && m2 !== next1) || (next2 === 'off' && offLike),
      `再按一次换档（${next1} → ${m2 || (offLike ? 'off' : '?')}）`, String(cls2));

    if (next2 === 'zen') {
      const navGone = await evalJs(call, ctx, `(() => {
        const n = document.querySelector('#douyin-navigation');
        return n ? getComputedStyle(n).display : 'missing';
      })()`);
      ok(navGone === 'none', '极简档整条导航隐藏', String(navGone));
    }
  } catch (e) {
    ok(false, '快捷键换档', e && e.message);
  }

  // ── 直播站 ──
  const live = await nav(call, ctx, 'https://live.douyin.com/');
  ok(live.ok, `打开 live.douyin.com（${live.ms}ms）`, live.error);

  const liveSettled = await waitFor(call, ctx, `(() =>
    /dyj-live/.test(document.documentElement.className) &&
    !!document.querySelector('[data-dyj-live-hide],[data-dyj-footer]')
  )()`, 15000);
  ok(liveSettled, '直播站 15 秒内完成标记');

  const liveInfo = await evalJs(call, ctx, `({ cls: document.documentElement.className, footer: document.querySelectorAll('[data-dyj-live-hide],[data-dyj-footer]').length })`);
  ok(/dyj-live/.test(liveInfo.cls || ''), '直播站上 html 有 dyj-live', liveInfo.cls);
  ok(liveInfo.footer > 0, `直播站有 ${liveInfo.footer} 处被净化标记`, '直播站一个标记都没有');

  // ── 播放器（需要登录态；没有就跳过并说明） ──
  const loggedIn = await evalJs(call, ctx, `(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '登录');
    return !btn;
  })()`);

  if (!loggedIn) {
    console.log('  · 未登录：跳过播放器断言（先 node test/login.mjs，再用 FX_PROFILE_USE 复跑）');
  } else {
    // 推荐页本来就是精选图文流；播放器藏在卡片点开的弹层里（?modal_id=…）
    await nav(call, ctx, 'https://www.douyin.com/jingxuan');
    await waitFor(call, ctx, `document.querySelectorAll('img').length > 5`, 20000);

    // 用 JS 点而不是鼠标坐标：卡片位置随窗口/内容变化，坐标点击会偶发落空
    let opened = false;
    for (const [x, y] of [[320, 300], [420, 360], [260, 430]]) {
      const clicked = await evalJs(call, ctx, `(() => {
        const el = document.elementFromPoint(${x}, ${y});
        if (!el) return false;
        let cur = el;
        for (let i = 0; i < 8 && cur; i++) {
          if (cur.getAttribute && cur.getAttribute('data-e2e') === 'feed-item') { cur.click(); return true; }
          cur = cur.parentElement;
        }
        el.click();
        return true;
      })()`).catch(() => false);
      if (!clicked) continue;
      if (await waitFor(call, ctx, `!!document.querySelector('.slider-video')`, 12000)) { opened = true; break; }
    }

    const hasStage = opened || await waitFor(call, ctx, `!!document.querySelector('.slider-video')`, 5000);
    ok(hasStage, '点开卡片后出现播放器弹层（.slider-video）', '仍被登录墙挡住，或卡片位置变了');

    if (hasStage) {
      let cls = '';
      for (let i = 0; i < 5; i++) {
        cls = await evalJs(call, ctx, 'document.documentElement.className');
        if (/dyj-mode-theater/.test(cls)) break;
        await pressAltShiftZ();
        await sleep(700);
      }
      ok(/dyj-mode-theater/.test(cls), '切到影院档', cls);

      const stage = await evalJs(call, ctx, `(() => {
        const s = document.querySelector('.slider-video');
        const r = s.getBoundingClientRect();
        return { w: Math.round(r.width), x: Math.round(r.x), vw: window.innerWidth, sx: getComputedStyle(document.documentElement).getPropertyValue('--dyj-sx') };
      })()`);
      ok(Math.abs(stage.w - (stage.vw - 68)) <= 10,
        `画面铺满到 视口-68（${stage.w} / ${stage.vw}）`, JSON.stringify(stage));

      // headless 会拦自动播放；静音后通常放行，放不起来就只断言"挂上了"、不断言"在走"
      await evalJs(call, ctx, `(() => {
        const v = document.querySelector('video');
        if (!v) return false;
        v.muted = true;
        if (v.paused) v.play().catch(() => {});
        return !v.paused;
      })()`).catch(() => false);
      await sleep(1500);

      const prog = await evalJs(call, ctx, `(() => {
        const p = document.querySelector('.dyj-progress');
        if (!p) return null;
        const f = p.querySelector('.dyj-progress-fill');
        return { display: getComputedStyle(p).display, tf: f ? getComputedStyle(f).transform : null, unknown: p.hasAttribute('data-dyj-unknown') };
      })()`);
      ok(!!prog && prog.display !== 'none', '影院档进度线挂上了', JSON.stringify(prog));

      const paused = await evalJs(call, ctx, `(() => { const v = document.querySelector('video'); return v ? v.paused : null; })()`);

      if (paused === false) {
        const t1 = prog && prog.tf;
        await sleep(1200);
        const t2 = await evalJs(call, ctx, `(() => {
          const f = document.querySelector('.dyj-progress-fill');
          return f ? getComputedStyle(f).transform : null;
        })()`);
        ok(t1 !== t2, '进度线在走（两次采样不同）', `${t1} → ${t2}`);
      } else {
        console.log('  · 视频没播起来（headless 自动播放限制），跳过「进度递增」与「浮层收起」两条');
      }

      // 直接派发 pointermove：CDP 的鼠标移动在弹层遮罩下有时到不了 window
      await evalJs(call, ctx, `(() => {
        for (let i = 0; i < 3; i++) {
          window.dispatchEvent(new PointerEvent('pointermove', {
            pointerType: 'mouse', bubbles: true, clientX: 700 + i * 4, clientY: 320
          }));
        }
        return true;
      })()`).catch(() => {});
      await sleep(300);
      ok(await evalJs(call, ctx, `document.documentElement.classList.contains('dyj-ui-on')`), '鼠标移动 → dyj-ui-on 出现');

      if (paused === false) {
        await sleep(2600);
        ok(!await evalJs(call, ctx, `document.documentElement.classList.contains('dyj-ui-on')`), '静止 2 秒 → 浮层收起');
      }
    }
  }

  const errs = logs.filter((l) => l.level === 'error' && /douyin-mini/i.test(l.text || ''));
  ok(errs.length === 0, '内容脚本没有报错', errs.map((e) => e.text).slice(0, 2).join(' | '));

  if (extId) {
    try { await call('webExtension.uninstall', { extension: extId }); } catch { /* 已卸 */ }
  }
}).catch((e) => {
  ok(false, '测试跑完没有抛错', e && e.message);
});

const failed = results.filter((r) => !r.pass);
console.log(`\n真机验证 ${results.length} 条，${failed.length ? `❌ ${failed.length} 条失败` : '✅ 全过'}`);
if (failed.length) {
  failed.forEach((f) => console.log('  - ' + f.label + (f.detail ? ' — ' + f.detail : '')));
  process.exit(1);
}

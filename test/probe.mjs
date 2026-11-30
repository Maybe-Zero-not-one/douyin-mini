/**
 * 临时探针：拿一个"带登录态"的 Firefox profile 跑一遍，看看真实播放页长什么样。
 *
 *   FX_PROFILE_SRC="C:\Users\x\AppData\Roaming\Mozilla\Firefox\Profiles\xxxx.default-release" node test/probe.mjs
 *
 * 只复制 cookie / 密钥 / prefs 三样，跑完删临时目录。不写回任何东西。
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', 'src');
const FIREFOX = process.env.FX_BIN || 'D:\\Firefox\\firefox.exe';
const PROFILE_SRC = process.env.FX_PROFILE_SRC;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

const USE = process.env.FX_PROFILE_USE;
// 固定路径：每次换新目录会让 Firefox 的 Profile Groups 多出一条「配置文件 N」，越跑越脏
const profile = USE || path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'douyin-mini', 'fx-run');
if (!USE) {
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(profile, { recursive: true });
}

if (!USE && PROFILE_SRC) {
  if (process.env.FX_PROFILE_FULL === '1') {
    // 整目录复制：cookie 分区、storage 都在里面，比只拷 6 个文件更接近"真登录"
    const r = spawnSync('robocopy', [
      PROFILE_SRC, profile, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1',
      '/XD', 'cache2', 'startupCache', 'shader-cache', 'crashes', 'datareporting', 'saved-telemetry-pings'
    ], { stdio: 'ignore' });
    console.log('  整目录复制：exit', r.status);
    // 会话恢复会把 headless 卡在"恢复上次会话"上；锁文件也会阻止新实例
    for (const f of ['sessionstore.jsonlz4', 'sessionstore-backups', 'lock', '.parentlock', 'compatibility.ini']) {
      await fs.rm(path.join(profile, f), { recursive: true, force: true }).catch(() => {});
    }
  } else {
    const files = ['cookies.sqlite', 'cookies.sqlite-wal', 'cookies.sqlite-shm', 'key4.db', 'prefs.js', 'logins.json'];
    for (const f of files) {
      try {
        await fs.copyFile(path.join(PROFILE_SRC, f), path.join(profile, f));
        console.log('  复制', f);
      } catch { /* 有的文件不存在，正常 */ }
    }
  }
}

// 复制过来的 prefs 可能关掉了 BiDi 或开着会话恢复 —— 用 user.js 强推一遍
await fs.writeFile(path.join(profile, 'user.js'), [
  'user_pref("remote.active-protocols", 3);',
  'user_pref("browser.startup.page", 0);',
  'user_pref("browser.sessionstore.resume_from_crash", false);',
  'user_pref("browser.shell.checkDefaultBrowser", false);',
  'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
  'user_pref("toolkit.telemetry.enabled", false);'
].join('\n'), 'utf8');

const port = await freePort();
const ff = spawn(FIREFOX, ['-no-remote', '-new-instance', '-headless',
  '--window-size=1440,900',
  '--remote-debugging-port', String(port), '-profile', profile, 'about:blank'], { stdio: 'ignore' });

let up = false;
for (let i = 0; i < 80; i++) {
  await sleep(300);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
    if (r.status < 500) { up = true; break; }
  } catch { /* 等 */ }
}
if (!up) { ff.kill(); throw new Error('Firefox 没起来'); }

const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id === undefined) return;
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.type === 'error' ? p.rej(new Error(`${m.error}: ${m.message}`)) : p.res(m.result);
});
const call = (method, params = {}, ms = 30000) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
  setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('超时 ' + method)); } }, ms);
});

const unwrap = (v) => {
  if (v == null) return undefined;
  if (v.type === 'array' || v.type === 'set') return (v.value || []).map(unwrap);
  if (v.type === 'object' || v.type === 'map') {
    const out = {};
    for (const p of v.value || []) {
      const k = typeof p[0] === 'string' ? p[0] : unwrap(p[0]);
      out[k] = unwrap(p[1]);
    }
    return out;
  }
  return v.value;
};
const evalJs = async (ctx, expression) => unwrap((await call('script.evaluate', {
  expression, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none'
}, 25000)).result);

async function pressAltShiftZ(ctx) {
  await call('input.performActions', {
    context: ctx,
    actions: [{
      type: 'key', id: 'kbd', actions: [
        { type: 'keyDown', value: '\uE00A' },
        { type: 'keyDown', value: '\uE008' },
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
  await call('session.new', { capabilities: {} });
  const ctx = (await call('browsingContext.getTree', {})).contexts[0].context;
  const ext = await call('webExtension.install', { extensionData: { type: 'path', path: SRC } });
  console.log('装了：', ext.extension);

  await call('browsingContext.navigate', { context: ctx, url: 'https://www.douyin.com/?recommend=1', wait: 'complete' }, 60000);
  await sleep(9000);

  const info = await evalJs(ctx, `(() => {
    const box = (el) => el ? (r => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }))(el.getBoundingClientRect()) : null;
    const chain = (el, n) => { const out = []; let cur = el; for (let i = 0; i < n && cur; i++) { out.push(cur.tagName + '.' + [...cur.classList].slice(0,3).join('.')); cur = cur.parentElement; } return out; };
    const vids = [...document.querySelectorAll('video')].slice(0, 3).map(v => ({ box: box(v), paused: v.paused, dur: String(v.duration).slice(0,8), chain: chain(v, 6) }));
    return {
      url: location.href,
      title: document.title,
      cls: document.documentElement.className,
      loggedIn: !Array.from(document.querySelectorAll('button')).some(b => (b.textContent||'').trim() === '登录'),
      counts: {
        video: document.querySelectorAll('video').length,
        sliderVideo: document.querySelectorAll('.slider-video').length,
        sliderLike: document.querySelectorAll('[class*=slider]').length,
        swiper: document.querySelectorAll('[class*=swiper]').length,
        playerContainer: document.querySelectorAll('[class*=playerContainer]').length,
        xgplayer: document.querySelectorAll('[class*=xgplayer]').length
      },
      vids,
      e2e: [...new Set([...document.querySelectorAll('[data-e2e]')].map(e => e.getAttribute('data-e2e')))].slice(0, 50),
      progress: !!document.querySelector('.dyj-progress'),
      commentPanel: box(document.querySelector('[data-e2e="comment-list"]'))
    };
  })()`);
  console.log('\n【lite 档 / 推荐页】');
  console.log(JSON.stringify(info, null, 2));

  // 登录态：点开精选页第一张卡片，看详情页/弹层里的真实播放器结构
  try {
    await call('browsingContext.navigate', { context: ctx, url: 'https://www.douyin.com/jingxuan', wait: 'complete' }, 60000);
    await sleep(6000);

    await call('input.performActions', {
      context: ctx,
      actions: [{
        type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', x: 300, y: 300, duration: 0 },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerUp', button: 0 }
        ]
      }]
    });
    await call('input.releaseActions', { context: ctx }).catch(() => {});
    await sleep(8000);

    const detail = await evalJs(ctx, `(() => {
      const box = (el) => el ? (r => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }))(el.getBoundingClientRect()) : null;
      const chain = (el, n) => { const out = []; let cur = el; for (let i = 0; i < n && cur; i++) { out.push(cur.tagName + '.' + [...cur.classList].slice(0,3).join('.')); cur = cur.parentElement; } return out; };
      const v = document.querySelector('video');
      return {
        url: location.href,
        cls: document.documentElement.className,
        counts: {
          video: document.querySelectorAll('video').length,
          sliderVideo: document.querySelectorAll('.slider-video').length,
          sliderLike: document.querySelectorAll('[class*=slider]').length,
          playerContainer: document.querySelectorAll('[class*=playerContainer]').length,
          xgplayer: document.querySelectorAll('[class*=xgplayer]').length,
          commentList: document.querySelectorAll('[data-e2e="comment-list"]').length
        },
        video: v ? { box: box(v), paused: v.paused, dur: String(v.duration).slice(0, 8), chain: chain(v, 7) } : null,
        e2e: [...new Set([...document.querySelectorAll('[data-e2e]')].map(e => e.getAttribute('data-e2e')))].slice(0, 50),
        commentBox: box(document.querySelector('[data-e2e="comment-list"]'))
      };
    })()`);
    console.log('\n【点击卡片后】');
    console.log(JSON.stringify(detail, null, 2));

    // 切到影院档，看铺满 / 进度线 / 浮层
    await pressAltShiftZ(ctx);
    await sleep(2500);
    const th = await evalJs(ctx, `(() => {
      const box = (el) => el ? (r => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }))(el.getBoundingClientRect()) : null;
      return {
        cls: document.documentElement.className,
        vw: window.innerWidth,
        stage: box(document.querySelector('.slider-video')),
        base: box(document.querySelector('[class*="basePlayerContainer"]')),
        progress: (() => { const p = document.querySelector('.dyj-progress'); return p ? { display: getComputedStyle(p).display, parent: p.parentElement.className.slice(0, 40), tf: getComputedStyle(p.querySelector('div')).transform } : null; })(),
        uiOn: document.documentElement.classList.contains('dyj-ui-on'),
        controls: [...document.querySelectorAll('[class*=controls]')].slice(0, 5).map(e => e.className.slice(0, 50)),
        sx: getComputedStyle(document.documentElement).getPropertyValue('--dyj-sx')
      };
    })()`);
    console.log('\n【theater 档 · 弹层播放器】');
    console.log(JSON.stringify(th, null, 2));
  } catch (e) {
    console.log('详情探测失败：', e.message);
  }

  await call('webExtension.uninstall', { extension: ext.extension }).catch(() => {});
} finally {
  try { await call('session.end', {}); } catch { /* 已关 */ }
  try { ws.close(); } catch { /* 已关 */ }
  ff.kill();
  await sleep(500);
  // 用了别人的 profile 就一个字都不能删 —— 上次就是这么把登录态删掉的
  if (!USE) await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}

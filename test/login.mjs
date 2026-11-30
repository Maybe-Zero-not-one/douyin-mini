/**
 * 登录助手：起一个**可见**的 Firefox，用固定的 profile，打开抖音让你扫码。
 * 检测到已登录就优雅关闭（cookie 才会落盘），profile 留在原地给 live.test 用。
 *
 *   node test/login.mjs
 *   # 扫完码它会自己退出，并打印 profile 路径
 *   FX_PROFILE_USE="<那个路径>" node test/live.test.mjs
 *
 * 为什么必须人工：抖音网页版的推荐流与播放器对游客全上登录墙，扫码这一步没法自动化。
 * 这个 profile 是专用的，不碰你日常那个。
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIREFOX = process.env.FX_BIN || 'D:\\Firefox\\firefox.exe';
const PROFILE = process.env.DYJ_LOGIN_PROFILE
  || path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'douyin-mini', 'fx-profile');
const WAIT_MS = Number(process.env.DYJ_LOGIN_WAIT || 360000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

await fs.mkdir(PROFILE, { recursive: true });
await fs.writeFile(path.join(PROFILE, 'user.js'), [
  'user_pref("remote.active-protocols", 3);',
  'user_pref("browser.shell.checkDefaultBrowser", false);',
  'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
  'user_pref("toolkit.telemetry.enabled", false);'
].join('\n'), 'utf8');

const port = await freePort();
const ff = spawn(FIREFOX, ['-no-remote', '-new-instance',
  '--remote-debugging-port', String(port),
  '-profile', PROFILE,
  'https://www.douyin.com/'], { stdio: 'ignore' });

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
const call = (method, params = {}, ms = 20000) => new Promise((res, rej) => {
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
    for (const p of v.value || []) out[typeof p[0] === 'string' ? p[0] : unwrap(p[0])] = unwrap(p[1]);
    return out;
  }
  return v.value;
};
const evalJs = async (ctx, expr) => unwrap((await call('script.evaluate', {
  expression: expr, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none'
}, 15000)).result);

let loggedIn = false;
try {
  await call('session.new', { capabilities: {} });
  const ctx = (await call('browsingContext.getTree', {})).contexts[0].context;
  console.log(`窗口已打开，profile：${PROFILE}`);
  console.log('请在那个 Firefox 窗口里扫码登录抖音（最多等 6 分钟）…');

  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(2000);
    try {
      const st = await evalJs(ctx, `(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '登录');
        return { hasLoginBtn: !!btn, url: location.href, hasAvatar: !!document.querySelector('[data-e2e="user-info-living"], img[class*="avatar" i]') };
      })()`);
      if (st && st.hasLoginBtn === false) { loggedIn = true; break; }
    } catch { /* 页面切换中 */ }
  }
} finally {
  // 优雅关闭：只有正常退出，cookie 才会从内存刷进 cookies.sqlite
  if (loggedIn) {
    await sleep(2000);
    try { await call('browser.close', {}, 8000); } catch { /* 已关 */ }
  } else {
    try { ff.kill(); } catch { /* 已关 */ }
  }
  try { ws.close(); } catch { /* 已关 */ }
}

if (loggedIn) {
  console.log('\n✅ 已登录，profile 已保存：');
  console.log(PROFILE);
  console.log('\n下一步：');
  console.log(`  FX_PROFILE_USE="${PROFILE}" node test/live.test.mjs`);
  process.exit(0);
} else {
  console.log('\n❌ 没检测到登录（超时或窗口被关）。profile 保留在：' + PROFILE);
  process.exit(1);
}

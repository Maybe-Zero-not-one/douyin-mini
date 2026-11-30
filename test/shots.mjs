/**
 * 出预览图：真 Firefox 装扩展 → 精选页各档截图 → design/。
 *
 * 这不是测试，是给人看效果的辅助脚本。跑完在 design/ 里多两张 PNG。
 *   node test/shots.mjs
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'design');
const FIREFOX = process.env.FX_BIN || 'D:\\Firefox\\firefox.exe';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

const profile = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'douyin-mini', 'fx-shot');
const port = await freePort();
await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
await fs.mkdir(profile, { recursive: true });
await fs.mkdir(OUT, { recursive: true });

// 有登录 profile 就复制 cookie，出播放器截图；没有就只截静态页
const copyFrom = process.env.FX_PROFILE_SRC;
if (copyFrom) {
  for (const f of ['cookies.sqlite', 'cookies.sqlite-wal', 'cookies.sqlite-shm', 'key4.db', 'prefs.js']) {
    await fs.copyFile(path.join(copyFrom, f), path.join(profile, f)).catch(() => {});
  }
  await fs.writeFile(path.join(profile, 'user.js'), 'user_pref("remote.active-protocols", 3);\n', 'utf8');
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
    for (const p of v.value || []) out[unwrap(p[0])] = unwrap(p[1]);
    return out;
  }
  return v.value;
};
const evalJs = async (ctx, expression) => unwrap((await call('script.evaluate', {
  expression, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none'
}, 20000)).result);

async function shot(ctx, name) {
  const r = await call('browsingContext.captureScreenshot', { context: ctx }, 30000);
  const file = path.join(OUT, name);
  await fs.writeFile(file, Buffer.from(r.data, 'base64'));
  console.log('  →', path.relative(ROOT, file));
}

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

  await call('browsingContext.navigate', { context: ctx, url: 'https://www.douyin.com/jingxuan', wait: 'complete' }, 60000);
  await sleep(5000);

  await shot(ctx, 'preview-1-lite.png');

  await pressAltShiftZ(ctx); // → theater
  await sleep(1200);
  await shot(ctx, 'preview-2-theater.png');

  await pressAltShiftZ(ctx); // → zen
  await sleep(1200);
  await shot(ctx, 'preview-3-zen.png');

  // 登录态：点开卡片，截一张弹层播放器（影院档）
  if (copyFrom) {
    await pressAltShiftZ(ctx); // zen → off
    await pressAltShiftZ(ctx); // off → lite
    await pressAltShiftZ(ctx); // lite → theater
    await sleep(800);
    await call('input.performActions', {
      context: ctx,
      actions: [{
        type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', x: 320, y: 300, duration: 0 },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerUp', button: 0 }
        ]
      }]
    }).catch(() => {});
    await call('input.releaseActions', { context: ctx }).catch(() => {});
    await sleep(6000);
    await call('input.performActions', {
      context: ctx,
      actions: [{
        type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' },
        actions: [{ type: 'pointerMove', x: 640, y: 360, duration: 0 }]
      }]
    }).catch(() => {});
    await sleep(600);
    await shot(ctx, 'preview-4-player.png');
  }

  await call('webExtension.uninstall', { extension: ext.extension }).catch(() => {});
} finally {
  try { await call('session.end', {}); } catch { /* 已关 */ }
  try { ws.close(); } catch { /* 已关 */ }
  ff.kill();
  await sleep(500);
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}

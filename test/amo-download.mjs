/**
 * 从 AMO 拉「自己托管（unlisted）」版本的签名包。
 *
 * unlisted 的条目不会出现在商店，`/firefox/downloads/latest/<slug>/latest.xpi` 那条路对它无效，
 * 开发者中心点「下载文件」没反应时，用这个脚本直接从 API 拿 file.url。
 *
 *   $env:AMO_API_KEY="user:12345678:123"
 *   $env:AMO_API_SECRET="<secret>"
 *   node test/amo-download.mjs douyin-mini            # 列出所有版本与签名包地址
 *   node test/amo-download.mjs douyin-mini --download # 顺便把最新一个存到 _dist\<slug>-dist\
 *
 * API key 在 https://addons.mozilla.org/zh-CN/developers/addon/api/key/ 生成（JWT issuer / secret）。
 */
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.resolve(ROOT, '..', '_dist', 'douyin-mini-dist');

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const download = args.includes('--download');
const info = args.includes('--info');
const KEY = process.env.AMO_API_KEY;
const SECRET = process.env.AMO_API_SECRET;
const PROXY = process.env.FX_PROXY ?? 'http://127.0.0.1:7897';

if (!slug) {
  console.error('用法: node test/amo-download.mjs <slug> [--download]');
  process.exit(2);
}
if (!KEY || !SECRET) {
  console.error('缺 AMO_API_KEY / AMO_API_SECRET。到 https://addons.mozilla.org/zh-CN/developers/addon/api/key/ 生成。');
  process.exit(2);
}

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: KEY, iat: now, exp: now + 120, jti: crypto.randomUUID() }));
  const sig = b64u(crypto.createHmac('sha256', SECRET).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

function curl(url, extra = []) {
  return new Promise((res) => {
    const argv = ['-sL', '--max-time', '60', '-H', `Authorization: JWT ${jwt()}`, '-H', 'user-agent: amo-download'];
    if (PROXY) argv.push('-x', PROXY);
    argv.push(...extra, '-w', '\n__HTTP__%{http_code}', url);
    execFile('curl', argv, { maxBuffer: 40e6, encoding: 'buffer' }, (_e, out) => {
      const s = String(out || '');
      const i = s.lastIndexOf('__HTTP__');
      res({ body: i >= 0 ? s.slice(0, i) : s, code: i >= 0 ? Number(s.slice(i + 8).trim()) : 0 });
    });
  });
}

const BASE = `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/versions/`;

if (info) {
  const r = await curl(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`);
  console.log(`详情 HTTP ${r.code}`);
  if (r.code === 200) {
    const j = JSON.parse(r.body);
    console.log(JSON.stringify({
      name: j.name,
      slug: j.slug,
      guid: j.guid,
      status: j.status,
      is_listed: j.is_listed,
      type: j.type,
      current_version: j.current_version && j.current_version.version,
      versions_count: j.versions_count
    }, null, 2));
  } else {
    console.log(r.body.slice(0, 300));
  }
  process.exit(0);
}

// AMO 的 versions 端点默认只吐 listed；unlisted（自己托管）必须显式 channel=unlisted
async function fetchVersions(channel) {
  const r = await curl(BASE + '?page_size=20' + (channel ? `&channel=${channel}` : ''));
  if (r.code === 401 || r.code === 403) {
    console.error(`HTTP ${r.code}：key 没有这个附加组件的权限，或 slug 不对`);
    process.exit(3);
  }
  if (r.code !== 200) {
    console.error(`HTTP ${r.code}：`, r.body.slice(0, 300));
    process.exit(1);
  }
  try { return JSON.parse(r.body).results || []; } catch { console.error('返回不是 JSON'); process.exit(1); }
}

const seen = new Set();
const versions = [];
for (const ch of [null, 'unlisted', 'listed']) {
  for (const v of await fetchVersions(ch)) {
    const key = `${v.version}-${v.channel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    versions.push(v);
  }
}

// 实测：unlisted 的版本**不会**出现在列表端点里（count 恒为 0），
// 但按版本号单查 /versions/<ver>/ 拿得到。所以列表空了就退回单查。
const wantVersion = (args.find((a) => a.startsWith('--version=')) || '').split('=')[1];
if (!versions.length) {
  let v = wantVersion;
  if (!v) {
    const infoRes = await curl(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`);
    if (infoRes.code === 200) {
      const j = JSON.parse(infoRes.body);
      v = j.current_version && j.current_version.version;
    }
  }
  if (v) {
    const one = await curl(`${BASE}${encodeURIComponent(v)}/`);
    if (one.code === 200) versions.push(JSON.parse(one.body));
  }
}
const data = { results: versions };

const list = (data.results || []).map((v) => ({
  version: v.version,
  channel: v.channel,
  status: v.file && v.file.status,
  url: v.file && v.file.url,
  size: v.file && v.file.size,
  created: v.created
}));

if (!list.length) { console.log('没有版本。'); process.exit(0); }

console.log(`slug: ${slug}  共 ${list.length} 个版本\n`);
for (const v of list) {
  console.log(`${v.version.padEnd(8)} ${String(v.channel).padEnd(10)} ${String(v.status).padEnd(12)} ${v.size ? (v.size / 1024).toFixed(1) + ' KB' : '?'}`);
  console.log(`  ${v.url || '(无文件)'}`);
}

/** 二进制要直接落盘：走 stdout 会被当成字符串解码，zip 就废了 */
function curlToFile(url, dest) {
  return new Promise((res) => {
    const argv = ['-sL', '--max-time', '180', '-H', `Authorization: JWT ${jwt()}`, '-H', 'user-agent: amo-download', '-o', dest, '-w', '%{http_code}'];
    if (PROXY) argv.push('-x', PROXY);
    argv.push(url);
    execFile('curl', argv, (e, out) => res(Number(String(out || '').trim()) || 0));
  });
}

if (download) {
  const top = list[0];
  if (!top.url) { console.error('\n最新版本没有 file.url，可能签名还没完成'); process.exit(1); }
  await fs.mkdir(OUT_DIR, { recursive: true });
  const dest = path.join(OUT_DIR, `${slug}-${top.version}-signed.xpi`);
  const code = await curlToFile(top.url, dest);
  if (code !== 200) { console.error(`\n下载失败 HTTP ${code}`); process.exit(1); }
  const st = await fs.stat(dest);
  console.log(`\n已下载：${path.relative(ROOT, dest)}  ${(st.size / 1024).toFixed(1)} KB`);
  console.log('装：about:addons → 齿轮 → 从文件安装附加组件');
}

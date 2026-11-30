/**
 * 静态检查：不需要浏览器，跑一遍不到 1 秒。
 *
 * 覆盖的是「打包出错 / 上架被拒」这类只看文件就能抓到的问题：
 * manifest 必填项、引用的文件是否都存在、JS 有没有语法错、占位符换没换。
 *
 * 改完代码就跑：node test/static.test.mjs
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC  = path.join(ROOT, 'src');

let pass = 0;
const fails = [];
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fails.push({ label, detail }); console.log(`  ✗ ${label}${detail ? '  → ' + detail : ''}`); }
};
const eq = (a, b, label) => ok(a === b, label, a === b ? '' : `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
const exists = async (p) => fs.stat(p).then(() => true).catch(() => false);

// ── manifest ───────────────────────────────────────────────
const mfPath = path.join(SRC, 'manifest.json');
ok(await exists(mfPath), 'src/manifest.json 存在');
const raw = await fs.readFile(mfPath, 'utf8');
let mf;
try { mf = JSON.parse(raw); ok(true, 'manifest.json 是合法 JSON'); }
catch (e) { ok(false, 'manifest.json 是合法 JSON', e.message); process.exit(1); }

ok([2, 3].includes(mf.manifest_version), 'manifest_version 是 2 或 3', String(mf.manifest_version));
ok(typeof mf.name === 'string' && mf.name.length > 0, 'name 非空');
ok(/^\d+(\.\d+){0,3}$/.test(mf.version || ''), 'version 是数字点分格式', mf.version);
ok(typeof mf.description === 'string' && mf.description.length > 0, 'description 非空');
ok(mf.description?.length <= 132, 'description 不超过 132 字符（AMO 上限）', String(mf.description?.length));

// gecko id：上架必须有，且不能还是占位符
const id = mf.browser_specific_settings?.gecko?.id;
ok(typeof id === 'string' && id.length > 0, '声明了 gecko.id');
ok(!String(id).includes('__'), 'gecko.id 已替换成真值', String(id));
const minVer = mf.browser_specific_settings?.gecko?.strict_min_version;
ok(typeof minVer === 'string' || minVer === undefined, 'strict_min_version 是字符串或未写');

// data_collection_permissions：AMO 现在强制要求
const dcp = mf.browser_specific_settings?.gecko?.data_collection_permissions;
ok(dcp && Array.isArray(dcp.required), '声明了 data_collection_permissions.required');

// ── 引用的文件都在 ─────────────────────────────────────────
const referenced = [];
for (const s of mf.background?.scripts ?? []) referenced.push(s);
if (mf.background?.page) referenced.push(mf.background.page);
if (mf.background?.service_worker) referenced.push(mf.background.service_worker);
if (mf.browser_action?.default_popup) referenced.push(mf.browser_action.default_popup);
if (mf.action?.default_popup) referenced.push(mf.action.default_popup);
if (mf.options_ui?.page) referenced.push(mf.options_ui.page);
for (const s of Object.values(mf.icons ?? {})) referenced.push(s);
for (const s of Object.values(mf.browser_action?.default_icon ?? {})) if (typeof s === 'string') referenced.push(s);
for (const s of mf.content_scripts ?? []) for (const f of [...(s.js ?? []), ...(s.css ?? [])]) referenced.push(f);

for (const rel of [...new Set(referenced)]) {
  ok(await exists(path.join(SRC, rel)), `引用的 ${rel} 存在`);
}

// ── 规范要求的配套文件 ─────────────────────────────────────
// 这几份不进 xpi，但少了一份就意味着发版时会临时想起「啊还得写」，容易凑合。
for (const rel of ['README.md', 'LICENSE', 'docs/DETAIL.md', '.gitignore']) {
  ok(await exists(path.join(ROOT, rel)), `有 ${rel}`);
}

// ── 权限要说得清 ───────────────────────────────────────────
ok(Array.isArray(mf.permissions), 'permissions 是数组');
const risky = ['<all_urls>', 'tabs', 'webRequest', 'proxy', 'cookies', 'history', 'downloads'];
const used = (mf.permissions ?? []).filter((p) => risky.includes(p));
if (used.length) {
  console.log(`  · 用了敏感权限: ${used.join(', ')}（AMO 审核会问用途，README 里写清楚）`);
}

// ── JS 语法 ────────────────────────────────────────────────
async function collect(dir, base = dir, acc = []) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await collect(full, base, acc);
    else if (/\.(m?js)$/.test(e.name)) acc.push(full);
  }
  return acc;
}
for (const f of await collect(SRC)) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  ok(r.status === 0, `语法通过: ${path.relative(SRC, f)}`, (r.stderr || '').split('\n')[0]);
}

// ── 没留占位符 ─────────────────────────────────────────────
// 用正则匹配 `__XXX__` 的形状，不写字面量 —— new-addon.mjs 会把本文件里
// 的占位符字面量一起替换掉，那样检查条件会悄悄变成别的意思（踩过）。
// 扫 src 下全部文件，不止 .js：manifest.json / .html 里的漏替换一样致命。
const PLACEHOLDER = /__[A-Z][A-Z0-9_]*__/;
async function allFiles(dir, acc = []) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await allFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}
for (const f of await allFiles(SRC)) {
  const txt = await fs.readFile(f, 'utf8');
  const hit = txt.match(PLACEHOLDER);
  ok(!hit, `没有残留占位符: ${path.relative(SRC, f)}`, hit ? `发现 ${hit[0]}` : '');
}

// ── 收尾 ───────────────────────────────────────────────────
console.log(`\n静态检查 ${pass} 条，${fails.length ? `❌ ${fails.length} 条失败` : '✅ 全过'}`);
if (fails.length) {
  console.log('\n失败明细：');
  for (const f of fails) console.log(`  - ${f.label}${f.detail ? '\n    ' + f.detail : ''}`);
  process.exit(1);
}

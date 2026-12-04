/**
 * 双线打包：一条命令出两个包。
 *
 *   douyin-mini-<ver>.xpi        公开线（gecko.id = douyin-mini@fxb.local）→ AMO listed
 *   douyin-mini-local-<ver>.xpi  托管线（gecko.id = douyin-mini-local@fxb.local）→ AMO unlisted
 *
 * 为什么要两条线：同一个 gecko.id 在 AMO 只能有一个条目，listed 与 unlisted 必须分开身份。
 * 改代码只改 src，两条线的版本号永远同源（都取 src/manifest.json 的 version）。
 *
 *   node test/build-both.mjs
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.resolve(ROOT, '..', '_dist', 'douyin-mini-dist');
const TMP = path.join(ROOT, '.build-tmp');

const PUBLIC_ID = 'douyin-mini@fxb.local';
const LOCAL_ID = 'douyin-mini-local@fxb.local';

const mf = JSON.parse(await fs.readFile(path.join(SRC, 'manifest.json'), 'utf8'));
const version = mf.version;
const currentId = mf.browser_specific_settings.gecko.id;

await fs.mkdir(DIST, { recursive: true });
await fs.rm(TMP, { recursive: true, force: true });

/** 逐文件写 entry，名字统一成 `/`（Windows 上 Compress-Archive 会写成反斜杠，Firefox 认不出） */
async function zipDir(dir, out) {
  const tmp = path.join(DIST, `.tmp-${Date.now()}.zip`);
  const q = (s) => s.replace(/'/g, "''");
  const files = await collect(dir);
  const pairs = files.map((f) => `@('${q(f.full)}', '${q(f.entry)}')`).join(',\n  ');
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path '${q(tmp)}') { Remove-Item '${q(tmp)}' -Force }
$zip = [System.IO.Compression.ZipFile]::Open('${q(tmp)}', 'Create')
try {
  $items = @(
  ${pairs}
  )
  foreach ($it in $items) {
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $it[0], $it[1], 'Optimal')
  }
} finally { $zip.Dispose() }
`;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('打包失败：' + (r.stderr || r.stdout));
  await fs.rm(out, { force: true });
  await fs.rename(tmp, out);
  return (await fs.stat(out)).size;
}

async function collect(dir, base = dir, acc = []) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await collect(full, base, acc);
    else acc.push({ full, entry: path.relative(base, full).split(path.sep).join('/') });
  }
  return acc;
}

/** 复制 src，把 gecko.id 换成目标值 */
async function variant(id, dir) {
  await fs.cp(SRC, dir, { recursive: true });
  const p = path.join(dir, 'manifest.json');
  const m = JSON.parse(await fs.readFile(p, 'utf8'));
  m.browser_specific_settings.gecko.id = id;
  await fs.writeFile(p, JSON.stringify(m, null, 2) + '\n', 'utf8');
}

const outPublic = path.join(DIST, `douyin-mini-${version}.xpi`);
const outLocal = path.join(DIST, `douyin-mini-local-${version}.xpi`);

// 公开线
const publicDir = path.join(TMP, 'public');
await variant(PUBLIC_ID, publicDir);
const sizePublic = await zipDir(publicDir, outPublic);

// 托管线（src 原样 —— 它的 id 本来就是 local）
if (currentId !== LOCAL_ID) {
  console.warn(`注意：src/manifest.json 的 gecko.id 是 ${currentId}，托管线会强制写成 ${LOCAL_ID}`);
}
const localDir = path.join(TMP, 'local');
await variant(LOCAL_ID, localDir);
const sizeLocal = await zipDir(localDir, outLocal);

await fs.rm(TMP, { recursive: true, force: true });

console.log(`版本 ${version}`);
console.log(`  公开线  ${path.basename(outPublic).padEnd(28)} ${(sizePublic / 1024).toFixed(1)} KB   ${PUBLIC_ID}`);
console.log(`  托管线  ${path.basename(outLocal).padEnd(28)} ${(sizeLocal / 1024).toFixed(1)} KB   ${LOCAL_ID}`);
console.log('\n两个包都落在 ' + path.relative(ROOT, DIST));

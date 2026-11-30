/**
 * 打 AMO 的「源码包」：把能复现出 xpi 的最小充分集打成一个 zip。
 *
 * 什么时候要这个：AMO 提交页问「是否使用构建工具/是否需要提交源代码」。
 * 纯 JS、没有构建步骤的扩展在那一栏选「否」，就不用传这个包。
 * 选「是」（或者你用了打包器、压缩、转译）就必须给一份能自己跑出同样 xpi 的源码。
 *
 * 产物与 build.mjs 同一个落点：firefox-addons\_dist\<slug>-dist\
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SLUG = 'douyin-mini';
const DIST = path.join(ROOT, '..', '_dist', `${SLUG}-dist`);

const version = JSON.parse(await fs.readFile(path.join(ROOT, 'src', 'manifest.json'), 'utf8')).version;
const out = path.join(DIST, `${SLUG}-${version}-source.zip`);

// 包里放什么：能据此复现出 xpi 的最小充分集。
// 不放产物、不放 node_modules。缺的文件会自动跳过（见下面的 catch）。
const INCLUDE = [
  'src',
  'test',
  'docs',
  'README.md',
  'LICENSE',
  '.gitignore',
  '.gitattributes',
];

await fs.mkdir(DIST, { recursive: true });

// 先拷到扁平暂存目录，保证包内路径就是 <name>/...
const stage = path.join(DIST, `.stage-source-${Date.now()}`);
await fs.mkdir(stage, { recursive: true });
for (const name of INCLUDE) {
  const from = path.join(ROOT, name);
  const to = path.join(stage, name);
  try {
    await fs.cp(from, to, { recursive: true });
  } catch {
    // 可选文件不存在就跳过（比如 .gitignore）
  }
}

const tmp = path.join(DIST, `.tmp-src-${Date.now()}.zip`);
const q = (s) => s.replace(/'/g, "''");

// 注意：CreateFromDirectory 在 Windows 上会把 entry 名写成反斜杠（src\bg.js）。
// zip 规范要求正斜杠，AMO 那边按规范解析。所以逐文件手动加 entry，名字统一换 /。
const walk = async (dir, base = '') => {
  const rows = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) rows.push(...(await walk(full, rel)));
    else rows.push({ rel, full });
  }
  return rows;
};
const files = await walk(stage);
if (!files.length) {
  console.error('没有可打包的文件');
  process.exit(1);
}

const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path '${q(tmp)}') { Remove-Item '${q(tmp)}' -Force }
$zip = [System.IO.Compression.ZipFile]::Open('${q(tmp)}', 'Create')
try {
${files.map((f) => `  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, '${q(f.full)}', '${q(f.rel)}') | Out-Null`).join('\n')}
} finally { $zip.Dispose() }
`;
const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
await fs.rm(stage, { recursive: true, force: true });
if (r.status !== 0) {
  console.error('打包失败：', r.stderr || r.stdout);
  process.exit(1);
}
await fs.rm(out, { force: true });
await fs.rename(tmp, out);

const st = await fs.stat(out);
console.log(`✅ ${path.relative(process.cwd(), out)}  ${(st.size / 1024).toFixed(1)} KB`);

const list = spawnSync('powershell', ['-NoProfile', '-Command',
  `Add-Type -AssemblyName System.IO.Compression.FileSystem
   [System.IO.Compression.ZipFile]::OpenRead('${q(out)}').Entries | ForEach-Object { $_.FullName }`],
{ encoding: 'utf8' });
console.log('\n包内容：');
console.log(list.stdout.trim());

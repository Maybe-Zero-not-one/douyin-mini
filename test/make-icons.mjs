/**
 * 从 src/icon.svg 生成多尺寸 PNG。
 *
 * 路线（和 split-proxy 一致，但省掉手工搬 base64 那一步）：
 *   本机起一个小服务 → 浏览器打开 → 页面用 canvas 把 SVG 画成 512 → POST 回来 → Pillow 降采样。
 *
 * 为什么不在浏览器里直接渲染每个尺寸：SVG 在 16px 会走快速缩放，512 主图 + LANCZOS 更干净。
 *
 *   node test/make-icons.mjs            # 起服务，打印端口
 *   # 用浏览器打开 http://127.0.0.1:<端口>/  —— 页面自己会回传，然后服务退出
 *
 * 产物：src/icons/icon-{16,32,48,64,96,128}.png、design/amo-icon-512.png
 */
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SVG_PATH = path.join(ROOT, 'design', 'icon.svg');
const ICONS = path.join(ROOT, 'src', 'icons');
const DESIGN = path.join(ROOT, 'design');
const MASTER = path.join(DESIGN, 'amo-icon-512.png');
const SIZES = [16, 32, 48, 64, 96, 128];
const PY = process.env.FX_PY || 'C:\\Users\\27313\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const PORT = Number(process.env.FX_ICON_PORT || 0);

await fs.mkdir(ICONS, { recursive: true });
await fs.mkdir(DESIGN, { recursive: true });

const svg = await fs.readFile(SVG_PATH, 'utf8');
const b64 = Buffer.from(svg, 'utf8').toString('base64');

const HTML = `<!doctype html><meta charset="utf-8"><title>rasterize</title>
<style>html,body{margin:0;background:#2b2b33;color:#eee;font:13px system-ui}
#i{display:block;width:512px;height:512px;background:transparent}
p{padding:4px 10px}</style>
<img id="i" src="data:image/svg+xml;base64,${b64}" alt="">
<p id="s">渲染中…</p>
<script>
  const img = document.getElementById('i');
  function go() {
    try {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 512;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0, 512, 512);
      const corner = x.getImageData(0, 0, 1, 1).data;
      const data = c.toDataURL('image/png');
      document.getElementById('s').textContent = '角像素 alpha=' + corner[3] + '，回传中…';
      fetch('/save', { method: 'POST', body: data }).then(r => {
        document.getElementById('s').textContent = r.ok ? '完成，可以关掉这个标签页' : '回传失败';
      });
    } catch (e) {
      document.getElementById('s').textContent = '渲染失败：' + e.message;
    }
  }
  img.complete && img.naturalWidth ? go() : (img.onload = go);
</script>`;

function build() {
  const py = `
from PIL import Image
import sys, os
src, out, sizes = sys.argv[1], sys.argv[2], [int(x) for x in sys.argv[3].split(',')]
im = Image.open(src).convert('RGBA')
if im.getpixel((0, 0))[3] != 0:
    print('WARN 左上角不透明，主图可能带了背景色', file=sys.stderr)
for s in sizes:
    im.resize((s, s), Image.LANCZOS).save(os.path.join(out, f'icon-{s}.png'), optimize=True)
    print(f'  icon-{s}.png')
`;
  return new Promise((resolve) => {
    execFile(PY, ['-c', py, MASTER, ICONS, SIZES.join(',')], { encoding: 'utf8' }, (err, out, errOut) => {
      if (errOut) process.stderr.write(errOut);
      if (err) { console.error('❌ Pillow 失败'); resolve(false); return; }
      process.stdout.write(out);
      resolve(true);
    });
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HTML);
    return;
  }
  if (req.method === 'POST' && req.url === '/save') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const raw = body.replace(/^data:image\/png;base64,/, '').replace(/^"|"$/g, '');
      const buf = Buffer.from(raw, 'base64');
      await fs.writeFile(MASTER, buf);
      res.writeHead(204, { 'access-control-allow-origin': '*' });
      res.end();
      console.log(`\n主图 design/amo-icon-512.png  ${(buf.length / 1024).toFixed(1)} KB`);
      const ok = await build();
      server.close();
      process.exit(ok ? 0 : 1);
    });
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port;
  console.log(`图标渲染服务已起：http://127.0.0.1:${port}/`);
  console.log('用浏览器打开这个地址，页面渲染完会自动回传并生成各尺寸。');
});

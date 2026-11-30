/**
 * 清理 Firefox 里被测试脚本登记出来的临时「配置文件 N」。
 *
 * 背景：新版 Firefox 的 profile groups 会把每个 `-profile <新目录>` 登记成独立配置组。
 * 测试脚本以前每次换带时间戳的目录，于是 about:profiles 里堆出「配置文件 3…7」。
 * 目录被删之后，about:profiles 的删除面板会空白（它读不到 profile 内容），所以只能在库里删。
 *
 *   node test/profile-gc.mjs            # 只列，不删
 *   node test/profile-gc.mjs --apply    # 备份后删除，并清掉残留的 TEMP 目录
 *
 * 只动 path 里带 douyin-mini-* 的行，用户自己的 profile 一行都不碰。
 * 需要 Firefox 完全退出。
 */
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PY = process.env.FX_PY || 'C:\\Users\\27313\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const DB_DIR = path.join(process.env.APPDATA || '', 'Mozilla', 'Firefox', 'Profile Groups');
const APPLY = process.argv.includes('--apply');

const PATTERNS = ['douyin-mini-probe', 'douyin-mini-run', 'douyin-mini-shot', 'douyin-mini-prof-'];

// 1. Firefox 必须完全退出，否则数据库被锁
const procs = execFileSync('powershell', ['-NoProfile', '-Command',
  "(Get-CimInstance Win32_Process -Filter \"Name='firefox.exe'\" | Where-Object { $_.CommandLine -notlike '*contentproc*' } | Measure-Object).Count"
], { encoding: 'utf8' }).trim();
if (Number(procs) > 0) {
  console.error('Firefox 还开着（主进程 ' + procs + ' 个）。先完全退出，再跑一次。');
  process.exit(2);
}

let dbs = [];
try { dbs = (await fs.readdir(DB_DIR)).filter((f) => f.endsWith('.sqlite')); }
catch { console.error('找不到 Profile Groups 目录：' + DB_DIR); process.exit(1); }
if (!dbs.length) { console.error('Profile Groups 里没有 sqlite'); process.exit(1); }

const py = `
import sqlite3, sys, shutil, os, datetime
db, apply_flag = sys.argv[1], sys.argv[2] == 'apply'
patterns = sys.argv[3].split(',')
cond = " OR ".join(["path LIKE ?" for _ in patterns])
args = ['%' + p + '%' for p in patterns]
c = sqlite3.connect(db)
c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
rows = c.execute("select id, path, name from Profiles").fetchall()
print("全部条目：")
for r in rows:
    print("  id=%s  name=%s  path=%s" % (r[0], r[2], r[1]))
hit = c.execute("select id, path, name from Profiles where " + cond, args).fetchall()
print("\\n命中临时 profile：%d 条" % len(hit))
for r in hit:
    print("  id=%s  name=%s  path=%s" % (r[0], r[2], r[1]))
if apply_flag and hit:
    bak = db + ".bak-" + datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    c.close()
    shutil.copy2(db, bak)
    print("\\n已备份 ->", os.path.basename(bak))
    c = sqlite3.connect(db)
    c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    c.execute("delete from Profiles where " + cond, args)
    c.commit()
    c.execute("VACUUM")
    left = c.execute("select id, path, name from Profiles").fetchall()
    print("删除后剩余：")
    for r in left:
        print("  id=%s  name=%s  path=%s" % (r[0], r[2], r[1]))
c.close()
`;

for (const db of dbs) {
  console.log('\n=== ' + db + ' ===');
  execFileSync(PY, ['-c', py, path.join(DB_DIR, db), APPLY ? 'apply' : 'dry', PATTERNS.join(',')], { stdio: 'inherit' });
}

// 2. 残留的临时目录（登录 profile 不删，那是还要用的）
const tmp = os.tmpdir();
for (const name of await fs.readdir(tmp).catch(() => [])) {
  if (!/^douyin-mini-(run|shot|probe-|prof-)/.test(name)) continue;
  const full = path.join(tmp, name);
  if (APPLY) {
    await fs.rm(full, { recursive: true, force: true }).catch(() => {});
    console.log('删掉目录：' + name);
  } else {
    console.log('（dry）待删目录：' + name);
  }
}

console.log(APPLY ? '\n完成。' : '\n这是 dry-run；确认无误后加 --apply。');

// 食光入口守护进程（镜像默认 CMD）。
// 负责：
// 1. 按顺序选择要运行的版本：正在试的版本（trying） > 数据目录里已下载的新版本 > 镜像自带版本
// 2. 子进程退出码 75 = 请求切换版本 → 重新挑选版本启动（容器本身不退出、不重启）
// 3. 试运行的版本在确认前退出/崩溃 → 自动恢复升级前的数据库备份、删除坏版本、回到镜像版本启动
// 不需要 docker.sock，全程不操作容器。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || '/data';
const VER_DIR = path.join(DATA_DIR, 'versions');
const TRYING_FILE = path.join(VER_DIR, 'trying.json');
const FAILED_FILE = path.join(VER_DIR, 'failed.json');
const IMAGE_DIR = process.env.SG_IMAGE_DIR || path.resolve(import.meta.dirname, '..');
const IMAGE_VERSION = (process.env.SG_IMAGE_VERSION || process.env.APP_VERSION || '0.0.0').replace(/^v/, '');
const SWITCH_EXIT_CODE = 75;

fs.mkdirSync(VER_DIR, { recursive: true });

export function cmpVer(a, b) {
  const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function readTrying() {
  try {
    const t = JSON.parse(fs.readFileSync(TRYING_FILE, 'utf8'));
    if (!t || !t.version) return null;
    return t;
  } catch { return null; }
}

function atomicWrite(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// 选择要运行的版本
export function pickTarget() {
  const trying = readTrying();
  if (trying) {
    const dir = path.join(VER_DIR, String(trying.version));
    if (fs.existsSync(path.join(dir, 'server', 'index.js'))) {
      return { mode: 'try', dir, version: String(trying.version) };
    }
  }
  let best = null;
  for (const name of fs.readdirSync(VER_DIR)) {
    if (name === 'trying.json' || name === 'failed.json' || name.endsWith('.part') || name.startsWith('.')) continue;
    const dir = path.join(VER_DIR, name);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      if (!fs.existsSync(path.join(dir, 'server', 'index.js'))) continue;
    } catch { continue; }
    if (cmpVer(name, IMAGE_VERSION) > 0 && (!best || cmpVer(name, best.version) > 0)) best = { mode: 'dir', dir, version: name };
  }
  if (best) return best;
  return { mode: 'image', dir: IMAGE_DIR, version: IMAGE_VERSION };
}

function restoreBackup(backupRel) {
  const backup = path.join(DATA_DIR, String(backupRel || ''));
  const target = path.join(DATA_DIR, 'shiguang.db');
  if (!backupRel || !fs.existsSync(backup)) return false;
  fs.copyFileSync(backup, target + '.restore-tmp');
  fs.renameSync(target + '.restore-tmp', target);
  // 清掉旧的 WAL/SHM，避免残留未合并数据
  for (const ext of ['-wal', '-shm']) { try { fs.rmSync(target + ext, { force: true }); } catch {} }
  return true;
}

export function rollback(t, reason) {
  console.error(`[bootstrap] 回滚版本 ${t.version}：${reason}`);
  try { restoreBackup(t.backup); } catch (e) { console.error('[bootstrap] 恢复数据库失败:', e.message); }
  try { fs.rmSync(path.join(VER_DIR, String(t.version)), { recursive: true, force: true }); } catch {}
  try { atomicWrite(FAILED_FILE, JSON.stringify({ version: t.version, from: t.from || IMAGE_VERSION, reason: String(reason), at: new Date().toISOString() }, null, 2)); } catch {}
  try { fs.rmSync(TRYING_FILE, { force: true }); } catch {}
}

let child = null;
let shuttingDown = false;
let rapidCrashes = 0;

function startChild(target) {
  const entry = path.join(target.dir, 'server', 'index.js');
  const env = { ...process.env, APP_VERSION: target.version, SG_BOOTSTRAP: '1', SG_IMAGE_DIR: IMAGE_DIR, SG_IMAGE_VERSION: IMAGE_VERSION };
  if (target.mode === 'try') env.SG_TRYING_VERSION = target.version;
  else delete env.SG_TRYING_VERSION;
  console.log(`[bootstrap] 启动 ${target.version} (${target.mode}) ${entry}`);
  child = spawn(process.execPath, ['--experimental-sqlite', entry], { cwd: target.dir, env, stdio: 'inherit' });
  return child;
}

function cleanupOldVersions() {
  try {
    for (const name of fs.readdirSync(VER_DIR)) {
      if (name.startsWith('.')) continue;
      const dir = path.join(VER_DIR, name);
      if (fs.existsSync(path.join(dir, 'server', 'index.js')) && cmpVer(name, IMAGE_VERSION) <= 0) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  } catch { /* 忽略 */ }
}

function mainLoop() {
  cleanupOldVersions();
  const target = pickTarget();
  // 如果存在 trying 标记但目录已不在（比如镜像手动更新覆盖），清掉标记
  if (!target || (target.mode !== 'try' && readTrying())) {
    try { fs.rmSync(TRYING_FILE, { force: true }); } catch {}
  }
  const startedAt = Date.now();
  child = startChild(target);

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    if (code === SWITCH_EXIT_CODE) {
      console.log('[bootstrap] 收到切换版本请求');
      mainLoop();
      return;
    }
    const aliveMs = Date.now() - startedAt;
    rapidCrashes = aliveMs < 15000 ? rapidCrashes + 1 : 0;
    const trying = readTrying();
    if (trying) {
      // 试运行版本在确认前就退出了 → 回滚并启动镜像版本
      rollback(trying, `新版本启动后未确认就退出（退出码 ${code ?? signal}）`);
      rapidCrashes = 0;
      setTimeout(mainLoop, 500);
      return;
    }
    if (target.mode !== 'image' && rapidCrashes >= 3) {
      // 已确认的版本连续快速崩溃 3 次 → 退回到镜像版本并删坏版本
      console.error('[bootstrap] 已安装版本连续崩溃，退回镜像版本');
      try { fs.rmSync(target.dir, { recursive: true, force: true }); } catch {}
      try { atomicWrite(FAILED_FILE, JSON.stringify({ version: target.version, reason: '连续崩溃，已退回镜像版本', at: new Date().toISOString() }, null, 2)); } catch {}
      rapidCrashes = 0;
      setTimeout(mainLoop, 500);
      return;
    }
    // 非更新期间的意外退出：交给容器重启策略（或本机守护重启）
    console.error(`[bootstrap] 服务退出（code=${code} signal=${signal}）`);
    process.exit(code ?? 1);
  });
}

function forwardSignal(sig) {
  shuttingDown = true;
  if (child && child.exitCode === null) {
    try { child.kill(sig); } catch {}
    setTimeout(() => process.exit(0), 5000).unref();
  } else process.exit(0);
}
process.on('SIGTERM', () => forwardSignal('SIGTERM'));
process.on('SIGINT', () => forwardSignal('SIGINT'));

mainLoop();

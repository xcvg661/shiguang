// 免 Docker 的服务端自更新（参照 NextTodo 思路）：
// 1. 从 Release 下载只含 server/ 与 web/dist/ 的压缩包（约几百 KB）+ SHA256SUMS 校验
// 2. 解压到 /data/versions/<ver>.part，检查路径合法性、关键文件与 node --check 语法
// 3. 用 SQLite checkpoint 后备份数据库到 /data/snapshots/before-<ver>.db
// 4. 记录 trying.json，原子改名为正式目录，然后让当前进程以退出码 75 退出，交给 bootstrap 换版本启动
// 不挂载 docker.sock，容器本身不退出。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { db, DATA_DIR } from './db.js';

export const VER_DIR = path.join(DATA_DIR, 'versions');
export const TRYING_FILE = path.join(VER_DIR, 'trying.json');
const SWITCH_EXIT_CODE = 75;

export function cmpVer(a, b) {
  const pa = String(a || '0').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function bootstrapMode() {
  return process.env.SG_BOOTSTRAP === '1';
}

export function lastFailure() {
  try {
    const p = path.join(VER_DIR, 'failed.json');
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch { return null; }
}

// 多下载源：直连 GitHub + 公开加速镜像，自动切换（本机 NAS 到 github.com 偶发连接失败）
const PROXIES = (process.env.UPDATE_MIRRORS !== undefined
  ? process.env.UPDATE_MIRRORS.split(',').map((s) => s.trim()).filter(Boolean)
  : ['https://gh-proxy.com/', 'https://gh-proxy.net/', 'https://ghfast.top/']);
const GH_BASE = 'https://github.com/xcvg661/shiguang';
let lastGoodIdx = 0; // 记住上次成功的源，下次优先用（内存里，重启后重置）

function fullUrl(prefix, path) {
  if (process.env.UPDATE_LOCAL_BASE) return process.env.UPDATE_LOCAL_BASE.replace(/\/+$/, '') + path; // 本地测试用
  const p = path.replace(/^\/+/, '');
  return prefix ? prefix.replace(/\/+$/, '') + '/' + GH_BASE.replace(/^https?:\/\//, '') + '/' + p : GH_BASE + '/' + p;
}

function prefixes() {
  if (process.env.UPDATE_LOCAL_BASE) return [''];
  if (process.env.UPDATE_SKIP_DIRECT === '1') return [...PROXIES];
  // 上次成功的放最前，其后是直连，再是其余镜像
  const list = ['', ...PROXIES];
  if (lastGoodIdx > 0 && lastGoodIdx < list.length) list.unshift(list.splice(lastGoodIdx, 1)[0]);
  return list;
}

async function fetchBufferMulti(path, timeoutMs = 20000) {
  const list = prefixes();
  let lastErr = '';
  for (let i = 0; i < list.length; i++) {
    const url = fullUrl(list[i], path);
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) { lastErr = `${url.slice(0, 60)} HTTP ${r.status}`; continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      lastGoodIdx = list[i] ? (1 + PROXIES.indexOf(list[i])) : 0;
      return { buf, via: list[i] || 'direct' };
    } catch (e) {
      lastErr = `${url.slice(0, 60)} ${e.message}${e.cause?.code ? '(' + e.cause.code + ')' : ''}`;
    }
  }
  throw new Error('所有下载源都失败了（最后错误：' + lastErr + '）');
}

export async function latestReleaseInfo() {
  // 优先读固定名字的版本文件（每次发版 CI 上传）
  try {
    const { buf, via } = await fetchBufferMulti('releases/latest/download/server-version.json', 15000);
    const j = JSON.parse(buf.toString('utf8'));
    if (j && j.tag && j.file && j.sha256) return { ...j, via };
  } catch { /* 老版本 Release 没有该文件则走回退 */ }
  // 回退：直连 latest 跳转取 tag，再从 tag 目录拿 SHA256SUMS.txt
  const tagUrl = GH_BASE + '/releases/latest';
  try {
    const r = await fetch(tagUrl, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
    const m = /\/tag\/([^/?#]+)/.exec(r.headers.get('location') || '');
    if (m) {
      const tag = m[1];
      const ver = tag.replace(/^v/, '');
      const { buf } = await fetchBufferMulti(`releases/download/${tag}/SHA256SUMS.txt`, 20000);
      const line = buf.toString('utf8').split(/\r?\n/).find((l) => l.includes(`shiguang-server-${ver}.tar.gz`));
      if (line) return { tag, version: ver, file: `shiguang-server-${ver}.tar.gz`, sha256: line.trim().split(/\s+/)[0], via: 'fallback' };
    }
  } catch { /* 走错误 */ }
  throw new Error('查询最新版本失败：GitHub 与各镜像源均无法连接，请检查 NAS 网络');
}

// 极简 tar 解析（支持普通文件、目录、GNU longname、PAX 扩展头），拒绝软链接与越界路径
export function extractTarGz(buf, destDir) {
  const data = zlib.gunzipSync(buf);
  const root = path.resolve(destDir);
  let offset = 0;
  let pendingLongName = null;
  const files = [];
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const strField = (start, len) => {
      const slice = header.subarray(start, start + len);
      const end = slice.indexOf(0);
      return slice.subarray(0, end === -1 ? len : end).toString('utf8');
    };
    let name = strField(0, 100);
    const sizeStr = strField(124, 12).trim();
    const size = parseInt(sizeStr || '0', 8) || 0;
    const type = String.fromCharCode(header[156] || 48);
    const prefix = strField(345, 155);
    if (prefix) name = prefix + '/' + name;
    offset += 512;
    const blocks = Math.ceil(size / 512);
    const content = data.subarray(offset, offset + size);
    offset += blocks * 512;

    if (type === 'L') { pendingLongName = content.toString('utf8').replace(/\0.*$/s, ''); continue; }
    if (type === 'x' || type === 'g') {
      const m = /\d+ path=([^\n]+)\n/.exec(content.toString('utf8'));
      if (m && type === 'x') pendingLongName = m[1];
      continue;
    }
    if (pendingLongName) { name = pendingLongName; pendingLongName = null; }

    if (!name || name.endsWith('/')) continue;
    if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.includes('\\')) throw new Error(`压缩包含非法路径：${name}`);
    const parts = name.split('/').filter(Boolean);
    if (parts.some((p) => p === '..')) throw new Error(`压缩包含非法路径：${name}`);
    if (parts[0] !== 'server' && parts[0] !== 'web') continue;
    if (type !== '0' && type !== '\0' && type !== '5') throw new Error(`压缩包含不支持的类型：${name}`);
    if (type === '5') continue;

    const full = path.resolve(destDir, ...parts);
    if (!full.startsWith(root + path.sep)) throw new Error(`非法路径：${name}`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
    files.push(parts.join('/'));
  }
  return files;
}

let updating = false;

export async function prepareUpdate(targetVersion) {
  if (updating) throw new Error('正在更新中，请稍候');
  updating = true;
  try {
    if (!bootstrapMode()) throw new Error('当前未运行在自更新入口（bootstrap）下，请在 NAS 上更新容器后使用');
    fs.mkdirSync(VER_DIR, { recursive: true });

    const info = targetVersion
      ? (() => {
          const tag = String(targetVersion).startsWith('v') ? String(targetVersion) : 'v' + targetVersion;
          const ver = tag.replace(/^v/, '');
          return { tag, version: ver, file: `shiguang-server-${ver}.tar.gz`, sha256: '' };
        })()
      : await latestReleaseInfo();
    const tag = info.tag;
    const ver = info.version || tag.replace(/^v/, '');
    const assetName = info.file || `shiguang-server-${ver}.tar.gz`;
    let sha = info.sha256 || '';

    // 指定版本更新时拿 SHA256SUMS.txt 校验
    if (!sha) {
      const { buf } = await fetchBufferMulti(`releases/download/${tag}/SHA256SUMS.txt`, 20000);
      const line = buf.toString('utf8').split(/\r?\n/).find((l) => l.trim().endsWith(assetName));
      sha = line ? line.trim().split(/\s+/)[0] : '';
      if (!sha || sha.length !== 64) throw new Error(`SHA256SUMS 里没有 ${assetName} 的校验值`);
    }

    const { buf: tgz, via } = await fetchBufferMulti(`releases/download/${tag}/${assetName}`, 90000);
    const actual = crypto.createHash('sha256').update(tgz).digest('hex');
    if (actual.toLowerCase() !== sha.toLowerCase()) throw new Error('压缩包 SHA-256 校验不符，已中止（未做任何改动）');

    const finalDir = path.join(VER_DIR, ver);
    const partDir = path.join(VER_DIR, `${ver}.part`);
    fs.rmSync(partDir, { recursive: true, force: true });
    fs.mkdirSync(partDir, { recursive: true });
    const files = extractTarGz(tgz, partDir);
    // 明确声明 ESM，避免目录内无 package.json 时的歧义
    fs.writeFileSync(path.join(partDir, 'package.json'), '{"type":"module"}\n');

    const entry = path.join(partDir, 'server', 'index.js');
    if (!files.includes('server/index.js') || !fs.existsSync(path.join(partDir, 'web', 'dist', 'index.html'))) {
      fs.rmSync(partDir, { recursive: true, force: true });
      throw new Error('压缩包内容不完整，已中止');
    }
    for (const f of ['server/index.js', 'server/db.js', 'server/bootstrap.mjs']) {
      execFileSync(process.execPath, ['--check', path.join(partDir, f)], { stdio: 'pipe', timeout: 15000 });
    }

    // 备份数据库：checkpoint 把 WAL 合并进主文件，再复制（同一进程同步执行，期间不会有别的写入）
    const snapDir = path.join(DATA_DIR, 'snapshots');
    fs.mkdirSync(snapDir, { recursive: true });
    const backupRel = `snapshots/before-${ver}.db`;
    const backupPath = path.join(DATA_DIR, backupRel);
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* 忽略 */ }
    fs.copyFileSync(path.join(DATA_DIR, 'shiguang.db'), backupPath);

    const trying = {
      version: ver,
      from: (process.env.APP_VERSION || '').replace(/^v/, ''),
      backup: backupRel,
      at: new Date().toISOString(),
    };
    const tmpTry = TRYING_FILE + '.tmp';
    fs.writeFileSync(tmpTry, JSON.stringify(trying, null, 2));
    fs.renameSync(tmpTry, TRYING_FILE);
    fs.rmSync(FAILED_PATH(), { force: true });

    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.renameSync(partDir, finalDir);
    // 控制目录大小：备份最多保留若干份、下载的版本目录最多保留若干份
    try { pruneSnapshots(); } catch { /* 忽略 */ }
    try { pruneVersions(); } catch { /* 忽略 */ }
    return { target: ver, trying };
  } catch (e) {
    updating = false;
    throw e;
  }
}

function FAILED_PATH() { return path.join(VER_DIR, 'failed.json'); }

// 当前正在运行的版本目录（selfupdate.mjs 位于 <版本目录>/server/ 下）
const RUNNING_DIR = path.resolve(import.meta.dirname, '..');

// 保留最近若干个数据库备份，删除更早的（默认保留 7 份，可用 SNAPSHOT_KEEP 覆盖）
export function pruneSnapshots(keep = Number(process.env.SNAPSHOT_KEEP || 7)) {
  const dir = path.join(DATA_DIR, 'snapshots');
  try {
    if (!fs.existsSync(dir)) return 0;
    const limit = Math.max(1, keep || 7);
    const files = fs.readdirSync(dir)
      .filter((f) => f.startsWith('before-') && f.endsWith('.db'))
      .map((f) => { const p = path.join(dir, f); return { p, m: fs.statSync(p).mtimeMs }; })
      .sort((a, b) => b.m - a.m);
    let removed = 0;
    for (const extra of files.slice(limit)) { try { fs.rmSync(extra.p, { force: true }); removed++; } catch { /* 忽略 */ } }
    return removed;
  } catch { return 0; }
}

// 保留最近若干份下载的版本目录，删除更早的（默认 3 份，可用 VERSION_KEEP 覆盖）；保护正在运行的版本和正在试运行的版本
export function pruneVersions(keep = Number(process.env.VERSION_KEEP || 3)) {
  try {
    fs.mkdirSync(VER_DIR, { recursive: true });
    const limit = Math.max(1, keep || 3);
    const running = path.resolve(RUNNING_DIR);
    let tryingVer = '';
    try { if (fs.existsSync(TRYING_FILE)) tryingVer = String(JSON.parse(fs.readFileSync(TRYING_FILE, 'utf8')).version || ''); } catch { tryingVer = ''; }
    const protect = new Set([running]);
    if (tryingVer) protect.add(path.resolve(path.join(VER_DIR, tryingVer)));
    // 未完成下载的临时目录：超过 1 小时清理掉
    const cutoff = Date.now() - 3600 * 1000;
    for (const n of fs.readdirSync(VER_DIR)) {
      if (!n.endsWith('.part')) continue;
      const p = path.join(VER_DIR, n);
      try { if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
    const dirs = fs.readdirSync(VER_DIR).map((n) => {
      const p = path.join(VER_DIR, n);
      try {
        if (!fs.statSync(p).isDirectory()) return null;
        if (!fs.existsSync(path.join(p, 'server', 'index.js'))) return null;
        return { n, p, m: fs.statSync(p).mtimeMs };
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => b.m - a.m);
    let removed = 0;
    for (const d of dirs.slice(limit)) {
      if (protect.has(path.resolve(d.p))) continue; // 当前运行/试运行的版本绝不删
      try { fs.rmSync(d.p, { recursive: true, force: true }); removed++; } catch { /* 忽略 */ }
    }
    return removed;
  } catch { return 0; }
}

// 确认当前试运行版本：数据库可读写后删除 trying 标记
export function confirmIfTrying() {
  try {
    if (!fs.existsSync(TRYING_FILE)) return false;
    const t = JSON.parse(fs.readFileSync(TRYING_FILE, 'utf8'));
    const cur = (process.env.APP_VERSION || '').replace(/^v/, '');
    if (t.version !== cur) return false;
    db.prepare('SELECT count(*) AS c FROM users').get(); // 数据库可读写
    fs.rmSync(TRYING_FILE, { force: true });
    return true;
  } catch { return false; }
}

export function scheduleSwitchExit(server) {
  setTimeout(() => {
    try { server.close(() => process.exit(SWITCH_EXIT_CODE)); } catch { process.exit(SWITCH_EXIT_CODE); }
    setTimeout(() => process.exit(SWITCH_EXIT_CODE), 3000).unref();
  }, 700);
}

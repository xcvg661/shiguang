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
const BASE_URL = () => (process.env.UPDATE_BASE_URL || 'https://github.com/xcvg661/shiguang').replace(/\/+$/, '');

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

async function fetchBuffer(url, timeoutMs = 60000) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`下载失败 HTTP ${r.status}：${url}`);
  return Buffer.from(await r.arrayBuffer());
}

export async function latestReleaseTag() {
  const latestUrl = process.env.UPDATE_LATEST_URL || `${BASE_URL()}/releases/latest`;
  const r = await fetch(latestUrl, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
  const loc = r.headers.get('location') || '';
  const m = /\/tag\/([^/?#]+)/.exec(loc);
  if (!m) throw new Error('无法访问 GitHub 查询最新版本，请检查 NAS 网络');
  return m[1];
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

    const tag = targetVersion
      ? (String(targetVersion).startsWith('v') ? String(targetVersion) : 'v' + targetVersion)
      : await latestReleaseTag();
    const ver = tag.replace(/^v/, '');
    const assetName = `shiguang-server-${ver}.tar.gz`;
    const dlBase = process.env.UPDATE_DL_BASE || `${BASE_URL()}/releases/download/${tag}`;

    const shaTxt = (await fetchBuffer(`${dlBase}/SHA256SUMS.txt`, 30000)).toString('utf8');
    const line = shaTxt.split(/\r?\n/).find((l) => l.trim().endsWith(assetName));
    const sha = line ? line.trim().split(/\s+/)[0] : '';
    if (!sha || sha.length !== 64) throw new Error(`SHA256SUMS 里没有 ${assetName} 的校验值`);

    const tgz = await fetchBuffer(`${dlBase}/${assetName}`, 120000);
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
    return { target: ver, trying };
  } catch (e) {
    updating = false;
    throw e;
  }
}

function FAILED_PATH() { return path.join(VER_DIR, 'failed.json'); }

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

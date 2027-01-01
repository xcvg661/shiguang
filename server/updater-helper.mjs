// 更新助手：在独立容器里运行，负责停掉旧容器、用新镜像重建并启动。
// 由 server/docker.js 写入 /data/.updater/cfg.json 后启动。
import http from 'node:http';
import fs from 'node:fs';

const SOCK = '/var/run/docker.sock';
const DIR = '/data/.updater';
const LOG = [];
const ensureDir = () => { try { fs.mkdirSync(DIR, { recursive: true }); } catch { /* 忽略 */ } };
const log = (m) => { LOG.push(new Date().toISOString() + ' ' + m); try { ensureDir(); fs.writeFileSync(DIR + '/last.log', LOG.join('\n')); } catch { /* 忽略 */ } };

function api(method, urlPath, body, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {};
    const req = http.request({ socketPath: SOCK, path: urlPath, method, headers }, (res) => {
      let out = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { out += c; });
      res.on('end', () => {
        let json = null;
        try { json = out ? JSON.parse(out) : null; } catch { json = { raw: out.slice(0, 300) }; }
        if (res.statusCode >= 400) reject(new Error(`${method} ${String(urlPath).split('?')[0]} → ${res.statusCode} ${json?.message || ''}`.trim()));
        else resolve(json);
      });
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('Docker 请求超时')));
    if (data) req.write(data);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  ensureDir();
  const cfg = JSON.parse(fs.readFileSync(DIR + '/cfg.json', 'utf8'));
  const { name, image } = cfg;
  log(`开始更新 ${name} → ${image}`);
  await sleep(1500);

  const newName = `${name}-new`;
  // 1) 先用新镜像创建一个临时容器，配置失败就不会动到旧容器
  await api('DELETE', `/containers/${newName}?force=1`).catch(() => {});
  const created = await api('POST', `/containers/create?name=${newName}`, { ...cfg.create, Image: image });
  log('新容器已创建: ' + created.Id.slice(0, 12));

  // 2) 停旧容器（端口让出来）
  let oldStopped = false;
  try {
    await api('POST', `/containers/${encodeURIComponent(name)}/stop?t=15`, undefined, 60000);
    oldStopped = true;
    log('旧容器已停止');
  } catch (e) {
    log('停止旧容器失败（继续尝试）: ' + e.message);
  }

  // 3) 启动新容器；失败就尝试把旧容器拉回来
  try {
    await api('POST', `/containers/${created.Id}/start`, undefined, 60000);
    log('新容器已启动');
  } catch (e) {
    log('新容器启动失败: ' + e.message);
    if (oldStopped) await api('POST', `/containers/${encodeURIComponent(name)}/start`).catch(() => {});
    await api('DELETE', `/containers/${created.Id}?force=1`).catch(() => {});
    throw new Error('新容器启动失败，已回退到旧版本：' + e.message);
  }

  // 4) 等它稳定后删掉旧容器并把名字让回来
  await sleep(4000);
  const st = await api('GET', `/containers/${created.Id}/json`).catch(() => null);
  if (!st || !st.State || !st.State.Running) {
    const tail = st && st.State ? `退出码 ${st.State.ExitCode}` : '状态未知';
    if (oldStopped) await api('POST', `/containers/${encodeURIComponent(name)}/start`).catch(() => {});
    await api('DELETE', `/containers/${created.Id}?force=1`).catch(() => {});
    throw new Error(`新容器启动后立即退出（${tail}），已回退到旧版本`);
  }
  await api('DELETE', `/containers/${encodeURIComponent(name)}?force=1`).catch(() => {});
  await api('POST', `/containers/${created.Id}/rename?name=${encodeURIComponent(name)}`).catch(() => {});
  log('更新完成，旧容器已删除');
  try { fs.rmSync(DIR + '/cfg.json', { force: true }); } catch { /* 忽略 */ }
}

main().then(
  () => setTimeout(() => process.exit(0), 500),
  (e) => {
    ensureDir();
    try { fs.writeFileSync(DIR + '/error.txt', String((e && e.message) || e) + '\n\n' + LOG.join('\n')); } catch { /* 忽略 */ }
    setTimeout(() => process.exit(1), 500);
  },
);

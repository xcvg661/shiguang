// 服务端自更新：通过 Docker socket 拉取新镜像并重建自身容器。
// 没有 Docker socket 时（本地开发 / 非容器运行）所有能力静默关闭。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR } from './db.js';

export const SOCK = process.env.DOCKER_SOCK || '/var/run/docker.sock';
export const IMAGE = process.env.UPDATE_IMAGE || 'ghcr.io/xcvg661/shiguang-app';
export const TAG = process.env.UPDATE_TAG || 'latest';
export const UPDATE_DIR = path.join(DATA_DIR, '.updater');

export function dockerAvailable() {
  try { return fs.existsSync(SOCK); } catch { return false; }
}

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
        try { json = out ? JSON.parse(out) : null; } catch { json = { raw: out.slice(0, 400) }; }
        if (res.statusCode >= 400) {
          reject(new Error(`Docker ${method} ${String(urlPath).split('?')[0]} → ${res.statusCode} ${json?.message || ''}`.trim()));
        } else resolve(json);
      });
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('Docker 请求超时')));
    if (data) req.write(data);
    req.end();
  });
}

// 拉取镜像；Docker 以 NDJSON 流式返回进度，出错行里带 error
export function pullImage(image = IMAGE, tag = TAG, onProgress) {
  return new Promise((resolve, reject) => {
    const q = new URLSearchParams({ fromImage: image, tag });
    const req = http.request({ socketPath: SOCK, path: `/images/create?${q}`, method: 'POST' }, (res) => {
      if (res.statusCode >= 400) {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => reject(new Error(`拉取镜像失败 HTTP ${res.statusCode}: ${raw.slice(0, 300)}`)));
        return;
      }
      let buf = '';
      let failure = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          try {
            const j = JSON.parse(line);
            if (j.error) failure = j.error;
            else if (j.status && onProgress) onProgress(j.status);
          } catch { /* 忽略非 JSON 行 */ }
        }
      });
      res.on('end', () => (failure ? reject(new Error('拉取镜像失败：' + failure)) : resolve()));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(600000, () => req.destroy(new Error('拉取镜像超时')));
    req.end();
  });
}

// 当前容器自身的信息；不在容器里运行或不是 bind mount 时返回 null
async function selfContainer() {
  if (!dockerAvailable()) return null;
  try {
    const info = await api('GET', `/containers/${os.hostname()}/json`, undefined, 15000);
    const dataMount = (info.Mounts || []).find((m) => m.Destination === '/data' && m.Type === 'bind');
    if (!dataMount || !info.Name) return null;
    return { info, hostData: dataMount.Source, name: info.Name.replace(/^\//, '') };
  } catch {
    return null;
  }
}

export async function canSelfUpdate() {
  const self = await selfContainer();
  return Boolean(self);
}

// 读取上次更新失败的原因（助手容器写在 /data/.updater/error.txt）
export function lastUpdateError() {
  try {
    const f = path.join(UPDATE_DIR, 'error.txt');
    if (!fs.existsSync(f)) return null;
    const s = fs.readFileSync(f, 'utf8').trim();
    return s || null;
  } catch { return null; }
}

export function clearUpdateError() {
  try { fs.rmSync(UPDATE_DIR, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

/**
 * 用当前容器完全一致的配置（镜像、环境变量、端口、挂载、重启策略）重建一个容器，
 * 改用新镜像启动。真正的删除/启动交给独立的助手容器完成，因为它会在重建过程中
 * 杀掉当前进程。
 */
export async function selfUpdate({ image, tag } = {}) {
  const self = await selfContainer();
  if (!self) throw new Error('当前不是以容器方式运行，或没有挂载 Docker socket，无法自更新');
  const { info, hostData, name } = self;

  fs.mkdirSync(UPDATE_DIR, { recursive: true });
  fs.rmSync(path.join(UPDATE_DIR, 'error.txt'), { force: true });

  const cfg = {
    name,
    image: `${image || IMAGE}:${tag || TAG}`,
    create: {
      Image: `${image || IMAGE}:${tag || TAG}`,
      Env: info.Config.Env || [],
      Cmd: info.Config.Cmd,
      Entrypoint: info.Config.Entrypoint,
      WorkingDir: info.Config.WorkingDir,
      ExposedPorts: info.Config.ExposedPorts,
      HostConfig: {
        Binds: info.HostConfig.Binds || [],
        PortBindings: info.HostConfig.PortBindings || {},
        RestartPolicy: info.HostConfig.RestartPolicy || { Name: 'unless-stopped' },
        NetworkMode: info.HostConfig.NetworkMode || 'default',
      },
    },
  };
  fs.writeFileSync(path.join(UPDATE_DIR, 'cfg.json'), JSON.stringify(cfg));

  const helperName = `${name}-updater`;
  await api('DELETE', `/containers/${encodeURIComponent(helperName)}?force=1`).catch(() => {});
  const helper = await api('POST', `/containers/create?name=${encodeURIComponent(helperName)}`, {
    Image: info.Config.Image,
    Cmd: ['node', '/app/server/updater-helper.mjs'],
    Env: ['DATA_DIR=/data', 'HOST_DATA_DIR=' + hostData],
    HostConfig: {
      Binds: [`${SOCK}:/var/run/docker.sock`, `${hostData}:/data`],
      RestartPolicy: { Name: 'no' },
      NetworkMode: info.HostConfig.NetworkMode || 'default',
    },
  });
  await api('POST', `/containers/${helper.Id}/start`, {});
  return { helper: helper.Id, target: cfg.image };
}

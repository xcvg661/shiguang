// 应用内检查更新：查询公开仓库 GitHub Release 最新版本，下载 APK 并调起系统安装器
// 只在 Android 原生 App 内可用（需要 AppUpdater 原生插件）
import { isNative } from './api.js';

const REPO = 'xcvg661/shiguang';

export const updatePlugin = () => (isNative() && window.Capacitor?.Plugins?.AppUpdater) || null;

export async function currentVersion() {
  const p = updatePlugin();
  if (!p) return null;
  try { return await p.info(); } catch { return null; }
}

// 把 v0.3.0 之类的版本号转成数字数组比较
function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

// 返回 { current, latest, hasUpdate, url, notes, assetName } 或 { error }
export async function checkUpdate() {
  const p = updatePlugin();
  if (!p) return { error: '应用内更新只在 Android App 里可用' };
  const info = await currentVersion();
  const cur = info?.versionName || '0.0.0';
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) return { error: `查询失败（GitHub 返回 ${r.status}），稍后再试` };
  const j = await r.json();
  const asset = (j.assets || []).find((a) => a.name && a.name.endsWith('.apk'));
  if (!asset) return { error: '最新 Release 里没有找到 APK 安装包' };
  const latest = String(j.tag_name || '').replace(/^v/, '');
  const hasUpdate = cmpVersion(latest, cur) > 0;
  return { current: cur, latest, hasUpdate, url: asset.browser_download_url, notes: j.body || '', assetName: asset.name };
}

// 下载并安装；onProgress(percent) 回调进度（0-100）。resolve 仅表示安装器已调起
export async function downloadAndInstall(url, onProgress) {
  const p = updatePlugin();
  if (!p) throw new Error('应用内更新只在 Android App 里可用');
  await p.download({ url });
  return new Promise((resolve, reject) => {
    const timer = setInterval(async () => {
      try {
        const st = await p.progress();
        if (st.status === 'downloading') onProgress && onProgress(st.percent);
        else if (st.status === 'done') {
          clearInterval(timer);
          onProgress && onProgress(100);
          try {
            await p.install();
            resolve(true);
          } catch (e) {
            if (String(e?.message || e).includes('未知来源')) {
              try { await p.openInstallSettings(); } catch {}
            }
            reject(new Error(e?.message || '无法打开安装器'));
          }
        } else if (st.status === 'error') {
          clearInterval(timer);
          reject(new Error(st.error || '下载失败'));
        }
      } catch (e) {
        clearInterval(timer);
        reject(e);
      }
    }, 600);
  });
}

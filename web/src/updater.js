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

// 返回 { current, latest, hasUpdate, url } 或 { error }
// 用原生插件读取 GitHub 网页跳转获取最新 tag（避开 GitHub API 匿名限流），下载地址用固定命名规则拼接
export async function checkUpdate() {
  const p = updatePlugin();
  if (!p) return { error: '应用内更新只在 Android App 里可用' };
  const info = await currentVersion();
  const cur = info?.versionName || '0.0.0';
  try {
    const r = await p.latest();
    const latest = r.version || String(r.tag || '').replace(/^v/, '');
    if (!latest) return { error: '未获取到最新版本号' };
    return { current: cur, latest, hasUpdate: cmpVersion(latest, cur) > 0, url: r.url, assetName: r.tag };
  } catch (e) {
    return { error: String(e?.message || e || '查询失败') };
  }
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

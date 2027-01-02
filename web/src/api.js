const TOKEN_KEY = 'sg_token';
const SERVER_KEY = 'sg_server';

export const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

// 网页版留空 = 同源；Android App 里填 NAS 地址，如 http://192.168.1.10:8787
export const getServer = () => localStorage.getItem(SERVER_KEY) || '';
export const setServer = (s) => {
  const v = (s || '').trim().replace(/\/+$/, '');
  if (v) localStorage.setItem(SERVER_KEY, v); else localStorage.removeItem(SERVER_KEY);
};
export const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

export async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const tok = getToken();
  if (tok) headers.Authorization = 'Bearer ' + tok;
  let body = opts.body;
  if (body && typeof body !== 'string') { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  let r;
  try {
    r = await fetch(getServer() + path, { ...opts, headers, body });
  } catch (e) {
    // 浏览器只会给出 "Failed to fetch"；补一句人话，方便判断是网络断了而不是服务端报错
    throw new Error(`网络请求失败（${(e && e.message) || '连接中断'}）：连不上服务器或请求被中断，请检查网络后重试`);
  }
  if (r.status === 401) { setToken(''); throw new Error('登录已过期，请重新登录'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

export const todayLocal = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
export const addDays = (dateStr, n) => {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
export const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export function compressImage(file, max = 768) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const s = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * s);
      c.height = Math.round(im.height * s);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    im.onerror = reject;
    im.src = url;
  });
}

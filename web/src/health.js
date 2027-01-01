// Health Connect 桥接：只在 Android App（Capacitor）里可用。
// 全量读取体重/体脂/身体成分/睡眠/心率/HRV/血氧/呼吸/体温/血压/活动/运动等，写入后端。
import { api } from './api.js';

export const hcPlugin = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.HealthConnect) || null;

export async function hcStatus() {
  const p = hcPlugin();
  if (!p) return { status: 'web' };
  try { return await p.status(); } catch (e) { return { status: 'error', error: String((e && e.message) || e) }; }
}

export async function hcRequest() {
  const p = hcPlugin();
  if (!p) throw new Error('只有 Android App 支持 Health Connect');
  return p.requestPermissions();
}

export async function hcRevoke() {
  const p = hcPlugin();
  if (!p) throw new Error('只有 Android App 支持 Health Connect');
  return p.revokeAll();
}

export async function hcOpenSettings() {
  const p = hcPlugin();
  if (!p) throw new Error('只有 Android App 支持 Health Connect');
  return p.openSettings();
}

const tryParse = (s) => { if (!s) return null; if (typeof s !== 'string') return s; try { return JSON.parse(s); } catch { return null; } };

// 读取最近 days 天的全部已授权指标并写入后端。返回统计：{saved, metrics}
export async function hcSync(days = 90) {
  const p = hcPlugin();
  if (!p) throw new Error('只有 Android App 支持 Health Connect');
  const st = await p.status();
  if (st.status !== 'available') throw new Error('Health Connect 不可用（' + st.status + '）');
  if (!st.grantedCount) throw new Error('还没有授权 Health Connect，请先点「授权」');
  const since = Date.now() - days * 86400000;
  const r = await p.readAll({ since });
  const raw = Array.isArray(r.items) ? r.items : [];
  const items = raw
    .filter((i) => i && i.metric && i.date && typeof i.val === 'number' && isFinite(i.val))
    .map((i) => ({ metric: i.metric, date: i.date, val: i.val, extra: tryParse(i.extra) }));

  let saved = 0;
  for (let i = 0; i < items.length; i += 1500) {
    const batch = items.slice(i, i + 1500);
    const last = i + 1500 >= items.length;
    const res = await api('/api/health/sync', { method: 'POST', body: { items: batch, syncLegacy: last } });
    saved += res.saved || 0;
  }
  // 没有数据也要触发一次旧表汇总，保证首页体重/活动同步
  if (items.length === 0) await api('/api/health/sync', { method: 'POST', body: { items: [] } }).catch(() => {});

  const byMetric = {};
  for (const it of items) byMetric[it.metric] = (byMetric[it.metric] || 0) + 1;
  const out = { saved, metricCount: Object.keys(byMetric).length, byMetric };
  try { localStorage.setItem('sg_hc_last', JSON.stringify({ at: Date.now(), saved, metricCount: out.metricCount })); } catch { /* ignore */ }
  return out;
}

export function hcLast() {
  try { return JSON.parse(localStorage.getItem('sg_hc_last') || 'null'); } catch { return null; }
}

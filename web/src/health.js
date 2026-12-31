// Health Connect 桥接：只在 Android App（Capacitor）里可用。
// 读体重 / 体脂 / 步数 / 活动消耗，写回我们自己的后端。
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

const pad = (n) => String(n).padStart(2, '0');
const dateOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// 读取最近 30 天并写入后端。返回统计：{weights, bodyFat, steps, calories}
export async function hcSync() {
  const p = hcPlugin();
  if (!p) throw new Error('只有 Android App 支持 Health Connect');
  const st = await p.status();
  if (st.status !== 'available') throw new Error('Health Connect 不可用（' + st.status + '）');
  if (!st.granted) throw new Error('请先点「授权 Health Connect」');
  const since = Date.now() - 30 * 86400000;
  const r = await p.readAll({ since });

  const wByDate = {};
  for (const w of r.weights || []) {
    const d = dateOf(w.t);
    if (!wByDate[d] || w.t > wByDate[d].t) wByDate[d] = { t: w.t, kg: w.kg };
  }
  const bfByDate = {};
  for (const b of r.bodyFat || []) {
    const d = dateOf(b.t);
    if (!bfByDate[d] || b.t > bfByDate[d].t) bfByDate[d] = { t: b.t, pct: b.pct };
  }
  let weights = 0, bodyFat = 0;
  for (const d of new Set([...Object.keys(wByDate), ...Object.keys(bfByDate)])) {
    const w = wByDate[d], b = bfByDate[d];
    if (!w && !b) continue;
    await api('/api/weights', { method: 'POST', body: { date: d, kg: w ? w.kg : null, body_fat: b ? b.pct : null, source: 'health_connect' } });
    if (w) weights++;
    if (b) bodyFat++;
  }

  const act = {};
  for (const s of r.steps || []) { (act[s.d] ||= {}).steps = s.n; }
  for (const c of r.calories || []) { (act[c.d] ||= {}).active_kcal = Math.round(c.kcal); }
  let days = 0;
  for (const [d, v] of Object.entries(act)) {
    await api('/api/activity', { method: 'POST', body: { date: d, steps: v.steps ?? null, active_kcal: v.active_kcal ?? null } });
    days++;
  }
  const out = { weights, bodyFat, steps: (r.steps || []).length, calories: (r.calories || []).length, days };
  try { localStorage.setItem('sg_hc_last', JSON.stringify({ at: Date.now(), ...out })); } catch { /* ignore */ }
  return out;
}

export function hcLast() {
  try { return JSON.parse(localStorage.getItem('sg_hc_last') || 'null'); } catch { return null; }
}

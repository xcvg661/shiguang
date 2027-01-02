// Intervals.icu 接入：拉取 wellness（体能/恢复）与 activities（训练记录）。
// 认证：HTTP Basic，用户名固定为 API_KEY，密码为用户的 API Key。
import { getSetting } from './db.js';

const BASE = 'https://intervals.icu/api/v1';
const CACHE_TTL = 10 * 60 * 1000; // 10 分钟内复用，避免每条对话都打一次外网

const cache = new Map();

export function intervalsConfig() {
  return {
    athleteId: String(getSetting('intervals_athlete_id') || process.env.INTERVALS_ATHLETE_ID || '').trim(),
    apiKey: String(getSetting('intervals_api_key') || process.env.INTERVALS_API_KEY || '').trim(),
  };
}

export function intervalsReady() {
  const c = intervalsConfig();
  return Boolean(c.athleteId && c.apiKey);
}

export function clearIntervalsCache() {
  cache.clear();
}

function authHeader(key) {
  return 'Basic ' + Buffer.from(`API_KEY:${key}`).toString('base64');
}

async function icu(path, timeout = 15000) {
  const { athleteId, apiKey } = intervalsConfig();
  if (!athleteId || !apiKey) throw new Error('未配置 Intervals.icu（需要 Athlete ID 和 API Key）');
  const url = `${BASE}/athlete/${encodeURIComponent(athleteId)}${path}`;
  let r;
  try {
    r = await fetch(url, {
      headers: { Authorization: authHeader(apiKey), Accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    const code = String(e.cause?.code || e.name || '');
    if (code === 'TimeoutError' || code === 'AbortError') throw new Error('连接 Intervals.icu 超时');
    throw new Error(`无法连接 Intervals.icu（${code || e.message}）`);
  }
  if (!r.ok) {
    const t = (await r.text().catch(() => '')).slice(0, 200);
    if (r.status === 401 || r.status === 403) throw new Error('Intervals.icu 认证失败（401/403），请检查 Athlete ID 与 API Key');
    if (r.status === 404) throw new Error('Intervals.icu 找不到该 Athlete ID（404）');
    throw new Error(`Intervals.icu 返回 ${r.status}${t ? '：' + t : ''}`);
  }
  return r.json();
}

async function icuCached(path, timeout) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.data;
  const data = await icu(path, timeout);
  cache.set(path, { at: Date.now(), data });
  return data;
}

const shift = (date, days) => {
  const d = new Date(date + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const r1 = (v) => Math.round(Number(v) * 10) / 10;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const hhmm = (secs) => `${Math.floor(secs / 3600)}h${String(Math.round((secs % 3600) / 60)).padStart(2, '0')}m`;

const TYPE_CN = {
  Ride: '骑行', VirtualRide: '虚拟骑行', MountainBikeRide: '山地骑行', GravelRide: '砾石骑行',
  TrackRide: '场地骑行', Cyclocross: '公路越野', Run: '跑步', VirtualRun: '跑步机', TrailRun: '越野跑',
  Swim: '游泳', OpenWaterSwim: '公开水域游泳', WeightTraining: '力量训练', Workout: '训练', Hike: '徒步',
  Walk: '步行', Yoga: '瑜伽', Rowing: '划船', VirtualRow: '划船机', Skiing: '滑雪', Soccer: '足球',
  Tennis: '网球', Golf: '高尔夫', Other: '其他',
};
const typeCn = (t) => TYPE_CN[t] || t || '训练';

// 强度系数：Intervals 对骑行给比值（0.8），对力量训练给百分比（60），统一成 %
const intensityPct = (v) => {
  const n = num(v);
  if (n == null) return null;
  return Math.round(n > 2 ? n : n * 100);
};

export async function intervalsTest() {
  const p = await icu('');
  const ride = (p.sportSettings || []).find((s) => /Ride/.test(String(s.types || '')));
  return {
    name: p.name || '',
    athleteId: p.id || '',
    ftp: ride?.ftp ?? null,
    lthr: ride?.lthr ?? ride?.fthr ?? null,
    weight: num(p.weight),
    restingHr: num(p.icu_resting_hr),
  };
}

// 把 Intervals.icu 数据整理成给 AI 的文字；未配置或失败时由调用方兜底
export async function intervalsContext(date) {
  if (!intervalsReady()) return '';
  const from14 = shift(date, -13);
  const from8 = shift(date, -8);

  const [wellness, activities, profile] = await Promise.all([
    icuCached(`/wellness?oldest=${from14}&newest=${date}`, 20000),
    icuCached(`/activities?oldest=${from8}&newest=${date}`, 25000),
    icuCached('', 15000),
  ]);

  const rows = Array.isArray(wellness) ? wellness.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))) : [];
  const today = rows.find((x) => x.id === date) || null;
  const from7 = shift(date, -6);
  const week = rows.filter((x) => x.id >= from7 && x.id <= date);

  const avg = (k) => {
    const vs = week.map((x) => num(x[k])).filter((v) => v != null);
    if (!vs.length) return null;
    return vs.reduce((a, b) => a + b, 0) / vs.length;
  };

  const out = ['Intervals.icu 数据（训练与体能；睡眠评分、HRV、CTL/ATL 等来自这里）：'];

  // 今日核心
  if (today) {
    const bits = [];
    const ctl = num(today.ctl), atl = num(today.atl);
    if (num(today.sleepSecs) != null) bits.push(`睡眠 ${hhmm(num(today.sleepSecs))}`);
    if (num(today.sleepScore) != null) bits.push(`睡眠评分 ${Math.round(num(today.sleepScore))}`);
    if (num(today.sleepQuality) != null) bits.push(`睡眠质量 ${num(today.sleepQuality)}/5`);
    if (num(today.hrv) != null) bits.push(`HRV ${r1(num(today.hrv))} ms`);
    if (num(today.restingHR) != null) bits.push(`静息心率 ${Math.round(num(today.restingHR))} bpm`);
    if (num(today.spO2) != null) bits.push(`血氧 ${r1(num(today.spO2))}%`);
    if (num(today.steps) != null) bits.push(`步数 ${Math.round(num(today.steps))}`);
    if (ctl != null) bits.push(`CTL 体能 ${r1(ctl)}`);
    if (atl != null) bits.push(`ATL 疲劳 ${r1(atl)}`);
    if (ctl != null && atl != null) bits.push(`TSB 状态 ${r1(ctl - atl)}`);
    if (num(today.rampRate) != null) bits.push(`Ramp ${r1(num(today.rampRate))}`);
    if (num(today.vo2max) != null) bits.push(`VO2max ${r1(num(today.vo2max))}`);
    if (num(today.weight) != null) bits.push(`体重 ${r1(num(today.weight))} kg`);
    if (num(today.bodyFat) != null) bits.push(`体脂率 ${r1(num(today.bodyFat))}%`);
    if (num(today.readiness) != null) bits.push(`准备度 ${Math.round(num(today.readiness))}`);
    if (bits.length) out.push('- 今日：' + bits.join('；'));
  }

  // 近 7 日均值
  const avgBits = [];
  const aSleep = avg('sleepSecs'), aScore = avg('sleepScore'), aHrv = avg('hrv'), aRhr = avg('restingHR'), aSteps = avg('steps');
  if (aSleep != null) avgBits.push(`睡眠 ${hhmm(aSleep)}`);
  if (aScore != null) avgBits.push(`睡眠评分 ${Math.round(aScore)}`);
  if (aHrv != null) avgBits.push(`HRV ${r1(aHrv)} ms`);
  if (aRhr != null) avgBits.push(`静息心率 ${r1(aRhr)} bpm`);
  if (aSteps != null) avgBits.push(`步数 ${Math.round(aSteps)}`);
  if (avgBits.length) out.push(`- 近 7 天均值：${avgBits.join('，')}`);

  // 体能曲线（近 14 天，抽样最多 6 行）
  const curve = rows.filter((x) => num(x.ctl) != null || num(x.atl) != null);
  if (curve.length) {
    const step = Math.max(1, Math.ceil(curve.length / 6));
    const picked = curve.filter((_, i) => i % step === 0 || i === curve.length - 1);
    out.push('体能曲线（Intervals.icu，日期 | CTL 体能 | ATL 疲劳 | TSB 状态）：');
    for (const x of picked) {
      const ctl = num(x.ctl), atl = num(x.atl);
      out.push([x.id, ctl != null ? r1(ctl) : '—', atl != null ? r1(atl) : '—', ctl != null && atl != null ? r1(ctl - atl) : '—'].join(' | '));
    }
  }

  // 训练记录（近 8 日）
  const acts = (Array.isArray(activities) ? activities : [])
    .slice()
    .sort((a, b) => String(b.start_date_local || '').localeCompare(String(a.start_date_local || '')));
  if (acts.length) {
    out.push('训练记录（Intervals.icu，近 8 日；日期 | 项目 | 时长 | 平均心率 | 负荷 | 强度系数）：');
    for (const a of acts) {
      const day = String(a.start_date_local || '').slice(0, 10);
      const dur = num(a.moving_time);
      out.push([
        day,
        `${typeCn(a.type)}${a.name ? '（' + String(a.name).slice(0, 20) + '）' : ''}`,
        dur != null ? `${Math.round(dur / 60)} 分钟` : '—',
        num(a.average_heartrate) != null ? `${Math.round(num(a.average_heartrate))} bpm` : '—',
        num(a.icu_training_load) != null ? String(Math.round(num(a.icu_training_load))) : '—',
        intensityPct(a.icu_intensity) != null ? `${intensityPct(a.icu_intensity)}%` : '—',
      ].join(' | '));
    }
  } else {
    out.push('- 近 8 日没有任何训练记录');
  }

  // 运动阈值
  const ride = (profile?.sportSettings || []).find((s) => /Ride/.test(String(s.types || '')));
  const anyHr = (profile?.sportSettings || []).find((s) => num(s.lthr) != null);
  const th = [];
  if (num(ride?.ftp) != null) th.push(`骑行 FTP ${Math.round(num(ride.ftp))} W`);
  if (num(anyHr?.lthr) != null) th.push(`阈值心率 ${Math.round(num(anyHr.lthr))} bpm`);
  if (num(profile?.weight) != null) th.push(`体重 ${r1(num(profile.weight))} kg`);
  if (th.length) out.push('- 阈值设置：' + th.join('，'));

  return out.join('\n');
}

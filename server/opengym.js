// openGym 接入：密码登录拿 gymsid cookie（服务端有效期 90 天），
// 从 /api/data 读力量训练记录（动作、组数、重量、次数）与体重记录。
import fs from 'node:fs';
import path from 'node:path';
import { getSetting, setSetting, DATA_DIR } from './db.js';

const EX_CACHE = path.join(DATA_DIR, 'opengym-exercises.json');
const COOKIE_TTL = 80 * 24 * 3600 * 1000; // cookie 90 天，提前 10 天重新登录

export function opengymConfig() {
  return {
    baseUrl: String(getSetting('opengym_base') || process.env.OPENGYM_BASE || '').trim().replace(/\/+$/, ''),
    name: String(getSetting('opengym_name') || '').trim(),
    password: String(getSetting('opengym_password') || ''),
  };
}

export function opengymReady() {
  const c = opengymConfig();
  return Boolean(c.baseUrl && c.name && c.password);
}

export function clearOpengymCache() {
  exMap = null;
}

const shift = (date, days) => {
  const d = new Date(date + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r1 = (v) => Math.round(Number(v) * 10) / 10;

// ---------- 动作英文名转中文（openGym 动作库只有英文名） ----------
const WORD_ZH = {
  'dumbbell goblet squat': '哑铃高脚杯深蹲',
  'goblet squat': '高脚杯深蹲',
  'contralateral forward lunge': '对侧前弓步',
  'bulgarian split squat': '保加利亚分腿蹲',
  'romanian deadlift': '罗马尼亚硬拉',
  'stiff leg deadlift': '直腿硬拉',
  'single leg deadlift': '单腿硬拉',
  'bench press': '卧推',
  'chest press': '推胸',
  'shoulder press': '肩推',
  'overhead press': '过头推举',
  'arnold press': '阿诺德推举',
  'alternate side press': '交替侧推',
  'side press': '侧推',
  'lateral raise': '侧平举',
  'front raise': '前平举',
  'rear deltoid raise': '后束平举',
  'leg press': '腿举',
  'leg curl': '腿弯举',
  'leg extension': '腿屈伸',
  'calf raise': '提踵',
  'hip thrust': '臀推',
  'glute bridge': '臀桥',
  'pull up': '引体向上',
  'pull ups': '引体向上',
  'pull-ups': '引体向上',
  'pull-up': '引体向上',
  'chin up': '反握引体向上',
  'bench pull-ups': '长凳引体向上',
  'chest tap push-up': '胸触地俯卧撑',
  'chest tap': '触胸',
  'close-grip': '窄距',
  'narrow grip': '窄距',
  'alternate': '交替',
  'finger curl': '手指弯举',
  'finger curls': '手指弯举',
  'butt-ups': '臀桥起',
  'butt ups': '臀桥起',
  'sit-up': '仰卧起坐',
  'sit up': '仰卧起坐',
  'push-ups': '俯卧撑',
  'push ups': '俯卧撑',
  'lat pulldown': '高位下拉',
  'pull-down': '下拉',
  'pulldown': '下拉',
  'seated row': '坐姿划船',
  'bent over row': '俯身划船',
  'biceps curl': '二头弯举',
  'concentration curl': '集中弯举',
  'hammer curl': '锤式弯举',
  'triceps extension': '三头伸展',
  'push-up': '俯卧撑',
  'pushup': '俯卧撑',
  'reverse crunch': '反向卷腹',
  'crunch': '卷腹',
  'plank': '平板支撑',
  'deadlift': '硬拉',
  'lunge': '弓步',
  'squat': '深蹲',
  'press': '推举',
  'raise': '平举',
  'flye': '飞鸟',
  'fly': '飞鸟',
  'row': '划船',
  'curl': '弯举',
  'extension': '伸展',
  'dip': '臂屈伸',
  'dumbbell': '哑铃',
  'barbell': '杠铃',
  'kettlebell': '壶铃',
  'cable': '绳索',
  'machine': '器械',
  'smith': '史密斯',
  'band': '弹力带',
  'body weight': '自重',
  'bodyweight': '自重',
};

function zhName(en) {
  let s = String(en || '').trim();
  if (!s) return '';
  const keys = Object.keys(WORD_ZH).sort((a, b) => b.length - a.length);
  const used = [];
  for (const k of keys) {
    const re = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    if (!re.test(s)) continue;
    s = s.replace(re, `\u0000${used.length}\u0000`);
    used.push(WORD_ZH[k]);
  }
  // 占位符两侧的空格去掉，避免出现「哑铃 深蹲」这种断开的名字
  s = s.replace(/\s*\u0000/g, '\u0000').replace(/\u0000\s*/g, '\u0000');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => used[+i]).replace(/\s+/g, ' ').replace(/\s*\(\s*(?:male|female)\s*\)/gi, '').trim();
}

// ---------- 动作 ID → 英文名（首次从 openGym 前端 bundle 解析后缓存到磁盘） ----------
let exMap = null;

function loadExMap() {
  if (exMap) return exMap;
  try {
    if (fs.existsSync(EX_CACHE)) exMap = JSON.parse(fs.readFileSync(EX_CACHE, 'utf8')) || {};
  } catch { /* 忽略 */ }
  if (!exMap) exMap = {};
  return exMap;
}

async function ensureExMap(cfg, ids) {
  const m = loadExMap();
  const missing = ids.filter((id) => id && !m[id]);
  if (!missing.length) return m;
  try {
    const idxR = await fetch(cfg.baseUrl + '/', { signal: AbortSignal.timeout(12000) });
    const idx = await idxR.text();
    const assets = [...new Set([...idx.matchAll(/assets\/[A-Za-z0-9_.-]+\.js/g)].map((x) => x[0]))];
    for (const a of assets) {
      const r = await fetch(`${cfg.baseUrl}/${a}`, { signal: AbortSignal.timeout(25000) });
      if (!r.ok) continue;
      const js = await r.text();
      if (!/id:`\d{3,5}`,n:`/.test(js)) continue; // 不是动作库
      for (const mm of js.matchAll(/\{id:`(\d{3,5})`,n:`([^`]+)`/g)) m[mm[1]] = mm[2];
      break;
    }
    if (Object.keys(m).length) {
      try { fs.writeFileSync(EX_CACHE, JSON.stringify(m)); } catch { /* 忽略 */ }
    }
  } catch { /* 拿不到就用 ID 兜底 */ }
  return m;
}

// ---------- 登录与取数 ----------
async function login(cfg) {
  let r;
  try {
    r = await fetch(cfg.baseUrl + '/api/login/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cfg.name, password: cfg.password }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    const code = String(e.cause?.code || e.name || '');
    if (code === 'TimeoutError' || code === 'AbortError') throw new Error('连接 openGym 超时');
    throw new Error(`无法连接 openGym（${code || e.message}）：${cfg.baseUrl}`);
  }
  const text = (await r.text().catch(() => '')).slice(0, 200);
  if (!r.ok) {
    if (r.status === 400 || r.status === 401) throw new Error('openGym 用户名或密码不正确');
    throw new Error(`openGym 登录失败 ${r.status}${text ? '：' + text : ''}`);
  }
  const raw = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  const cookie = raw.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');
  if (!cookie) throw new Error('openGym 登录成功但没拿到会话，可能是版本不支持');
  setSetting('opengym_cookie', cookie);
  setSetting('opengym_cookie_at', String(Date.now()));
  return cookie;
}

async function getCookie(cfg, force = false) {
  if (!force) {
    const c = getSetting('opengym_cookie');
    const at = Number(getSetting('opengym_cookie_at') || 0);
    if (c && at && Date.now() - at < COOKIE_TTL) return c;
  }
  return login(cfg);
}

async function fetchData(cfg) {
  let cookie = await getCookie(cfg);
  let r = await fetch(cfg.baseUrl + '/api/data', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(25000) });
  if (r.status === 401 || r.status === 403) {
    cookie = await getCookie(cfg, true);
    r = await fetch(cfg.baseUrl + '/api/data', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(25000) });
  }
  if (!r.ok) throw new Error(`openGym 读取数据失败（HTTP ${r.status}）`);
  const j = await r.json();
  return j.state || j || {};
}

export async function opengymTest() {
  const cfg = opengymConfig();
  if (!cfg.baseUrl) throw new Error('请先填写 openGym 地址');
  if (!cfg.name || !cfg.password) throw new Error('请先填写 openGym 用户名和密码');
  const st = await fetchData(cfg);
  const workouts = Array.isArray(st.workouts) ? st.workouts : [];
  const bw = Array.isArray(st.bodyweight) ? st.bodyweight : [];
  return {
    workouts: workouts.length,
    lastWorkout: workouts.length ? String(workouts[workouts.length - 1].d || '') : '',
    bodyweightRecords: bw.length,
    lastWeight: bw.length ? num(bw[bw.length - 1].w) : null,
  };
}

// 把 openGym 训练明细整理成给 AI 的文字；未配置时返回空串
export async function opengymContext(date) {
  const cfg = opengymConfig();
  if (!opengymReady()) return '';

  const st = await fetchData(cfg);
  const workouts = (Array.isArray(st.workouts) ? st.workouts : [])
    .filter((w) => w && typeof w.d === 'string')
    .slice()
    .sort((a, b) => String(a.d).localeCompare(String(b.d)));

  const from = shift(date, -9);
  const recent = workouts.filter((w) => w.d >= from && w.d <= date);

  // 先把所有动作 ID 换成名称
  const ids = new Set();
  for (const w of recent) for (const e of (w.entries || [])) if (e && e.id) ids.add(String(e.id));
  const names = await ensureExMap(cfg, [...ids]);

  const out = ['OpenGym 训练数据（力量训练明细；具体动作、组数、重量、次数来自这里）：'];

  if (!recent.length) {
    out.push('- 近 10 日 openGym 没有训练记录');
  } else {
    out.push('近 10 日训练（日期 | 训练名 | 时长 | 动作数 | 总容量）：');
    for (const w of [...recent].reverse()) {
      const dur = num(w.start) != null && num(w.end) != null ? Math.round((w.end - w.start) / 60000) : null;
      const vol = num(w.vol);
      out.push([
        w.d,
        String(w.name || '训练').slice(0, 24),
        dur != null ? `${dur} 分钟` : '—',
        String((w.entries || []).length),
        vol != null ? `${Math.round(vol)} kg` : '—',
      ].join(' | '));
    }
    // 最近 3 次训练的动作明细
    for (const w of [...recent].reverse().slice(0, 3)) {
      const parts = [];
      for (const e of (w.entries || [])) {
        const done = (e.sets || []).filter((s) => s && s.done !== false);
        if (!done.length) continue;
        const en = names[String(e.id)] || '';
        const nm = zhName(en) || `动作 ${e.id}`;
        const reps = done.map((s) => num(s.r)).filter((v) => v != null);
        const ws = done.map((s) => num(s.w)).filter((v) => v != null && v > 0);
        const repsTxt = reps.length ? (new Set(reps).size === 1 ? `${reps[0]} 次` : `${Math.min(...reps)}–${Math.max(...reps)} 次`) : '';
        const wTxt = ws.length ? ` @ ${r1(Math.max(...ws))} kg` : '';
        const side = done.some((s) => s.sides) ? '（每侧）' : '';
        parts.push(`${nm} ${done.length} 组 × ${repsTxt}${side}${wTxt}`);
      }
      if (parts.length) out.push(`- ${w.d} ${String(w.name || '训练').slice(0, 20)} 动作明细：${parts.join('；')}`);
    }
  }

  // 体重记录（openGym 也会存，可能来自体脂秤）
  const bw = (Array.isArray(st.bodyweight) ? st.bodyweight : [])
    .filter((x) => x && typeof x.d === 'string' && num(x.w) != null)
    .sort((a, b) => String(a.d).localeCompare(String(b.d)));
  if (bw.length) {
    const last3 = bw.slice(-3).map((x) => `${x.d} ${r1(x.w)} kg`);
    out.push(`- openGym 体重记录（最近 3 条）：${last3.join('，')}`);
  }

  return out.join('\n');
}

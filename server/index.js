import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, UPLOAD_DIR, DATA_DIR, getSetting, setSetting } from './db.js';
import { createUser, verifyUser, createSession, sessionUser, dropSession, tokenUser, newToken, hashPw } from './auth.js';
import { recognize, aiTest, listModels, aiChat, aiDailySummary } from './ai.js';
import { handleMcpHttp } from './mcp.js';
import { intervalsConfig, intervalsReady, intervalsTest, intervalsContext, clearIntervalsCache } from './intervals.js';
import { opengymConfig, opengymReady, opengymTest, clearOpengymCache } from './opengym.js';
import { trainingContext } from './training.js';
import { bootstrapMode, latestReleaseInfo, prepareUpdate, confirmIfTrying, lastFailure, scheduleSwitchExit, pruneSnapshots, pruneVersions } from './selfupdate.mjs';

function mcpAuthenticate(req) {
  const h = req.headers.authorization || '';
  let tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tok) tok = String(req.headers['x-api-key'] || '').trim();
  if (!tok) return null;
  return tokenUser(tok) || sessionUser(tok);
}

// 版本比较：a 比 b 新返回 1
function cmpVer(a, b) {
  const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
  if (String(b) === 'dev') return 1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

const PORT = Number(process.env.PORT || 8787);
const WEB_DIR = path.join(import.meta.dirname, '..', 'web', 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
};
const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];

function send(res, code, data, headers = {}) {
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(body);
}
function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
function auth(req) {
  let tok = '';
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) tok = h.slice(7).trim();
  if (!tok) { const m = (req.headers.cookie || '').match(/(?:^|; )sg_token=([0-9a-f]+)/); if (m) tok = m[1]; }
  if (!tok) return null;
  return sessionUser(tok) || tokenUser(tok);
}
const todayStr = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const validDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

function calcTargets(p) {
  const w = p.weight || 65, h = p.height || 170, a = p.age || 30;
  const bmr = 10 * w + 6.25 * h - 5 * a + (p.sex === 'female' ? -161 : 5);
  let kcal = Math.round(bmr * (p.activity || 1.4));
  kcal += p.goal === 'lose' ? -400 : p.goal === 'gain' ? 300 : 0;
  kcal = Math.max(1200, kcal);
  const protein = Math.round(w * 1.6);
  const fat = Math.round((kcal * 0.27) / 9);
  const carb = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcal_target: kcal, protein_target: protein, fat_target: fat, carb_target: carb };
}

function totalsOf(userId, date) {
  const r = db.prepare(`select coalesce(sum(kcal),0) kcal, coalesce(sum(protein),0) protein,
    coalesce(sum(fat),0) fat, coalesce(sum(carb),0) carb, coalesce(sum(fiber),0) fiber, coalesce(sum(na),0) na
    from entries where user_id=? and date=?`).get(userId, date);
  return { kcal: Math.round(r.kcal), protein: Math.round(r.protein * 10) / 10, fat: Math.round(r.fat * 10) / 10, carb: Math.round(r.carb * 10) / 10, fiber: Math.round(r.fiber * 10) / 10, na: Math.round(r.na) };
}

// ---------- Health Connect 数据整理成给 AI 的文字 ----------
function parseExtra(s) { try { return s ? JSON.parse(s) : null; } catch { return null; } }
const fmtMin = (v) => `${Math.floor(v / 60)} 小时 ${Math.round(v % 60)} 分钟`;
const r1 = (v) => Math.round(Number(v) * 10) / 10;
const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const weekdayOf = (d) => { try { return WEEK_CN[new Date(d + 'T00:00:00').getDay()] || ''; } catch { return ''; } };

// 运动类型：Health Connect 里以 "[力量训练, 跑步]" 这种字符串存在 extra.types
function parseTypes(extra) {
  const t = (extra || {}).types;
  if (Array.isArray(t)) return t.filter(Boolean).join('、');
  if (typeof t !== 'string') return '';
  const s = t.replace(/^\s*\[|\]\s*$/g, '').trim();
  if (!s) return '';
  return s.split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean).join('、');
}

function healthContext(uid, date) {
  const rows = db.prepare('select metric,val,extra from health_series where user_id=? and date=?').all(uid, date);
  if (!rows.length) return [];
  const m = new Map(rows.map((r) => [r.metric, r]));
  const has = (k) => m.has(k) && m.get(k).val != null;
  const out = ['健康数据（来自手机 Health Connect）：'];
  const parts = [];
  if (has('sleep_min')) {
    const e = parseExtra(m.get('sleep_min').extra) || {};
    let s = `睡眠 ${fmtMin(m.get('sleep_min').val)}`;
    const seg = [['deep', '深睡'], ['light', '浅睡'], ['rem', 'REM'], ['awake', '清醒']].filter(([k]) => e[k] != null).map(([k, t]) => `${t} ${Math.round(e[k])} 分钟`);
    if (seg.length) s += `（${seg.join('、')}）`;
    parts.push(s);
  }
  if (has('resting_hr')) parts.push(`静息心率 ${r1(m.get('resting_hr').val)} 次/分`);
  if (has('hrv')) parts.push(`HRV ${r1(m.get('hrv').val)} ms`);
  if (has('hr')) {
    const e = parseExtra(m.get('hr').extra) || {};
    parts.push(`心率 平均 ${r1(m.get('hr').val)} 次/分${e.min != null ? `（最低 ${e.min}，最高 ${e.max}）` : ''}`);
  }
  if (has('spo2')) {
    const e = parseExtra(m.get('spo2').extra) || {};
    parts.push(`血氧 ${r1(m.get('spo2').val)}%${e.min != null ? `（最低 ${e.min}%）` : ''}`);
  }
  if (has('resp_rate')) parts.push(`呼吸频率 ${r1(m.get('resp_rate').val)} 次/分`);
  if (has('temp')) parts.push(`体温 ${r1(m.get('temp').val)} ℃`);
  if (has('skin_temp')) parts.push(`皮肤温度 ${r1(m.get('skin_temp').val)} ℃`);
  if (has('bp_sys') || has('bp_dia')) parts.push(`血压 ${has('bp_sys') ? Math.round(m.get('bp_sys').val) : '—'}/${has('bp_dia') ? Math.round(m.get('bp_dia').val) : '—'} mmHg`);
  if (parts.length) out.push('- ' + parts.join('；'));

  const comp = [];
  if (has('weight')) comp.push(`体重 ${r1(m.get('weight').val)} kg`);
  if (has('body_fat')) comp.push(`体脂率 ${r1(m.get('body_fat').val)}%`);
  if (has('lean_mass')) comp.push(`瘦体重 ${r1(m.get('lean_mass').val)} kg`);
  if (has('bone_mass')) comp.push(`骨量 ${r1(m.get('bone_mass').val)} kg`);
  if (has('body_water')) comp.push(`身体水分 ${r1(m.get('body_water').val)} kg`);
  if (has('bmr')) comp.push(`基础代谢 ${Math.round(m.get('bmr').val)} kcal`);
  if (has('height')) comp.push(`身高 ${r1(m.get('height').val)} cm`);
  if (comp.length) out.push('- 身体成分：' + comp.join('，'));

  const actParts = [];
  if (has('steps')) actParts.push(`步数 ${Math.round(m.get('steps').val)}`);
  if (has('active_kcal')) actParts.push(`活动消耗 ${Math.round(m.get('active_kcal').val)} kcal`);
  if (has('total_kcal')) actParts.push(`总消耗 ${Math.round(m.get('total_kcal').val)} kcal`);
  if (has('distance_km')) actParts.push(`距离 ${r1(m.get('distance_km').val)} km`);
  if (has('floors')) actParts.push(`爬楼 ${Math.round(m.get('floors').val)} 层`);
  if (has('exercise_min')) {
    const e = parseExtra(m.get('exercise_min').extra) || {};
    let t = '';
    try { const arr = typeof e.types === 'string' ? JSON.parse(e.types.replace(/^\[|\]$/g, '').split(',').map((x) => JSON.stringify(x.trim())).join(',')) : e.types; if (Array.isArray(arr) && arr.length) t = `（${arr.join('、')}）`; } catch {}
    actParts.push(`运动 ${Math.round(m.get('exercise_min').val)} 分钟${t}`);
  }
  if (has('vo2max')) actParts.push(`最大摄氧量 ${r1(m.get('vo2max').val)}`);
  if (actParts.length) out.push('- 活动：' + actParts.join('，'));

  // 最近 7 天含当天均值（date-6 到 date，共 7 天；让 AI 能看出高低）
  const av = db.prepare(`select metric, avg(val) a, count(*) n from health_series
    where user_id=? and date >= date(?, '-6 day') and date <= ? and val is not null group by metric`).all(uid, date, date);
  const am = new Map(av.map((x) => [x.metric, x]));
  const avgBits = [];
  if (am.get('sleep_min') && am.get('sleep_min').n >= 2) avgBits.push(`睡眠 ${(am.get('sleep_min').a / 60).toFixed(1)} 小时`);
  if (am.get('steps') && am.get('steps').n >= 2) avgBits.push(`步数 ${Math.round(am.get('steps').a)}`);
  if (am.get('hrv') && am.get('hrv').n >= 2) avgBits.push(`HRV ${r1(am.get('hrv').a)} ms`);
  if (am.get('resting_hr') && am.get('resting_hr').n >= 2) avgBits.push(`静息心率 ${r1(am.get('resting_hr').a)}`);
  if (avgBits.length) out.push(`- 近 7 天平均：${avgBits.join('，')}`);

  // 体重等身体成分不是每天都测：带上最近一次记录（含日期），便于看趋势
  const lastW = db.prepare(`select date, val from health_series where user_id=? and metric='weight' and date < ? order by date desc limit 1`).get(uid, date);
  const prevW = db.prepare(`select date, val from health_series where user_id=? and metric='weight' and date < ? order by date desc limit 2`).all(uid, date);
  if (lastW) out.push(`- 最近一次体重记录：${lastW.date}，${r1(lastW.val)} kg`);
  if (prevW.length === 2) out.push(`- 上一次体重：${prevW[1].date}，${r1(prevW[1].val)} kg`);

  // 近 7 天逐日明细（含今天），AI 可直接做成表格；缺的写「—」
  const from7 = db.prepare(`select date(?, '-6 day') d`).get(date).d;
  const daily = db.prepare(`select date, metric, val, extra from health_series
    where user_id=? and date >= ? and date <= ? order by date`).all(uid, from7, date);
  if (daily.length) {
    const byDate = new Map();
    for (const r of daily) {
      if (!byDate.has(r.date)) byDate.set(r.date, new Map());
      byDate.get(r.date).set(r.metric, r);
    }
    out.push('近 7 天逐日明细（含今天；「—」表示当天该项无数据；日期｜星期｜睡眠｜深睡｜REM｜静息心率｜HRV｜血氧｜步数｜运动）：');
    out.push('日期 | 星期 | 睡眠 | 深睡 | REM | 静息心率 | HRV | 血氧 | 步数 | 运动');
    const KEEP_METRICS = ['sleep_min', 'resting_hr', 'hrv', 'spo2', 'steps', 'exercise_min'];
    for (const [d, mm] of [...byDate.entries()].sort()) {
      const g = (k) => (mm.has(k) && mm.get(k).val != null ? mm.get(k).val : null);
      // 这一天这些指标全空就不输出该行（避免整行「—」的空行）
      if (!KEEP_METRICS.some((k) => g(k) != null)) continue;
      const sl = g('sleep_min');
      const se = sl != null ? (parseExtra(mm.get('sleep_min').extra) || {}) : {};
      const ex = g('exercise_min');
      out.push([
        d,
        weekdayOf(d),
        sl != null ? `${Math.floor(sl / 60)}h${String(Math.round(sl % 60)).padStart(2, '0')}m` : '—',
        se.deep != null ? `${Math.round(se.deep)} 分钟` : '—',
        se.rem != null ? `${Math.round(se.rem)} 分钟` : '—',
        g('resting_hr') != null ? String(r1(g('resting_hr'))) : '—',
        g('hrv') != null ? String(r1(g('hrv'))) : '—',
        g('spo2') != null ? `${r1(g('spo2'))}%` : '—',
        g('steps') != null ? String(Math.round(g('steps'))) : '—',
        ex != null ? `${Math.round(ex)} 分钟` : '—',
      ].join(' | '));
    }
  }

  return out;
}

// 把某天的饮食/目标 + Health Connect（权威）+ Intervals 独有字段 + 合并后的训练记录整理成给 AI 的上下文文本
async function dietContext(uid, date, opts = {}) {
  const p = db.prepare('select * from profile where user_id=?').get(uid) || {};
  const rows = db.prepare('select meal,name,amount,unit,kcal,protein,fat,carb from entries where user_id=? and date=? order by id').all(uid, date);
  const t = totalsOf(uid, date);
  const w = db.prepare('select kg, body_fat from weights where user_id=? and date=?').get(uid, date);
  const act = db.prepare('select steps, active_kcal from activity where user_id=? and date=?').get(uid, date);
  const sum = db.prepare('select title,content from summaries where user_id=? and date=? order by id desc limit 1').get(uid, date);
  const label = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };

  // 当天 Health Connect 已有的指标（去重依据：HC 有的指标，其它来源不再重复提供）
  const hcToday = new Set(db.prepare('select metric from health_series where user_id=? and date=? and val is not null').all(uid, date).map((r) => r.metric));
  const hcAvg = new Set();
  for (const r of db.prepare(`select metric, count(*) n from health_series
    where user_id=? and date >= date(?, '-6 day') and date <= ? and val is not null group by metric`).all(uid, date, date)) {
    if (r.n >= 2) hcAvg.add(r.metric);
  }

  const lines = [`日期：${date}`];
  if (p.height || p.weight) {
    lines.push(`用户：${p.sex === 'female' ? '女' : '男'}，${p.age || '?'} 岁，身高 ${p.height || '?'} cm，体重 ${p.weight || '?'} kg，目标：${p.goal === 'lose' ? '减脂' : p.goal === 'gain' ? '增肌' : '保持'}`);
  }
  lines.push(`每日目标：热量 ${p.kcal_target || '未设置'} kcal，蛋白质 ${p.protein_target || '未设置'} g，碳水 ${p.carb_target || '未设置'} g，脂肪 ${p.fat_target || '未设置'} g`);
  // 体重/步数/活动消耗：HC 有就以 HC 为准（见下方健康数据），只有 HC 没有时才用旧表兜底
  const lw = [];
  if (w && !hcToday.has('weight')) lw.push(`${w.kg} kg`);
  if (w && w.body_fat && !hcToday.has('body_fat')) lw.push(`体脂 ${w.body_fat}%`);
  if (lw.length) lines.push(`当天体重（旧记录）：${lw.join('，')}`);
  const la = [];
  if (act && act.steps != null && !hcToday.has('steps')) la.push(`步数 ${act.steps}`);
  if (act && act.active_kcal != null && !hcToday.has('active_kcal')) la.push(`活动消耗 ${act.active_kcal} kcal`);
  if (la.length) lines.push(`活动（旧记录）：${la.join('，')}`);
  lines.push(`已摄入：热量 ${t.kcal} kcal，蛋白质 ${t.protein} g，碳水 ${t.carb} g，脂肪 ${t.fat} g`);
  if (p.kcal_target) lines.push(`剩余可吃：${Math.round(p.kcal_target + (act?.active_kcal || 0) - t.kcal)} kcal（含活动消耗补偿）`);
  if (!rows.length) {
    lines.push('饮食记录：这一天还没有记录任何食物');
  } else {
    lines.push('饮食记录：');
    for (const e of rows) {
      lines.push(`- ${label[e.meal] || e.meal}：${e.name}${e.amount ? ` ${e.amount}${e.unit || 'g'}` : ''}，${Math.round(e.kcal || 0)} kcal（蛋白 ${e.protein || 0}g / 碳水 ${e.carb || 0}g / 脂肪 ${e.fat || 0}g）`);
    }
  }
  const hc = healthContext(uid, date);
  if (hc.length) lines.push(...hc);

  // Intervals.icu：只补 Health Connect 没有的字段（睡眠评分、CTL/ATL/TSB、Ramp、准备度、FTP 等）；
  // 与 HC 重合的指标（睡眠时长/HRV/静息心率/血氧/步数/体重/体脂/VO2max）仅在 HC 当天没有数据时才回退到 Intervals
  if (intervalsReady()) {
    try {
      const ic = await intervalsContext(date, { today: hcToday, avg: hcAvg });
      if (ic) lines.push(ic);
    } catch (e) {
      lines.push(`Intervals.icu 数据获取失败（不影响其它部分）：${String(e.message || e)}`);
    }
  }

  // 训练记录：Intervals 训练统计 + OpenGym 动作明细合并去重（同一天同一场力量训练只列一行）
  if (intervalsReady() || opengymReady()) {
    try {
      const tc = await trainingContext(date);
      if (tc) lines.push(tc);
    } catch (e) {
      lines.push(`训练数据获取失败（不影响其它部分）：${String(e.message || e)}`);
    }
  }

  // 生成总结时不再带入当天旧总结，避免模型抄上一版的数字；AI 对话时仍保留供上下文参考
  if (sum && opts.includeSummary !== false) lines.push(`当天已有总结（${sum.title || '饮食总结'}）：\n${String(sum.content).slice(0, 3000)}`);
  return lines.join('\n');
}

// ---------- 后台生成总结任务 ----------
// 点击「生成」只发起任务并立刻返回；AI 生成在服务端继续，离开页面 / 退出 App 不影响。
// 同一用户同一天只保留最近一个任务，正在跑时重复点复用该任务，不会重复调用 AI。
const summaryJobs = new Map(); // `${userId}|${date}` → job
let summaryJobSeq = 0;

function summaryJobPublic(j) {
  if (!j) return null;
  return {
    id: j.id, date: j.date, status: j.status,
    startedAt: j.startedAt, finishedAt: j.finishedAt || null,
    error: j.error || '', summaryId: j.summaryId || null,
  };
}

function saveDailySummary(uid, date, content) {
  const title = `${date.slice(5)} 饮食总结`;
  const exist = db.prepare("select id from summaries where user_id=? and date=? and category='饮食总结' order by id desc limit 1").get(uid, date);
  let id;
  if (exist) {
    db.prepare("update summaries set title=?, content=?, source='ai' where id=?").run(title, content, exist.id);
    id = exist.id;
  } else {
    const r = db.prepare("insert into summaries(user_id,date,title,content,source,category) values(?,?,?,?,'ai','饮食总结')")
      .run(uid, date, title, content);
    id = Number(r.lastInsertRowid);
  }
  syncSummaryFile(uid, date);
  return { id, title };
}

function startSummaryJob(uid, date) {
  const key = `${uid}|${date}`;
  const old = summaryJobs.get(key);
  if (old && old.status === 'running') return old; // 正在生成：复用，不重复调用 AI
  const job = {
    id: ++summaryJobSeq, key, userId: uid, date, status: 'running',
    startedAt: Date.now(), finishedAt: null, error: '', summaryId: null,
    controller: new AbortController(), cancelRequested: false,
  };
  summaryJobs.set(key, job);
  (async () => {
    try {
      const context = await dietContext(uid, date, { includeSummary: false });
      if (job.cancelRequested) return;
      const content = await aiDailySummary({ context, signal: job.controller.signal });
      if (job.cancelRequested || summaryJobs.get(key)?.id !== job.id) return;
      const r = saveDailySummary(uid, date, content);
      job.summaryId = r.id;
      job.status = 'done';
      job.finishedAt = Date.now();
    } catch (e) {
      if (job.cancelRequested) return;
      job.status = 'error';
      job.error = String(e.message || e || '生成失败');
      job.finishedAt = Date.now();
    }
  })();
  return job;
}

function cancelSummaryJob(uid, date) {
  const job = summaryJobs.get(`${uid}|${date}`);
  if (!job) return null;
  if (job.status === 'running') {
    job.cancelRequested = true;
    job.status = 'cancelled';
    job.finishedAt = Date.now();
    try { job.controller.abort(); } catch { /* 忽略 */ }
  }
  return job;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Api-Key, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return send(res, 204, '');
  try {
    if (p === '/mcp' || p === '/mcp/') return await handleMcpHttp(req, res, readBody, mcpAuthenticate);
    if (p.startsWith('/uploads/')) return serveFile(res, path.join(UPLOAD_DIR, path.basename(p)), true);
    if (!p.startsWith('/api/')) return serveStatic(res, p);
    return await api(req, res, p, u);
  } catch (e) {
    console.error(req.method, p, e.message);
    return send(res, e.message === 'body too large' ? 413 : 400, { error: e.message });
  }
});

async function api(req, res, p, u) {
  const M = req.method;
  const user = auth(req);
  const need = () => { if (!user) throw new Error('未登录'); return user; };

  // ---------- 账号 ----------
  if (p === '/api/config') {
    return send(res, 200, { registration_open: getSetting('registration_open') !== '0', version: (process.env.APP_VERSION || '').replace(/^v/, '') });
  }
  if (p === '/api/register' && M === 'POST') {
    const b = await readBody(req);
    if (getSetting('registration_open') === '0') throw new Error('实例已关闭注册，请联系管理员');
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,20}$/.test(b.username || '')) throw new Error('用户名 2-20 位');
    if ((b.password || '').length < 6) throw new Error('密码至少 6 位');
    if (db.prepare('select count(*) c from users where username=?').get(b.username).c) throw new Error('用户名已存在');
    const id = createUser(b.username, b.password);
    return send(res, 200, { token: createSession(id) });
  }
  if (p === '/api/login' && M === 'POST') {
    const b = await readBody(req);
    const x = verifyUser(b.username || '', b.password || '');
    if (!x) return send(res, 401, { error: '用户名或密码错误' });
    return send(res, 200, { token: createSession(x.id) });
  }
  if (p === '/api/logout' && M === 'POST') {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) dropSession(h.slice(7).trim());
    return send(res, 200, { ok: 1 });
  }
  if (p === '/api/me') {
    const x = need();
    return send(res, 200, { id: x.id, username: x.username, is_admin: !!x.is_admin, registration_open: getSetting('registration_open') !== '0' });
  }
  if (p === '/api/me/password' && M === 'PUT') {
    const x = need();
    const b = await readBody(req);
    if ((b.new_password || '').length < 6) throw new Error('新密码至少 6 位');
    const ok = verifyUser(x.username, b.old_password || '');
    if (!ok) throw new Error('原密码不正确');
    const salt = crypto.randomBytes(8).toString('hex');
    db.prepare('update users set pass_hash=?, salt=? where id=?').run(hashPw(b.new_password, salt), salt, x.id);
    // 改密码后让其它设备全部下线，仅保留当前会话
    const authh = req.headers.authorization || '';
    let curTok = '';
    if (authh.startsWith('Bearer ')) curTok = authh.slice(7).trim();
    else { const m = (req.headers.cookie || '').match(/(?:^|; )sg_token=([0-9a-f]+)/); if (m) curTok = m[1]; }
    db.prepare('delete from sessions where user_id=? and token != ?').run(x.id, curTok);
    return send(res, 200, { ok: 1 });
  }
  if (p === '/api/users' && M === 'GET') {
    need(); if (!user.is_admin) throw new Error('需要管理员');
    return send(res, 200, db.prepare('select id,username,is_admin,created_at from users').all());
  }
  if (p === '/api/users/openreg' && M === 'PUT') {
    need(); if (!user.is_admin) throw new Error('需要管理员');
    const b = await readBody(req);
    setSetting('registration_open', b.open ? '1' : '0');
    return send(res, 200, { open: getSetting('registration_open') !== '0' });
  }

  // ---------- 档案 ----------
  if (p === '/api/profile') {
    const x = need();
    if (M === 'GET') return send(res, 200, db.prepare('select * from profile where user_id=?').get(x.id));
    if (M === 'PUT') {
      const b = await readBody(req);
      const cur = db.prepare('select * from profile where user_id=?').get(x.id);
      const merged = { ...cur, sex: b.sex ?? cur.sex, age: n(b.age) ?? cur.age, height: n(b.height) ?? cur.height, weight: n(b.weight) ?? cur.weight, goal: b.goal ?? cur.goal, activity: n(b.activity) ?? cur.activity };
      let t = { kcal_target: n(b.kcal_target) ?? cur.kcal_target, protein_target: n(b.protein_target) ?? cur.protein_target, fat_target: n(b.fat_target) ?? cur.fat_target, carb_target: n(b.carb_target) ?? cur.carb_target };
      if (b.recalc) t = calcTargets(merged);
      db.prepare(`update profile set sex=?,age=?,height=?,weight=?,goal=?,activity=?,kcal_target=?,protein_target=?,fat_target=?,carb_target=? where user_id=?`)
        .run(merged.sex, merged.age, merged.height, merged.weight, merged.goal, merged.activity, t.kcal_target, t.protein_target, t.fat_target, t.carb_target, x.id);
      if (b.weight && n(b.weight) !== cur.weight) db.prepare(`insert into weights(user_id,date,kg,source) values(?,?,?,'manual') on conflict(user_id,date) do update set kg=excluded.kg, updated_at=datetime('now')`).run(x.id, todayStr(), n(b.weight));
      return send(res, 200, db.prepare('select * from profile where user_id=?').get(x.id));
    }
  }

  // ---------- 记录 ----------
  if (p === '/api/day') {
    const x = need();
    const date = validDate(u.searchParams.get('date')) ? u.searchParams.get('date') : todayStr();
    const entries = db.prepare('select * from entries where user_id=? and date=? order by id').all(x.id, date);
    const profile = db.prepare('select * from profile where user_id=?').get(x.id);
    const w = db.prepare('select * from weights where user_id=? and date=?').get(x.id, date);
    const summary = db.prepare("select id,title,category,created_at from summaries where user_id=? and date=? and category in ('饮食总结','每日总结','饮食') order by id desc limit 1").get(x.id, date);
    const activity = db.prepare('select * from activity where user_id=? and date=?').get(x.id, date) || null;
    return send(res, 200, { date, entries, totals: totalsOf(x.id, date), profile, weight: w || null, summary: summary || null, activity });
  }
  if (p === '/api/entries' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const date = validDate(b.date) ? b.date : todayStr();
    if (!b.name) throw new Error('食物名不能为空');
    const meal = MEALS.includes(b.meal) ? b.meal : 'snack';
    const r = db.prepare(`insert into entries(user_id,date,meal,name,amount,unit,kcal,protein,fat,carb,fiber,na,source,photo)
      values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(x.id, date, meal, String(b.name).slice(0, 60), n(b.amount), b.unit || 'g',
      n(b.kcal) || 0, n(b.protein), n(b.fat), n(b.carb), n(b.fiber), n(b.na), b.source || 'manual', b.photo || null);
    db.prepare(`insert into personal_foods(user_id,name,amount,unit,kcal,protein,fat,carb,fiber,na)
      values(?,?,?,?,?,?,?,?,?,?)
      on conflict(user_id,name,amount,unit) do update set times=times+1, last_at=datetime('now'),
      kcal=excluded.kcal, protein=excluded.protein, fat=excluded.fat, carb=excluded.carb, fiber=excluded.fiber, na=excluded.na`)
      .run(x.id, String(b.name).slice(0, 60), n(b.amount), b.unit || 'g', n(b.kcal) || 0, n(b.protein), n(b.fat), n(b.carb), n(b.fiber), n(b.na));
    return send(res, 200, { id: Number(r.lastInsertRowid) });
  }
  let m = p.match(/^\/api\/entries\/(\d+)$/);
  if (m) {
    const x = need();
    const e = db.prepare('select * from entries where id=? and user_id=?').get(+m[1], x.id);
    if (!e) throw new Error('记录不存在');
    if (M === 'PUT') {
      const b = await readBody(req);
      db.prepare(`update entries set meal=?,name=?,amount=?,unit=?,kcal=?,protein=?,fat=?,carb=?,fiber=?,na=? where id=?`)
        .run(MEALS.includes(b.meal) ? b.meal : e.meal, b.name ?? e.name, n(b.amount) ?? e.amount, b.unit ?? e.unit,
          n(b.kcal) ?? e.kcal, n(b.protein) ?? e.protein, n(b.fat) ?? e.fat, n(b.carb) ?? e.carb, n(b.fiber) ?? e.fiber, n(b.na) ?? e.na, e.id);
      return send(res, 200, { ok: 1 });
    }
    if (M === 'DELETE') { db.prepare('delete from entries where id=?').run(e.id); return send(res, 200, { ok: 1 }); }
  }

  // ---------- 食物库 ----------
  if (p === '/api/foods') {
    need();
    const q = (u.searchParams.get('q') || '').trim().slice(0, 30);
    if (!q) {
      const recent = db.prepare('select * from personal_foods where user_id=? order by last_at desc limit 12').all(user.id);
      return send(res, 200, { personal: recent, public: [] });
    }
    const like = `%${q}%`;
    const personal = db.prepare('select * from personal_foods where user_id=? and name like ? order by times desc limit 10').all(user.id, like);
    const pub = db.prepare('select name,cat,sub,kcal,protein,fat,carb,fiber,na from foods_public where name like ? order by length(name) limit 30').all(like);
    return send(res, 200, { personal, public: pub });
  }
  if (p === '/api/personal' && M === 'DELETE') {
    const x = need();
    const id = u.searchParams.get('id');
    db.prepare('delete from personal_foods where id=? and user_id=?').run(+id, x.id);
    return send(res, 200, { ok: 1 });
  }
  // 扫码：代理 Open Food Facts（ODbL），按条码查包装商品营养（每100g）
  if (p === '/api/barcode' && M === 'GET') {
    need();
    const code = (u.searchParams.get('code') || '').trim();
    if (!/^\d{6,14}$/.test(code)) throw new Error('条码格式不正确');
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json`, { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (j.status !== 1 || !j.product) return send(res, 404, { error: 'Open Food Facts 未收录该条码，可改用 AI 识别或手动录入' });
    const pr = j.product, nt = pr.nutriments || {};
    const kcal = nt['energy-kcal_100g'] ?? (nt.energy_value_100g ? nt.energy_value_100g / 4.184 : null);
    const g = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
    return send(res, 200, {
      name: String(pr.product_name_zh || pr.product_name_cn || pr.product_name || code).slice(0, 80),
      brand: String(pr.brands || '').slice(0, 40),
      kcal: kcal ? Math.round(kcal) : null,
      protein: g(nt.proteins_100g, 1), fat: g(nt.fat_100g, 1), carb: g(nt.carbohydrates_100g, 1),
      fiber: g(nt.fiber_100g, 1), na: nt.sodium_100g != null ? Math.round(nt.sodium_100g * 1000) : null,
    });
  }

  // ---------- AI ----------
  if (p === '/api/ai/recognize' && M === 'POST') {
    need();
    const b = await readBody(req);
    const items = await recognize({ text: b.text, image: b.image });
    return send(res, 200, { items });
  }
  if (p === '/api/ai/config') {
    const x = need();
    if (M === 'GET') {
      return send(res, 200, {
        baseUrl: getSetting('ai_base_url') || process.env.AI_BASE_URL || '',
        model: getSetting('ai_model') || process.env.AI_MODEL || '',
        visionModel: getSetting('ai_vision_model') || '',
        hasKey: Boolean(getSetting('ai_api_key') || process.env.AI_API_KEY),
        ready: Boolean((getSetting('ai_base_url') || process.env.AI_BASE_URL) && (getSetting('ai_api_key') || process.env.AI_API_KEY) && (getSetting('ai_model') || process.env.AI_MODEL)),
      });
    }
    if (M === 'PUT') {
      if (!x.is_admin) throw new Error('需要管理员');
      const b = await readBody(req);
      if (b.baseUrl !== undefined) setSetting('ai_base_url', String(b.baseUrl).trim());
      if (b.model !== undefined) setSetting('ai_model', String(b.model).trim());
      if (b.visionModel !== undefined) setSetting('ai_vision_model', String(b.visionModel).trim());
      if (b.apiKey) setSetting('ai_api_key', String(b.apiKey).trim());
      return send(res, 200, { ok: 1 });
    }
  }
  if (p === '/api/ai/test' && M === 'POST') {
    need(); if (!user.is_admin) throw new Error('需要管理员');
    const b = await readBody(req).catch(() => ({}));
    return send(res, 200, { reply: await aiTest(b || {}) });
  }
  // ---------- Intervals.icu 训练与体能 ----------
  if (p === '/api/intervals/config') {
    const x = need();
    if (M === 'GET') {
      const c = intervalsConfig();
      return send(res, 200, {
        athleteId: c.athleteId,
        hasKey: Boolean(c.apiKey),
        ready: intervalsReady(),
      });
    }
    if (M === 'PUT') {
      if (!x.is_admin) throw new Error('需要管理员');
      const b = await readBody(req);
      if (b.athleteId !== undefined) setSetting('intervals_athlete_id', String(b.athleteId).trim());
      if (b.apiKey) setSetting('intervals_api_key', String(b.apiKey).trim());
      clearIntervalsCache();
      return send(res, 200, { ok: 1 });
    }
  }
  if (p === '/api/intervals/test' && M === 'POST') {
    need(); if (!user.is_admin) throw new Error('需要管理员');
    return send(res, 200, { info: await intervalsTest() });
  }
  // ---------- OpenGym 力量训练 ----------
  if (p === '/api/opengym/config') {
    const x = need();
    if (M === 'GET') {
      const c = opengymConfig();
      return send(res, 200, {
        baseUrl: c.baseUrl || 'http://192.168.1.8:8095',
        name: c.name,
        hasPassword: Boolean(c.password),
        ready: opengymReady(),
      });
    }
    if (M === 'PUT') {
      if (!x.is_admin) throw new Error('需要管理员');
      const b = await readBody(req);
      if (b.baseUrl !== undefined) setSetting('opengym_base', String(b.baseUrl).trim());
      if (b.name !== undefined) setSetting('opengym_name', String(b.name).trim());
      if (b.password) setSetting('opengym_password', String(b.password));
      clearOpengymCache();
      return send(res, 200, { ok: 1 });
    }
  }
  if (p === '/api/opengym/test' && M === 'POST') {
    need(); if (!user.is_admin) throw new Error('需要管理员');
    return send(res, 200, { info: await opengymTest() });
  }
  if (p === '/api/ai/models' && M === 'POST') {
    need();
    const b = await readBody(req).catch(() => ({}));
    const models = await listModels({ baseUrl: b.baseUrl, apiKey: b.apiKey });
    return send(res, 200, { models, count: models.length });
  }
  // 与 AI 对话（自动带上当天饮食数据作为上下文）
  if (p === '/api/ai/chat' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const date = validDate(b.date) ? b.date : todayStr();
    const context = await dietContext(x.id, date);
    const reply = await aiChat({ messages: Array.isArray(b.messages) ? b.messages : [], context });
    return send(res, 200, { reply, date });
  }
  // ---- 后台生成总结：立刻返回任务；之后轮询 /api/ai/summary/job 看进度，可随时 cancel ----
  if (p === '/api/ai/summary/start' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const date = validDate(b.date) ? b.date : todayStr();
    return send(res, 200, { job: summaryJobPublic(startSummaryJob(x.id, date)) });
  }
  if (p === '/api/ai/summary/job' && M === 'GET') {
    const x = need();
    const qd = u.searchParams.get('date');
    const date = validDate(qd) ? qd : todayStr();
    return send(res, 200, { job: summaryJobPublic(summaryJobs.get(`${x.id}|${date}`)) });
  }
  if (p === '/api/ai/summary/cancel' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const date = validDate(b.date) ? b.date : todayStr();
    return send(res, 200, { job: summaryJobPublic(cancelSummaryJob(x.id, date)) });
  }
  // 让 AI 生成/重新生成某天的饮食总结（同步接口，保留给脚本/旧版客户端）
  if (p === '/api/ai/summary' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const date = validDate(b.date) ? b.date : todayStr();
    const context = await dietContext(x.id, date, { includeSummary: false });
    const content = await aiDailySummary({ context });
    const r = saveDailySummary(x.id, date, content);
    return send(res, 200, { id: r.id, date, title: r.title, content });
  }

  // ---------- 每日总结收件箱 ----------
  if (p === '/api/inbox/summary' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const date = validDate(b.date) ? b.date : todayStr();
    if (!b.content) throw new Error('content 不能为空');
    const title = String(b.title || '').trim() || defaultTitle(b.category);
    const cat = normalizeCat(b.category || b.type, title + ' ' + b.content);
    const r = db.prepare('insert into summaries(user_id,date,title,content,source,category) values(?,?,?,?,?,?)')
      .run(x.id, date, title.slice(0, 60), String(b.content).slice(0, 20000), b.source || 'external', cat);
    if (DIET_CATS.has(cat)) syncSummaryFile(x.id, date);
    return send(res, 200, { id: Number(r.lastInsertRowid), category: cat });
  }
  if (p === '/api/summaries') {
    const x = need();
    if (M === 'GET') {
      const days = Math.min(3650, Math.max(1, Number(u.searchParams.get('days') || 365)));
      const cat = (u.searchParams.get('category') || '').trim();
      const q = (u.searchParams.get('q') || '').trim();
      let sql = 'select id,date,title,substr(content,1,80) preview,source,category,created_at from summaries where user_id=? and date >= date(?,?)';
      const args = [x.id, todayStr(), `-${days} day`];
      if (cat && cat !== '全部') { sql += ' and category=?'; args.push(cat); }
      if (q) { sql += ' and (title like ? or content like ?)'; args.push(`%${q}%`, `%${q}%`); }
      sql += ' order by date desc, id desc';
      return send(res, 200, db.prepare(sql).all(...args));
    }
  }
  m = p.match(/^\/api\/summaries\/(\d+)$/);
  if (m) {
    const x = need();
    const s = db.prepare('select * from summaries where id=? and user_id=?').get(+m[1], x.id);
    if (!s) throw new Error('不存在');
    if (M === 'GET') return send(res, 200, s);
    if (M === 'PUT') {
      const b = await readBody(req);
      const cat = b.category ? normalizeCat(b.category, '') : s.category;
      const title = b.title !== undefined ? String(b.title).trim().slice(0, 60) : s.title;
      const content = b.content !== undefined ? String(b.content).slice(0, 20000) : s.content;
      const date = validDate(b.date) ? b.date : s.date;
      db.prepare('update summaries set category=?, title=?, content=?, date=? where id=?').run(cat, title, content, date, s.id);
      if (date !== s.date) syncSummaryFile(x.id, s.date);
      syncSummaryFile(x.id, date);
      return send(res, 200, { ok: 1, category: cat });
    }
    if (M === 'DELETE') {
      db.prepare('delete from summaries where id=?').run(s.id);
      syncSummaryFile(x.id, s.date);
      return send(res, 200, { ok: 1 });
    }
  }

  // ---------- 健康指标（Health Connect 全量指标，按指标+日期存） ----------
  if (p === '/api/health/sync' && M === 'POST') {
    const x = need();
    const b = await readBody(req);
    const items = Array.isArray(b.items) ? b.items.slice(0, 20000) : [];
    const up = db.prepare(`insert into health_series(user_id,metric,date,val,extra,updated_at) values(?,?,?,?,?,datetime('now'))
      on conflict(user_id,metric,date) do update set val=excluded.val, extra=excluded.extra, updated_at=datetime('now')`);
    let n = 0;
    db.exec('begin');
    try {
      for (const it of items) {
        if (!it || !it.metric || !validDate(it.date)) continue;
        const val = typeof it.val === 'number' && isFinite(it.val) ? it.val : null;
        const extra = it.extra !== undefined && it.extra !== null ? JSON.stringify(it.extra) : null;
        up.run(x.id, String(it.metric).slice(0, 40), it.date, val, extra);
        n++;
      }
      // 体重/体脂/步数/活动消耗同时同步到原有表，保证首页/趋势/预算照旧可用
      if (b.syncLegacy !== false) syncLegacyFromSeries(x.id);
      db.exec('commit');
    } catch (e) { db.exec('rollback'); throw e; }
    return send(res, 200, { ok: 1, saved: n });
  }
  if (p === '/api/health/series') {
    const x = need();
    const days = Math.min(1095, Math.max(1, Number(u.searchParams.get('days') || 90)));
    const mets = (u.searchParams.get('metrics') || '').split(',').map((s) => s.trim()).filter(Boolean);
    let sql = 'select metric,date,val,extra from health_series where user_id=? and date >= date(?,?)';
    const args = [x.id, todayStr(), `-${days} day`];
    if (mets.length) { sql += ` and metric in (${mets.map(() => '?').join(',')})`; args.push(...mets); }
    sql += ' order by date asc';
    const rows = db.prepare(sql).all(...args);
    const out = {};
    for (const r of rows) {
      if (!out[r.metric]) out[r.metric] = [];
      let extra = null;
      if (r.extra) { try { extra = JSON.parse(r.extra); } catch { extra = null; } }
      out[r.metric].push({ date: r.date, val: r.val, extra });
    }
    const updated = db.prepare('select max(updated_at) u from health_series where user_id=?').get(x.id).u;
    return send(res, 200, { series: out, updatedAt: updated });
  }

  // ---------- 个人访问令牌（长期有效，供 MCP / 脚本调用） ----------
  if (p === '/api/tokens') {
    const x = need();
    if (M === 'GET') return send(res, 200, db.prepare('select rowid as id, token, label, created_at from api_tokens where user_id=? order by rowid desc').all(x.id).map((t) => ({ id: t.id, label: t.label, token: t.token.slice(0, 6) + '…' + t.token.slice(-4), created_at: t.created_at })));
    if (M === 'POST') {
      const b = await readBody(req);
      const t = newToken();
      const label = String(b.label || '默认').slice(0, 30);
      const r = db.prepare('insert into api_tokens(token,user_id,label) values(?,?,?)').run(t, x.id, label);
      return send(res, 200, { id: Number(r.lastInsertRowid), token: t });
    }
  }
  m = p.match(/^\/api\/tokens\/(\d+)$/);
  if (m && M === 'DELETE') {
    const x = need();
    db.prepare('delete from api_tokens where rowid=? and user_id=?').run(+m[1], x.id);
    return send(res, 200, { ok: 1 });
  }

  // ---------- 体重 ----------
  if (p === '/api/weights') {
    const x = need();
    if (M === 'GET') {
      const days = Math.min(3650, Math.max(1, Number(u.searchParams.get('days') || 90)));
      return send(res, 200, db.prepare('select * from weights where user_id=? and date >= date(?,?) order by date').all(x.id, todayStr(), `-${days} day`));
    }
    if (M === 'POST') {
      const b = await readBody(req);
      const date = validDate(b.date) ? b.date : todayStr();
      db.prepare(`insert into weights(user_id,date,kg,body_fat,source,updated_at) values(?,?,?,?,?,datetime('now'))
        on conflict(user_id,date) do update set kg=excluded.kg, body_fat=excluded.body_fat, source=excluded.source, updated_at=datetime('now')`)
        .run(x.id, date, n(b.kg), n(b.body_fat), b.source || 'manual');
      return send(res, 200, { ok: 1 });
    }
  }

  // ---------- 活动（Health Connect：步数 / 活动消耗） ----------
  if (p === '/api/activity') {
    const x = need();
    if (M === 'GET') {
      const days = Math.min(3650, Math.max(1, Number(u.searchParams.get('days') || 30)));
      return send(res, 200, db.prepare('select * from activity where user_id=? and date >= date(?,?) order by date').all(x.id, todayStr(), `-${days} day`));
    }
    if (M === 'POST') {
      const b = await readBody(req);
      const date = validDate(b.date) ? b.date : todayStr();
      db.prepare(`insert into activity(user_id,date,steps,active_kcal,updated_at) values(?,?,?,?,datetime('now'))
        on conflict(user_id,date) do update set steps=coalesce(excluded.steps, activity.steps), active_kcal=coalesce(excluded.active_kcal, activity.active_kcal), updated_at=datetime('now')`)
        .run(x.id, date, n(b.steps), n(b.active_kcal));
      return send(res, 200, { ok: 1 });
    }
  }

  // ---------- 系统自更新（包级下载 + 进程内换版本，不依赖 docker.sock） ----------
  if (p === '/api/system/info') {
    need();
    const can = bootstrapMode();
    return send(res, 200, {
      version: (process.env.APP_VERSION || 'dev').replace(/^v/, ''),
      mode: can ? 'self' : 'container',
      docker: false,
      canSelfUpdate: can,
      lastError: lastFailure(),
    });
  }
  if (p === '/api/system/check' && M === 'POST') {
    need();
    let info = null;
    try { info = await latestReleaseInfo(); }
    catch (e) { return send(res, 200, { error: String(e.message || e) }); }
    const latest = (info.version || info.tag || '').replace(/^v/, '');
    const cur = (process.env.APP_VERSION || 'dev').replace(/^v/, '');
    return send(res, 200, {
      current: cur,
      latest,
      hasUpdate: cmpVer(latest, cur) > 0,
      canSelfUpdate: bootstrapMode(),
      via: info.via || '',
    });
  }
  if (p === '/api/system/update' && M === 'POST') {
    const x = need();
    if (!x.is_admin) throw new Error('需要管理员');
    const b = await readBody(req).catch(() => ({}));
    const r = await prepareUpdate(b && b.version);
    send(res, 200, { ok: 1, target: r.target, message: `已准备 v${r.target}，正在切换并重启服务（约几秒）` });
    scheduleSwitchExit(server);
    return;
  }

  // ---------- 统计 / 导出 ----------
  if (p === '/api/stats') {
    const x = need();
    const from = u.searchParams.get('from') || todayStr(), to = u.searchParams.get('to') || todayStr();
    const rows = db.prepare(`select date, sum(kcal) kcal, sum(protein) protein, sum(fat) fat, sum(carb) carb
      from entries where user_id=? and date between ? and ? group by date order by date`).all(x.id, from, to);
    const ws = db.prepare('select date, kg from weights where user_id=? and date between ? and ? order by date').all(x.id, from, to);
    return send(res, 200, { days: rows, weights: ws });
  }
  if (p === '/api/export/day') {
    const x = need();
    const date = validDate(u.searchParams.get('date')) ? u.searchParams.get('date') : todayStr();
    return send(res, 200, {
      date,
      profile: db.prepare('select * from profile where user_id=?').get(x.id),
      weight: db.prepare('select * from weights where user_id=? and date=?').get(x.id, date) || null,
      entries: db.prepare('select meal,name,amount,unit,kcal,protein,fat,carb,fiber,na from entries where user_id=? and date=?').all(x.id, date),
      totals: totalsOf(x.id, date),
    });
  }

  // ---------- 照片 ----------
  if (p === '/api/photos' && M === 'POST') {
    need();
    const b = await readBody(req);
    const m2 = /^data:image\/(jpeg|png|webp);base64,(.+)$/s.exec(b.data || '');
    if (!m2) throw new Error('需要 dataUrl');
    const buf = Buffer.from(m2[2], 'base64');
    if (buf.length > 8 * 1024 * 1024) throw new Error('图片过大');
    const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${m2[1] === 'jpeg' ? 'jpg' : m2[1]}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    return send(res, 200, { url: `/uploads/${name}` });
  }

  return send(res, 404, { error: 'not found' });
}

function serveFile(res, file, uploads) {
  if (uploads && path.basename(file) !== file.split('/').pop()) return send(res, 400, 'bad');
  if (!fs.existsSync(file)) return send(res, 404, 'not found');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
  fs.createReadStream(file).pipe(res);
}
function serveStatic(res, p) {
  let file = path.join(WEB_DIR, p === '/' ? 'index.html' : p);
  if (!file.startsWith(WEB_DIR)) return send(res, 400, 'bad');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB_DIR, 'index.html');
  if (!fs.existsSync(file)) return send(res, 200, '食光 server：前端尚未构建（开发模式请用 vite dev）。');
  serveFile(res, file, false);
}

// 总结分类：预设 每日总结 / 工作 / 健康 / 日报，也允许自定义分类名
const DIET_CATS = new Set(['饮食总结', '每日总结', '饮食']);
const CAT_MAP = {
  general: '饮食总结', daily: '饮食总结', daily_summary: '饮食总结', '每日总结': '饮食总结',
  '饮食': '饮食总结', '饮食总结': '饮食总结', diet: '饮食总结',
  work: '工作', '工作': '工作', '工作日报': '工作',
  health: '健康', '健康': '健康', '健康总结': '健康',
  report: '日报', '日报': '日报', '日报总结': '日报',
};
function normalizeCat(input, text) {
  const raw = String(input || '').trim();
  if (raw) return (CAT_MAP[raw] || raw).slice(0, 20);
  const t = String(text || '').toLowerCase();
  if (/工作|project|meeting|review|okr|项目|会议|代码/.test(t)) return '工作';
  if (/健康|体重|体脂|心率|睡眠|运动|卡路里|health/.test(t)) return '健康';
  if (/日报|早报|晚报/.test(t)) return '日报';
  return '饮食总结';
}
function defaultTitle(cat) {
  return CAT_MAP[cat] === '工作' ? '工作总结' : CAT_MAP[cat] === '健康' ? '健康总结' : CAT_MAP[cat] === '日报' ? '日报总结' : '每日总结';
}

// 把 health_series 里的体重/体脂/步数/活动消耗同步到旧表，保证首页、趋势、热量预算照旧工作
function syncLegacyFromSeries(userId) {
  const rows = (m) => db.prepare('select date,val from health_series where user_id=? and metric=? and val is not null').all(userId, m);
  const w = {}, bf = {}, st = {}, ac = {};
  for (const r of rows('weight')) w[r.date] = r.val;
  for (const r of rows('body_fat')) bf[r.date] = r.val;
  for (const r of rows('steps')) st[r.date] = r.val;
  for (const r of rows('active_kcal')) ac[r.date] = r.val;
  const upW = db.prepare(`insert into weights(user_id,date,kg,body_fat,source,updated_at) values(?,?,?,?,'health_connect',datetime('now'))
    on conflict(user_id,date) do update set kg=coalesce(excluded.kg, weights.kg), body_fat=coalesce(excluded.body_fat, weights.body_fat), updated_at=datetime('now')`);
  for (const d of new Set([...Object.keys(w), ...Object.keys(bf)])) upW.run(userId, d, w[d] ?? null, bf[d] ?? null);
  const upA = db.prepare(`insert into activity(user_id,date,steps,active_kcal,updated_at) values(?,?,?,?,datetime('now'))
    on conflict(user_id,date) do update set steps=coalesce(excluded.steps, activity.steps), active_kcal=coalesce(excluded.active_kcal, activity.active_kcal), updated_at=datetime('now')`);
  for (const d of new Set([...Object.keys(st), ...Object.keys(ac)])) upA.run(userId, d, st[d] != null ? Math.round(st[d]) : null, ac[d] != null ? Math.round(ac[d]) : null);
}

// 把某一天的饮食总结导出成 Markdown 文件：data/summaries/<日期>.md（多条同日用分隔线合并）
const SUMMARY_EXPORT_DIR = path.join(DATA_DIR, 'summaries');
function syncSummaryFile(userId, date) {
  try {
    const file = path.join(SUMMARY_EXPORT_DIR, `${date}.md`);
    const rows = db.prepare("select title, content from summaries where user_id=? and date=? and category in ('饮食总结','每日总结','饮食') order by id asc").all(userId, date);
    if (!rows.length) { if (fs.existsSync(file)) fs.rmSync(file, { force: true }); return null; }
    fs.mkdirSync(SUMMARY_EXPORT_DIR, { recursive: true });
    const body = rows.length === 1 ? rows[0].content : rows.map((r) => `## ${r.title || '饮食总结'}\n\n${r.content}`).join('\n\n---\n\n');
    fs.writeFileSync(file, `# ${date} 饮食总结\n\n${body}\n`, 'utf8');
    return file;
  } catch { return null; }
}

// 启动时：把库里的饮食总结补齐成文件、把超出上限的旧备份/旧版本目录清理掉
function startupHousekeeping() {
  try {
    const pairs = db.prepare("select distinct user_id, date from summaries where category in ('饮食总结','每日总结','饮食')").all();
    for (const p of pairs) syncSummaryFile(p.user_id, p.date);
  } catch { /* 忽略 */ }
  try { const n = pruneSnapshots(); if (n) console.log(`[selfupdate] 清理多余的数据库备份 ${n} 份`); } catch { /* 忽略 */ }
  try { const n = pruneVersions(); if (n) console.log(`[selfupdate] 清理多余的版本目录 ${n} 个`); } catch { /* 忽略 */ }
}

server.listen(PORT, () => {
  console.log(`食光 server on http://0.0.0.0:${PORT} (version ${(process.env.APP_VERSION || 'dev').replace(/^v/, '')})`);
  // 试运行版本启动并监听成功后确认升级；若之前有失败记录且当前跑的是镜像版本则保留失败原因供 UI 展示
  if (confirmIfTrying()) console.log('[selfupdate] 新版本已确认，升级完成');
  startupHousekeeping();
});

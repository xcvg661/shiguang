// 内置 MCP 服务（Streamable HTTP，无状态，零第三方依赖）。
// 客户端地址：http(s)://<服务地址>/mcp
// 认证：Authorization: Bearer <个人访问令牌>（即设置 → 数据与接入里的长期令牌）
import { db } from './db.js';

const MEAL_LABEL = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };

const todayStr = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const offsetDay = (days) => new Date(Date.now() + 8 * 3600000 - days * 86400000).toISOString().slice(0, 10);
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function guessMeal() {
  const h = new Date().getHours();
  if (h >= 6 && h < 10) return 'breakfast';
  if (h >= 10 && h < 14) return 'lunch';
  if (h >= 17 && h < 21) return 'dinner';
  return 'snack';
}

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

function getProfileTargets(uid) {
  const p = db.prepare('select * from profile where user_id=?').get(uid) || {};
  return {
    goal: p.goal || 'maintain',
    height_cm: p.height || null,
    weight_kg: p.weight || null,
    target: { kcal: p.kcal_target || null, protein: p.protein_target || null, carb: p.carb_target || null, fat: p.fat_target || null },
  };
}

function dayTotals(uid, date) {
  const r = db.prepare(`SELECT COALESCE(SUM(kcal),0) AS kcal, COALESCE(SUM(protein),0) AS protein,
    COALESCE(SUM(fat),0) AS fat, COALESCE(SUM(carb),0) AS carb, COALESCE(SUM(fiber),0) AS fiber, COALESCE(SUM(na),0) AS na
    FROM entries WHERE user_id=? AND date=?`).get(uid, date);
  return { kcal: Math.round(r.kcal), protein: round1(r.protein), fat: round1(r.fat), carb: round1(r.carb), fiber: round1(r.fiber), sodium_mg: Math.round(r.na) };
}

const TOOLS = [
  {
    name: 'get_day',
    description: '获取某天饮食记录详情与营养汇总（早/午/晚/加餐分项食物、热量和三大营养素、目标剩余热量、当日体重、步数活动消耗）。不填日期默认今天。',
    inputSchema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD，默认今天' } },
    },
  },
  {
    name: 'get_nutrition_range',
    description: '获取一段时间内的每日营养摄入汇总与平均值，并与每日目标对比（适合分析近一周/近一月饮食是否合理）。',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: '最近多少天，默认 7，最大 365' },
        start_date: { type: 'string', description: '可选，开始日期 YYYY-MM-DD（与 end_date 一起用）' },
        end_date: { type: 'string', description: '可选，结束日期 YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'search_foods',
    description: '按名称搜索食物库营养数据（个人常吃的食物在前，其次是《中国食物成分表》1619 条公共食物）。',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: '食物名称关键词，如：米饭、鸡胸肉、苹果' },
        limit: { type: 'integer', description: '返回条数上限，默认 10' },
      },
    },
  },
  {
    name: 'get_weights',
    description: '获取最近 N 天的体重与体脂率记录及体重变化趋势。',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'integer', description: '最近多少天，默认 30' } },
    },
  },
  {
    name: 'get_health_metrics',
    description: '获取从手机 Health Connect 同步的健康指标统计（睡眠时长与深睡浅睡 REM 分期、心率、静息心率、HRV、血氧、血压、步数、活动消耗、运动时长等），默认返回各指标均值/最新值/最值，也可要原始每日序列。',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: '最近多少天，默认 14' },
        metrics: { type: 'array', items: { type: 'string' }, description: '可选，只看指定指标，如 ["sleep_min","hrv","resting_hr","weight"]' },
        raw: { type: 'boolean', description: '是否返回每天原始序列（默认 false 只返回统计值更省 token）' },
      },
    },
  },
  {
    name: 'get_summaries',
    description: '获取已推送的总结内容（每日总结、工作、健康、日报等分类），返回完整 Markdown 正文。',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: '最近多少天，默认 7' },
        category: { type: 'string', description: '可选，按分类筛选，如：每日总结、工作、健康、日报' },
        limit: { type: 'integer', description: '最多返回条数，默认 20' },
      },
    },
  },
  {
    name: 'get_profile',
    description: '获取用户的个人档案与每日营养目标（减脂/保持/增肌目标热量、蛋白质/碳水/脂肪目标克数）。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'log_food',
    description: '帮用户记录一条饮食（写入正式记录并更新今日汇总）。需要提供估算好的热量与三大营养素（克）。meal 可填 breakfast/lunch/dinner/snack，不填按当前时间猜。',
    inputSchema: {
      type: 'object',
      required: ['name', 'kcal'],
      properties: {
        name: { type: 'string', description: '食物名称，如：牛肉面' },
        kcal: { type: 'number', description: '这份食物的总热量（千卡）' },
        protein: { type: 'number', description: '蛋白质克数（可选）' },
        fat: { type: 'number', description: '脂肪克数（可选）' },
        carb: { type: 'number', description: '碳水克数（可选）' },
        amount: { type: 'number', description: '分量数值，如 1 或 200（可选）' },
        unit: { type: 'string', description: '分量单位，如 g、碗、份、个（默认 份）' },
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'], description: '餐次（可选）' },
        date: { type: 'string', description: 'YYYY-MM-DD（默认今天）' },
      },
    },
  },
  {
    name: 'push_summary',
    description: '向食光推送一条总结（会出现在 App 的「总结」页并按分类、按月收纳）。',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        title: { type: 'string', description: '标题（可选，默认按分类生成）' },
        content: { type: 'string', description: '总结正文（支持 Markdown）' },
        category: { type: 'string', description: '分类：每日总结、工作、健康、日报，或自定义分类名' },
        date: { type: 'string', description: 'YYYY-MM-DD（默认今天）' },
      },
    },
  },
];

function callTool(name, args = {}, user) {
  const uid = user.id;
  switch (name) {
    case 'get_day': {
      const date = validDate(args.date) ? args.date : todayStr();
      const p = getProfileTargets(uid);
      const rows = db.prepare('SELECT id, meal, name, amount, unit, kcal, protein, fat, carb FROM entries WHERE user_id=? AND date=? ORDER BY id').all(uid, date);
      const meals = {};
      for (const k of Object.keys(MEAL_LABEL)) meals[MEAL_LABEL[k]] = rows.filter((r) => r.meal === k).map((r) => ({
        name: r.name, amount: r.amount != null ? `${r.amount}${r.unit}` : null, kcal: Math.round(r.kcal || 0), protein: round1(r.protein), carb: round1(r.carb), fat: round1(r.fat),
      }));
      const consumed = dayTotals(uid, date);
      const w = db.prepare('SELECT kg, body_fat FROM weights WHERE user_id=? AND date=?').get(uid, date);
      const act = db.prepare('SELECT steps, active_kcal FROM activity WHERE user_id=? AND date=?').get(uid, date);
      const sums = db.prepare('SELECT title, category, substr(content,1,120) AS preview FROM summaries WHERE user_id=? AND date=? ORDER BY id DESC').all(uid, date);
      return {
        date,
        目标: p.target,
        已摄入: consumed,
        剩余热量: p.target.kcal != null ? p.target.kcal - consumed.kcal : null,
        各餐明细: meals,
        体重体脂: w || null,
        活动: act || null,
        当日总结: sums,
      };
    }
    case 'get_nutrition_range': {
      const to = todayStr();
      let from;
      if (validDate(args.start_date)) from = args.start_date;
      else {
        const d = new Date();
        d.setDate(d.getDate() - (Math.min(365, Math.max(1, Number(args.days) || 7)) - 1));
        from = d.toISOString().slice(0, 10);
      }
      const end = validDate(args.end_date) ? args.end_date : to;
      const rows = db.prepare(`SELECT date, SUM(kcal) AS kcal, SUM(protein) AS protein, SUM(carb) AS carb, SUM(fat) AS fat
        FROM entries WHERE user_id=? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date DESC`).all(uid, from, end);
      const p = getProfileTargets(uid);
      const list = rows.map((r) => ({
        日期: r.date,
        热量: Math.round(r.kcal),
        蛋白质: round1(r.protein),
        碳水: round1(r.carb),
        脂肪: round1(r.fat),
        热量对比目标: p.target.kcal ? `${Math.round(r.kcal - p.target.kcal) >= 0 ? '+' : ''}${Math.round(r.kcal - p.target.kcal)}` : null,
      }));
      const avg = (k) => list.length ? round1(list.reduce((s, r) => s + (r[k] || 0), 0) / list.length) : 0;
      return {
        起止: `${from} 至 ${end}`,
        有记录天数: list.length,
        日均摄入: { kcal: Math.round(avg('热量')), protein: avg('蛋白质'), carb: avg('碳水'), fat: avg('脂肪') },
        每日目标: p.target,
        每日明细: list,
      };
    }
    case 'search_foods': {
      const q = String(args.query || '').trim();
      if (!q) throw new Error('query 不能为空');
      const limit = Math.min(30, Math.max(1, Number(args.limit) || 10));
      const like = `%${q}%`;
      const personal = db.prepare('SELECT name, amount, unit, kcal, protein, fat, carb, times FROM personal_foods WHERE user_id=? AND name LIKE ? ORDER BY times DESC LIMIT ?').all(uid, like, limit);
      const pub = db.prepare('SELECT name, cat, kcal, protein, carb, fat, fiber, na FROM foods_public WHERE name LIKE ? ORDER BY LENGTH(name) LIMIT ?').all(like, limit);
      return {
        个人常吃: personal.map((r) => ({ 名称: r.name, 分量: `${r.amount}${r.unit}`, 热量: Math.round(r.kcal || 0), 蛋白质: round1(r.protein), 碳水: round1(r.carb), 脂肪: round1(r.fat) })),
        成分表每100g: pub.map((r) => ({ 名称: r.name, 分类: r.cat, 热量: r.kcal, 蛋白质: r.protein, 碳水: r.carb, 脂肪: r.fat })),
      };
    }
    case 'get_weights': {
      const days = Math.min(365, Math.max(1, Number(args.days) || 30));
      const rows = db.prepare('SELECT date, kg, body_fat FROM weights WHERE user_id=? AND date >= ? ORDER BY date ASC').all(uid, offsetDay(days));
      const first = rows[0], last = rows[rows.length - 1];
      return {
        天数范围: days,
        记录条数: rows.length,
        变化: first && last && first.kg != null && last.kg != null ? round1(last.kg - first.kg) : null,
        最新: last || null,
        记录: rows,
      };
    }
    case 'get_health_metrics': {
      const days = Math.min(365, Math.max(1, Number(args.days) || 14));
      let sql = `SELECT metric, date, val, extra FROM health_series WHERE user_id=? AND date >= ? ORDER BY date ASC`;
      const params = [uid, offsetDay(days)];
      if (Array.isArray(args.metrics) && args.metrics.length) {
        sql = `SELECT metric, date, val, extra FROM health_series WHERE user_id=? AND date >= ? AND metric IN (${args.metrics.map(() => '?').join(',')}) ORDER BY date ASC`;
        params.push(...args.metrics.map(String));
      }
      const rows = db.prepare(sql).all(...params);
      const by = {};
      for (const r of rows) {
        (by[r.metric] ||= []).push({ date: r.date, val: r.val, extra: r.extra ? JSON.parse(r.extra) : null });
      }
      if (args.raw) return by;
      const out = {};
      for (const [k, list] of Object.entries(by)) {
        const vals = list.map((x) => x.val).filter((v) => typeof v === 'number');
        out[k] = {
          天数: vals.length,
          最新: list[list.length - 1],
          均值: vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : null,
          最低: vals.length ? round1(Math.min(...vals)) : null,
          最高: vals.length ? round1(Math.max(...vals)) : null,
        };
      }
      return { 天数范围: days, 指标: out, 提示: 单位说明() };
    }
    case 'get_summaries': {
      const days = Math.min(3650, Math.max(1, Number(args.days) || 7));
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
      let sql = `SELECT id, date, title, category, content FROM summaries WHERE user_id=? AND date >= ?`;
      const params = [uid, offsetDay(days)];
      if (args.category) { sql += ' AND category=?'; params.push(String(args.category)); }
      sql += ' ORDER BY date DESC, id DESC LIMIT ?';
      params.push(limit);
      return db.prepare(sql).all(...params);
    }
    case 'get_profile': {
      return getProfileTargets(uid);
    }
    case 'log_food': {
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name 不能为空');
      if (typeof args.kcal !== 'number' || !isFinite(args.kcal)) throw new Error('kcal 需要是数字（千卡）');
      const date = validDate(args.date) ? args.date : todayStr();
      const meal = ['breakfast', 'lunch', 'dinner', 'snack'].includes(args.meal) ? args.meal : guessMeal();
      const unit = args.unit || '份';
      const amount = typeof args.amount === 'number' ? args.amount : null;
      const protein = args.protein != null ? Number(args.protein) : null;
      const fat = args.fat != null ? Number(args.fat) : null;
      const carb = args.carb != null ? Number(args.carb) : null;
      const r = db.prepare(`INSERT INTO entries(user_id,date,meal,name,amount,unit,kcal,protein,fat,carb,source) VALUES(?,?,?,?,?,?,?,?,?,?,'mcp')`)
        .run(uid, date, meal, name.slice(0, 60), amount, unit, args.kcal, protein, fat, carb);
      db.prepare(`INSERT INTO personal_foods(user_id,name,amount,unit,kcal,protein,fat,carb) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(user_id,name,amount,unit) DO UPDATE SET times=times+1, last_at=datetime('now')`)
        .run(uid, name.slice(0, 60), amount, unit, args.kcal, protein, fat, carb);
      return { ok: true, id: Number(r.lastInsertRowid), 写入日期: date, 餐次: MEAL_LABEL[meal], 该食物热量: args.kcal, 更新后当日摄入: dayTotals(uid, date) };
    }
    case 'push_summary': {
      const content = String(args.content || '').trim();
      if (!content) throw new Error('content 不能为空');
      const date = validDate(args.date) ? args.date : todayStr();
      const catRaw = String(args.category || '').trim();
      const catMap = { general: '每日总结', daily: '每日总结', work: '工作', health: '健康', report: '日报' };
      const cat = catMap[catRaw] || (catRaw || '每日总结').slice(0, 20);
      const title = String(args.title || (cat === '每日总结' ? '每日总结' : `${cat}总结`)).slice(0, 60);
      const r = db.prepare('INSERT INTO summaries(user_id,date,title,content,source,category) VALUES(?,?,?,?,?,?)')
        .run(uid, date, title, content.slice(0, 20000), 'mcp', cat);
      return { ok: true, id: Number(r.lastInsertRowid), category: cat };
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

function 单位说明() {
  return 'sleep_min 单位为分钟，extra 含 deep/light/rem/awake 分钟；hr/hrv/resting_hr 为 bpm 或 ms；spo2 为 %；bp_sys/bp_dia 为 mmHg；steps 为步；*_kcal 为千卡；exercise_min 为分钟';
}

// ---------------- Streamable HTTP JSON-RPC 处理 ----------------

function jsonRpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function jsonRpcError(id, code, message) { return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }; }

async function handleOne(msg, user) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return jsonRpcError(msg?.id, -32600, 'Invalid JSON-RPC request');
  const id = msg.id;
  const isNotify = id === undefined || id === null;
  try {
    switch (msg.method) {
      case 'initialize':
        if (isNotify) return null;
        return jsonRpcResult(id, {
          protocolVersion: msg.params?.protocolVersion || '2025-03-26',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'shiguang', title: '食光（饮食与健康记录）', version: '1.0.0' },
          instructions: '食光 MCP 服务器：可直接查询用户的每日饮食记录、营养摄入汇总与目标对比、体重、Health Connect 健康指标（睡眠/心率/HRV/血氧等），也可记录饮食或推送总结。单位：热量千卡(kcal)、蛋白质/碳水/脂肪为克(g)。',
        });
      case 'ping':
        return isNotify ? null : jsonRpcResult(id, {});
      case 'tools/list':
        return isNotify ? null : jsonRpcResult(id, { tools: TOOLS });
      case 'tools/call': {
        const name = msg.params?.name;
        const args = msg.params?.arguments || {};
        try {
          const data = callTool(name, args, user);
          return jsonRpcResult(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
        } catch (e) {
          return jsonRpcResult(id, { isError: true, content: [{ type: 'text', text: `工具执行失败：${e.message || e}` }] });
        }
      }
      case 'resources/list':
        return isNotify ? null : jsonRpcResult(id, { resources: [] });
      case 'prompts/list':
        return isNotify ? null : jsonRpcResult(id, { prompts: [] });
      default:
        if (isNotify || String(msg.method || '').startsWith('notifications/')) return null;
        return jsonRpcError(id, -32601, `Method not found: ${msg.method}`);
    }
  } catch (e) {
    return isNotify ? null : jsonRpcError(id, -32603, String(e.message || e));
  }
}

export async function handleMcpHttp(req, res, readBodyFn, authenticate) {
  const corsExtra = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...corsExtra, 'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS' });
    return res.end();
  }
  const user = authenticate(req);
  if (!user) {
    res.writeHead(401, { ...corsExtra, 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer realm="shiguang-mcp"' });
    return res.end(JSON.stringify({ error: 'invalid_token', message: '请提供有效的个人访问令牌（Authorization: Bearer <令牌>）' }));
  }

  if (req.method === 'DELETE') {
    res.writeHead(200, { ...corsExtra, 'Content-Type': 'application/json' });
    return res.end('{}');
  }
  // 无状态模式不提供 GET SSE 长流；按 MCP 规范返回 405，客户端会自动只用 POST
  if (req.method !== 'POST') {
    res.writeHead(405, { ...corsExtra, 'Content-Type': 'application/json', Allow: 'POST, DELETE, OPTIONS' });
    return res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed (stateless server; use POST)' }, id: null }));
  }

  let body;
  try { body = await readBodyFn(req, 2 * 1024 * 1024); }
  catch { res.writeHead(400, { ...corsExtra, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(jsonRpcError(null, -32700, 'Parse error'))); }

  const isBatch = Array.isArray(body);
  const items = isBatch ? body : [body];
  const results = [];
  for (const it of items) {
    const r = await handleOne(it, user);
    if (r) results.push(r);
  }

  if (!results.length) {
    res.writeHead(202, corsExtra);
    return res.end();
  }

  const payload = isBatch ? results : results[0];
  const accept = String(req.headers.accept || '');
  // 若客户端明确偏好 SSE 响应且不接受 application/json，则按 text/event-stream 返回
  if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
    res.writeHead(200, { ...corsExtra, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    return res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
  }
  res.writeHead(200, { ...corsExtra, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

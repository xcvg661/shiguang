import { getSetting } from './db.js';

export function aiConfig() {
  return {
    baseUrl: getSetting('ai_base_url') || process.env.AI_BASE_URL || '',
    apiKey: getSetting('ai_api_key') || process.env.AI_API_KEY || '',
    model: getSetting('ai_model') || process.env.AI_MODEL || '',
    visionModel: getSetting('ai_vision_model') || getSetting('ai_model') || process.env.AI_VISION_MODEL || '',
  };
}

export function aiReady() {
  const c = aiConfig();
  return Boolean(c.baseUrl && c.apiKey && c.model);
}

// 兼容用户填写：根域名 / 带 /v1 / 直接粘了 .../chat/completions 或 .../models
function normBase(base) {
  return String(base || '').trim().replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');
}

// 从异常链里挖出真正的错误码（Node 的 fetch 会把原因藏在 cause / AggregateError 里）
function errCode(e) {
  if (!e) return '';
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'TIMEOUT';
  const seen = [];
  const walk = (x, depth) => {
    if (!x || depth > 4) return '';
    const code = String(x.code || x.errno || '');
    if (code && code !== 'UND_ERR_HEADERS_TIMEOUT') seen.push(code);
    if (Array.isArray(x.errors)) for (const sub of x.errors) walk(sub, depth + 1);
    if (x.cause) walk(x.cause, depth + 1);
    return '';
  };
  walk(e, 0);
  return seen[0] || '';
}

// 把各种失败翻译成人能看懂、能动手改的提示
function explain({ status, code, message, body }, kind = 'models') {
  const text = `${message || ''} ${body || ''}`;
  const isChat = kind === 'chat';
  if (/Failed to parse URL|Invalid URL|ERR_INVALID_URL/i.test(text)) {
    return '接口地址格式不对（有多余空格、中文标点或缺少 https://）';
  }
  if (code === 'EMPTY') return '接口能连上，但没有返回任何模型（该 Key 可能没有模型列表权限，或没有可用模型）';
  if (code === 'BAD_JSON') return isChat ? '接口返回的不是对话结果（地址可能指向了网页而不是 API）' : '接口返回的不是模型列表（地址可能指向了网页而不是 API）';
  if (status === 401 || status === 403) {
    return isChat
      ? 'Key 无效或不被该接口接受（401/403），请检查 Key 是否正确、是否属于这个服务商'
      : 'Key 无效，或这把 Key 没有读取模型列表的权限（401/403）';
  }
  if (status === 404) return isChat ? '该地址下没有对话接口（404），接口地址可能填错了' : '该地址下没有模型列表接口（404），接口地址可能填错了';
  if (status === 429) return '请求太频繁或额度用尽（429）';
  if (status >= 500) return `服务商暂时不可用（${status}）`;
  if (code === 'ENOTFOUND') return '域名解析失败：NAS 解析不到这个域名（地址拼写错误或 DNS 问题）';
  if (code === 'EAI_AGAIN') return '域名解析暂时失败：NAS 的 DNS 服务不稳定，请稍后重试';
  if (code === 'ECONNREFUSED') return '连接被拒绝：地址或端口不对（该端口没有服务在监听）';
  if (code === 'ECONNRESET') return '连接被重置：对方或网络中间设备中断了连接（也可能是域名解析不到）';
  if (code === 'ETIMEDOUT' || code === 'TIMEOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return '连接超时：NAS 到该地址网络不通（可能被网络限制或需要代理）';
  if (code === 'UND_ERR_SOCKET' || code === 'EPIPE') return '连接中断：对方异常关闭了连接';
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/i.test(code)) return 'HTTPS 证书校验失败（自签名证书或证书链不完整）';
  if (code) return `网络错误（${code}）`;
  return '连接失败：NAS 无法建立到该地址的网络连接（请检查地址、端口与 NAS 的外网访问）';
}

// 按优先级给出可能的接口根路径：显式带了 /vN 的优先用它，否则先试 /v1
function baseCandidates(base) {
  const b = normBase(base);
  const list = [];
  const add = (u) => { if (u && !list.includes(u)) list.push(u); };
  const verMatch = /\/v\d+[a-z0-9.-]*$/i.exec(b);
  if (verMatch) {
    add(b);
    const root = b.replace(/\/v\d+[a-z0-9.-]*$/i, '');
    add(root + '/v1');
    add(root);
  } else {
    add(b + '/v1');
    add(b);
  }
  return list;
}

function candidateUrls(base) {
  const list = [];
  for (const b of baseCandidates(base)) list.push(b + '/models');
  // Ollama 原生列表接口（自建模型服务常见）
  const b = normBase(base);
  if (!/\/api$/i.test(b)) list.push(b.replace(/\/v\d+[a-z0-9.-]*$/i, '') + '/api/tags');
  return [...new Set(list)];
}

export async function listModels({ baseUrl, apiKey } = {}) {
  const saved = aiConfig();
  const base = normBase(baseUrl !== undefined && baseUrl !== '' ? baseUrl : saved.baseUrl);
  const key = String(apiKey || '').trim() || saved.apiKey;
  if (!base) throw new Error('请先填写接口地址（Base URL）');
  if (!key) throw new Error('请先填写 API Key（填好后可先点「保存」，再点「拉取模型列表」）');

  const attempts = [];
  for (const url of candidateUrls(base)) {
    let r;
    try {
      r = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
    } catch (e) {
      attempts.push({ url, code: errCode(e), message: String(e.message || e) });
      continue;
    }
    const text = await r.text().catch(() => '');
    if (!r.ok) {
      attempts.push({ url, status: r.status, body: text.slice(0, 160) });
      continue;
    }
    let j = null;
    try { j = JSON.parse(text); } catch { attempts.push({ url, status: r.status, code: 'BAD_JSON' }); continue; }
    const raw = Array.isArray(j.data) ? j.data : (Array.isArray(j.models) ? j.models : (Array.isArray(j) ? j : []));
    const ids = raw.map((m) => (typeof m === 'string' ? m : (m.id || m.name || m.model || '')))
      .filter(Boolean).map((s) => String(s).replace(/^models\//, ''));
    if (!ids.length) { attempts.push({ url, status: r.status, code: 'EMPTY' }); continue; }
    const rank = (s) => (/embed|tts|speech|whisper|bge-|rerank|image|embedding/i.test(s) ? 1 : 0);
    return [...new Set(ids)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }

  const best = attempts.find((a) => a.status) || attempts[0] || {};
  const hint = explain(best);
  const detail = attempts.map((a) => `${a.url} → ${a.status ? 'HTTP ' + a.status + (a.code === 'EMPTY' ? '（没有模型）' : '') : (a.code || a.message)}`).join('；');
  throw new Error(`${hint}。已尝试：${detail}`);
}

async function chat(cfg, messages, model, opts = {}) {
  if (!normBase(cfg.baseUrl)) throw new Error('请先填写接口地址（Base URL）');
  if (!cfg.apiKey) throw new Error('请先填写 API Key');
  const maxTokens = opts.maxTokens || 1500;
  const timeoutSignal = AbortSignal.timeout(120000);
  const signal = opts.signal ? AbortSignal.any([timeoutSignal, opts.signal]) : timeoutSignal;
  let lastErr = '';
  for (const b of baseCandidates(cfg.baseUrl)) {
    const url = b + '/chat/completions';
    let r;
    try {
      r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: model || cfg.model, messages, temperature: 0.2, max_tokens: maxTokens }),
        signal,
      });
    } catch (e) {
      if (opts.signal && opts.signal.aborted) throw new Error('已停止生成');
      const code = errCode(e);
      lastErr = `${explain({ code, message: String(e.message || e) }, 'chat')}（${url}）`;
      continue;
    }
    if (r.ok) {
      const j = await r.json();
      const ch = j.choices?.[0];
      const text = ch?.message?.content || '';
      // 输出被 max_tokens 截断时，后续表格会缺半截；调用方负责提示重试
      if (ch?.finish_reason === 'length' && opts.onTruncated) opts.onTruncated();
      return text;
    }
    const body = (await r.text().catch(() => '')).slice(0, 300);
    lastErr = `${explain({ status: r.status, body }, 'chat')}（HTTP ${r.status} ${url}）${body ? '：' + body : ''}`;
  }
  throw new Error(lastErr || '调用失败：所有候选地址都不可用');
}

const SYS = `你是饮食记录助手。把用户描述的一餐或几条食物转成 JSON 数组，每个元素：
{"name":"食物名","amount":数字,"unit":"g|份|个|碗|杯","kcal":总热量千卡,"protein":蛋白克,"fat":脂肪克,"carb":碳水克,"meal":"breakfast|lunch|dinner|snack"}
规则：
- kcal/protein/fat/carb 是该份总量，不是每100g。
- 复合菜（如牛肉面）按整份估算；amount 是克数或份数。
- 根据当前时间猜 meal：6-10 点 breakfast，10-14 点 lunch，14-17 点 snack，17-21 点 dinner，其余 snack。
- 只输出 JSON 数组，不要解释。`;

function extractJson(text) {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error('AI 未返回可解析的 JSON');
  return JSON.parse(m[0]);
}

export async function recognize({ text, image }) {
  const cfg = aiConfig();
  if (!cfg.baseUrl || !cfg.apiKey) throw new Error('未配置 AI 服务，请先在设置里填写 API');
  const now = new Date(Date.now() + 8 * 3600000);
  const hh = now.getUTCHours();
  const timeHint = `当前时间约 ${hh} 点。`;
  let content;
  if (image) {
    content = [
      { type: 'text', text: `${timeHint}\n识别这张食物照片中的每种食物：${text || ''}` },
      { type: 'image_url', image_url: { url: image } },
    ];
  } else {
    content = `${timeHint}\n${text}`;
  }
  const model = image ? cfg.visionModel : cfg.model;
  if (image && !model) throw new Error('未配置视觉模型');
  const raw = await chat(cfg, [{ role: 'system', content: SYS }, { role: 'user', content }], model);
  const arr = extractJson(raw);
  return arr.map((x) => ({
    name: String(x.name || '').slice(0, 60),
    amount: Number(x.amount) || 100,
    unit: ['g', '份', '个', '碗', '杯'].includes(x.unit) ? x.unit : 'g',
    kcal: Math.round(Number(x.kcal) || 0),
    protein: Math.round((Number(x.protein) || 0) * 10) / 10,
    fat: Math.round((Number(x.fat) || 0) * 10) / 10,
    carb: Math.round((Number(x.carb) || 0) * 10) / 10,
    meal: ['breakfast', 'lunch', 'dinner', 'snack'].includes(x.meal) ? x.meal : guessMeal(hh),
  })).filter((x) => x.name && x.kcal >= 0);
}

function guessMeal(h) {
  if (h >= 6 && h < 10) return 'breakfast';
  if (h >= 10 && h < 14) return 'lunch';
  if (h >= 14 && h < 17) return 'snack';
  return 'dinner';
}

const DIET_SYS = `你是「食光」饮食记录 App 里的营养师助手。要求：
- 用简体中文回答，口语化、简洁，需要时再分点，不要长篇大论
- 只依据用户给出的数据说话，不要编造食物或数字；数据不足就直接说明，并给通用建议
- 用户问“今天吃得怎么样/怎么改进/晚上该吃什么”这类问题时，要结合已摄入和剩余额度给出可执行的具体建议（例如具体食物、大概分量）
- 如果数据里有 Health Connect 健康数据（睡眠、心率/HRV、血氧、步数活动、体重体脂、身体水分等），要一并结合分析，指出睡眠不足、活动量偏少、体重/体脂变化等问题
- 不做医疗诊断；涉及疾病、用药、极端节食时建议咨询医生或注册营养师`;

export async function aiChat({ messages = [], context = '' } = {}) {
  const cfg = aiConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) throw new Error('还没配置 AI，请到 设置 → AI 服务 填写接口地址、Key 并选择模型');
  const clean = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!clean.length || clean[clean.length - 1].role !== 'user') throw new Error('请输入要问的问题');
  const sys = context ? `${DIET_SYS}\n\n用户数据如下（可能不完整）：\n${context}` : DIET_SYS;
  const reply = await chat(cfg, [{ role: 'system', content: sys }, ...clean], cfg.model);
  return String(reply || '').trim();
}

export async function aiDailySummary({ context = '', signal } = {}) {
  const cfg = aiConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) throw new Error('还没配置 AI，请到 设置 → AI 服务 填写接口地址、Key 并选择模型');
  if (!context.trim()) throw new Error('没有可总结的饮食数据');
  const sys = `你是饮食与健康记录助手。根据用户当天的饮食记录、健康数据（每个指标已去重、只保留一个权威来源）以及训练记录，输出一份「每日健康简报」Markdown。严格按下面的版式与顺序，数据一律用 Markdown 表格：

🌅 **每日健康简报 · {日期}（{周几}）**

**一句话结论：**（1-2 句，点出当天最关键的 1 个亮点和 1 个问题）

📊 **今日核心指标**
| 指标 | 今日 | 7 日均值 | 对比 |
|---|---|---|---|
| 睡眠时长 | 9h04m | 6h29m | +2h35m |
| 睡眠评分 | 85 | 82 | +3 |
| HRV | 78.0 ms | 76.5 ms | +1.5 |
| 静息心率 | 56 bpm | 51 bpm | +5 |
| 血氧 | 99% | 98% | +1 |
| 步数 | 99 | 2018 | -1919 |
| CTL 体能 | 1.2 | — | 近两周下滑 |
| ATL 疲劳 | 3.6 | — | 低位 |
| TSB 状态 | -2.4 | — | 轻微疲劳 |
（只保留有数据的行；没有数据的行整行删除，不要写占位）

🍽 **今日饮食**
| 指标 | 今日 | 目标 | 对比 |
|---|---|---|---|
| 热量 | 1234 kcal | 1798 kcal | -564 |
| 蛋白质 | 66 g | 106 g | -40 |
| 碳水 | 150 g | 222 g | -72 |
| 脂肪 | 40 g | 54 g | -14 |
（对比用 + 或 - 加数字；当天没记录饮食时各值写「未记录」，并在本节末尾补一句提醒）

😴 **近 7 日睡眠与恢复明细**
| 日期 | 睡眠 | HRV | 静息心率 | 血氧 | 步数 |
|---|---|---|---|---|---|
（按给定逐日数据填，缺的写「—」）
- 2-3 条要点：睡眠波动幅度、周均时长、趋势

⚖️ **体重与体质**
| 项目 | 数值 | 记录日期 |
|---|---|---|
（体重、体脂率、瘦体重、身体水分、VO2max、FTP；没有的项目不写行）

🚴 **训练记录（近 8 日）**（没有任何训练数据时整节省略）
| 日期 | 项目 | 时长 | 平均心率 | 负荷 | 强度系数 |
|---|---|---|---|---|---|
- 若给了「动作明细」，在本节末尾补 1 行「动作明细：动作名 组数×次数 @重量；…」（只写最近一次，太长可省掉部分动作，≤80 字），没有就不写
- 1-2 条要点：训练频率、项目是否单一、是否连续多天未训练

📈 **体能状态曲线**（没有 CTL/ATL/TSB 数据时整节省略）
| 日期 | CTL 体能 | ATL 疲劳 | TSB 状态 |
|---|---|---|---|
- 1-2 条要点：CTL 趋势与持续时长、TSB 反映的恢复窗口

✅ **亮点**
- 1-3 条，引用具体数字

⚠️ **需要注意**
- 1-3 条，引用具体数字，并与 7 日均值或上一次记录对比

💡 **今日建议**
1. 2-4 条具体可执行建议（含心率区间、时长、或食物与分量）

📌 **一句话：**（不超过 25 字的收尾判断）

硬性要求：
- 所有数字只能来自给定数据；缺数据写「—」或「未记录」，绝不编造
- 不要输出上面未列出的章节，不要寒暄，不要用代码块包裹
- 表格每个单元格简短（≤18 字），关键数字用 **加粗**
- 上下文已经按「每个指标只留一个权威来源」去重过：睡眠时长、深睡/REM、HRV、静息心率、血氧、步数、体重、体脂、VO2max 以 Health Connect 为准；睡眠评分/睡眠质量、CTL/ATL/TSB、Ramp、准备度、训练负荷/强度系数、FTP/阈值心率只来自 Intervals.icu。
- 某个指标在上下文里只有一个值，就照它写，不要再去别的来源找同名的另一个数字，也不要把两个来源的值并列或平均。
- 训练记录是 Intervals 统计与 OpenGym 动作明细合并后的结果：同一场训练只有一行，不要重复列；没有的字段留「—」。`;
  const msgs = [{ role: 'system', content: sys }, { role: 'user', content: context }];
  let truncated = false;
  let raw = await chat(cfg, msgs, cfg.model, { maxTokens: 4000, signal, onTruncated: () => { truncated = true; } });
  if (truncated) {
    // 被 max_tokens 截断（常见于思考型模型）：放宽额度重试一次
    truncated = false;
    raw = await chat(cfg, msgs, cfg.model, { maxTokens: 7000, signal, onTruncated: () => { truncated = true; } });
    if (truncated) throw new Error('模型输出被长度限制截断，总结不完整。请换用非思考型或更快的模型重试');
  }
  return String(raw || '').replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/, '').trim();
}

export async function aiTest(overrides = {}) {
  const saved = aiConfig();
  const cfg = {
    baseUrl: (overrides.baseUrl || '').trim() || saved.baseUrl,
    apiKey: (overrides.apiKey || '').trim() || saved.apiKey,
    model: (overrides.model || '').trim() || saved.model,
    visionModel: (overrides.visionModel || '').trim() || saved.visionModel,
  };
  if (!cfg.baseUrl) throw new Error('请先填写接口地址（Base URL）');
  if (!cfg.apiKey) throw new Error('请先填写 API Key');
  if (!cfg.model) throw new Error('请先填写或选择文本模型');
  const out = await chat(cfg, [{ role: 'user', content: '回复：ok' }]);
  return out.slice(0, 50);
}

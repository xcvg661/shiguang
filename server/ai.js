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

function chatUrl(base) {
  return normBase(base) + '/chat/completions';
}

export async function listModels({ baseUrl, apiKey } = {}) {
  const saved = aiConfig();
  const base = normBase(baseUrl !== undefined && baseUrl !== '' ? baseUrl : saved.baseUrl);
  const key = String(apiKey || '').trim() || saved.apiKey;
  if (!base) throw new Error('请先填写接口地址（Base URL）');
  if (!key) throw new Error('请先填写 API Key');

  const candidates = [base + '/models'];
  if (!/\/v\d+/i.test(base)) candidates.push(base + '/v1/models');

  let lastErr = '';
  for (const url of candidates) {
    try {
      const r = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) {
        lastErr = `${r.status} ${(await r.text()).slice(0, 200)}`;
        continue;
      }
      const j = await r.json();
      const raw = Array.isArray(j.data) ? j.data : (Array.isArray(j.models) ? j.models : []);
      const ids = raw.map((m) => (typeof m === 'string' ? m : (m.id || m.name || ''))).filter(Boolean).map((s) => s.replace(/^models\//, ''));
      if (ids.length) {
        // 把明显非对话的排后面，方便挑选（不过滤掉，用户可选）
        const rank = (s) => (/embed|tts|speech|whisper|bge-|rerank|image|embedding/i.test(s) ? 1 : 0);
        return [...new Set(ids)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      }
      lastErr = '接口返回的模型列表为空';
    } catch (e) {
      lastErr = e.message || String(e);
    }
  }
  throw new Error('拉取模型失败：' + lastErr);
}

async function chat(cfg, messages, model) {
  const bases = [normBase(cfg.baseUrl)];
  if (bases[0] && !/\/v\d+/i.test(bases[0])) bases.push(bases[0] + '/v1');
  let lastErr = '';
  for (const b of bases) {
    const url = b + '/chat/completions';
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: model || cfg.model, messages, temperature: 0.2, max_tokens: 1500 }),
      signal: AbortSignal.timeout(90000),
    });
    if (r.ok) {
      const j = await r.json();
      return j.choices?.[0]?.message?.content || '';
    }
    lastErr = `AI 服务商返回 ${r.status}: ${(await r.text()).slice(0, 300)}`;
    if (r.status !== 404) break;
  }
  throw new Error(lastErr);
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

export async function aiTest() {
  const cfg = aiConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) throw new Error('配置不完整');
  const out = await chat(cfg, [{ role: 'user', content: '回复：ok' }]);
  return out.slice(0, 50);
}

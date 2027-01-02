// 训练记录汇总：Intervals 提供训练统计（时长/平均心率/负荷/强度系数），OpenGym 提供力量训练的动作明细。
// 两者若指向同一天同一场力量训练，合并为一行，不重复列；其余（如骑行、跑步）各自保留。
import { intervalsActivities, intervalsReady } from './intervals.js';
import { opengymWorkouts, opengymReady } from './opengym.js';

const isStrength = (a) => /WeightTraining|Strength/i.test(String(a?.type || ''));

export async function trainingContext(date) {
  if (!intervalsReady() && !opengymReady()) return '';

  const notes = [];
  const [r1, r2] = await Promise.allSettled([
    intervalsReady() ? intervalsActivities(date) : Promise.resolve([]),
    opengymReady() ? opengymWorkouts(date) : Promise.resolve([]),
  ]);
  let acts = [];
  let ows = [];
  if (r1.status === 'fulfilled') acts = r1.value || [];
  else notes.push(`Intervals 训练记录获取失败：${r1.reason?.message || r1.reason}`);
  if (r2.status === 'fulfilled') ows = r2.value || [];
  else notes.push(`OpenGym 获取失败：${r2.reason?.message || r2.reason}`);

  // 合并：同一天的力量训练，把 OpenGym 的训名/动作明细挂到 Intervals 那一行上
  const used = new Set();
  const rows = [];
  for (const a of acts) {
    let ow = null;
    if (isStrength(a)) {
      const i = ows.findIndex((w, idx) => !used.has(idx) && w.date === a.date);
      if (i >= 0) { ow = ows[i]; used.add(i); }
    }
    rows.push({
      date: a.date,
      project: [a.typeName, ow?.name || a.name].filter(Boolean).join(' · ').slice(0, 40),
      minutes: a.minutes ?? ow?.minutes ?? null,
      hr: a.hr,
      load: a.load,
      intensity: a.intensity,
      og: ow,
    });
  }
  for (let i = 0; i < ows.length; i++) {
    if (used.has(i)) continue;
    const w = ows[i];
    rows.push({
      date: w.date,
      project: `力量训练 · ${w.name}`.slice(0, 40),
      minutes: w.minutes,
      hr: null,
      load: null,
      intensity: null,
      og: w,
    });
  }
  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const out = ['训练记录（近 8 日；Intervals 训练统计与 OpenGym 动作明细已合并去重；日期 | 项目 | 时长 | 平均心率 | 负荷 | 强度系数）：'];
  if (!rows.length) {
    out.push('- 近 8 日没有任何训练记录');
  } else {
    for (const r of rows) {
      out.push([
        r.date,
        r.project,
        r.minutes != null ? `${r.minutes} 分钟` : '—',
        r.hr != null ? `${r.hr} bpm` : '—',
        r.load != null ? String(r.load) : '—',
        r.intensity != null ? `${r.intensity}%` : '—',
      ].join(' | '));
    }
    const detail = rows.filter((r) => r.og).slice(0, 3);
    if (detail.length) {
      out.push('最近 3 次力量训练的动作明细（OpenGym）：');
      for (const r of detail) {
        const w = r.og;
        const meta = `${w.entries} 个动作${w.volume != null ? `，总容量 ${Math.round(w.volume)} kg` : ''}`;
        out.push(`- ${w.date} ${w.name}（${meta}）：${w.actions || '没有已完成的组'}`);
      }
    }
  }
  for (const n of notes) out.push(`- 来源获取失败（不影响其它部分）：${n}`);

  return out.join('\n');
}

import React, { useEffect, useState } from 'react';
import { api, todayLocal, addDays, WEEK } from '../api.js';

const MEALS = [
  { k: 'breakfast', t: '早餐', ic: '🌅' },
  { k: 'lunch', t: '午餐', ic: '🍜' },
  { k: 'dinner', t: '晚餐', ic: '🌇' },
  { k: 'snack', t: '加餐', ic: '🍪' },
];

export default function Home({ go }) {
  const [date, setDate] = useState(todayLocal());
  const [day, setDay] = useState(null);
  const [err, setErr] = useState('');

  const load = () => api('/api/day?date=' + date).then(setDay).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [date]);

  const del = async (id) => {
    if (!confirm('删除这条记录？')) return;
    await api('/api/entries/' + id, { method: 'DELETE' });
    load();
  };

  const p = day?.profile || {};
  const t = day?.totals || { kcal: 0, protein: 0, carb: 0, fat: 0 };
  const target = p.kcal_target || 2000;
  const bonus = day?.activity?.active_kcal || 0;
  const budget = target + bonus;
  const remain = budget - t.kcal;
  const pct = Math.min(1, t.kcal / budget);
  const days = [-3, -2, -1, 0, 1, 2, 3].map((i) => addDays(todayLocal(), i));

  return (
    <div>
      <div className="week">
        {days.map((d) => {
          const dt = new Date(d + 'T00:00:00');
          return (
            <button key={d} className={(d === date ? 'on ' : '') + (d === todayLocal() ? 'today' : '')} onClick={() => setDate(d)}>
              {WEEK[dt.getDay()]}
              <b>{dt.getDate()}</b>
            </button>
          );
        })}
      </div>
      {err && <div className="err" style={{ marginBottom: 10 }}>{err}</div>}

      <div className="card ring-card">
        <Ring pct={pct} kcal={t.kcal} />
        <div className="macros">
          <div className="sub" style={{ fontSize: 13 }}>{remain >= 0 ? <>今日还可吃 <b style={{ color: 'var(--green)', fontSize: 16 }}>{remain}</b> kcal</> : <>今日已超出 <b style={{ color: 'var(--red)', fontSize: 16 }}>{-remain}</b> kcal</>}</div>
          <Macro name="蛋白质" v={t.protein} max={p.protein_target || 120} color="var(--blue)" />
          <Macro name="碳水" v={t.carb} max={p.carb_target || 260} color="var(--orange)" />
          <Macro name="脂肪" v={t.fat} max={p.fat_target || 60} color="var(--red)" />
        </div>
      </div>

      <div className="card row" style={{ justifyContent: 'space-between', padding: '12px 16px' }}>
        <div className="row">
          <span style={{ fontSize: 20 }}>⚖️</span>
          <div>
            <div style={{ fontSize: 14 }}>{day?.weight ? `${day.weight.kg} kg` : '今日体重未记录'}{day?.weight?.body_fat ? ` · 体脂 ${day.weight.body_fat}%` : ''}</div>
            <div className="sub">目标 {p.kcal_target || '—'}{bonus ? ` + 活动 ${bonus}` : ''} kcal · {p.goal === 'lose' ? '减脂' : p.goal === 'gain' ? '增肌' : '保持'}</div>
          </div>
        </div>
        <button className="btn sm ghost" onClick={() => go('settings')}>记录</button>
      </div>

      {day?.activity && (day.activity.steps != null || day.activity.active_kcal != null) && (
        <div className="card row" style={{ justifyContent: 'space-between', padding: '10px 16px' }}>
          <span style={{ fontSize: 14 }}>🚶 {day.activity.steps != null ? `${day.activity.steps} 步` : '—'} · 🔥 活动消耗 {day.activity.active_kcal ?? 0} kcal</span>
          <span className="sub">Health Connect</span>
        </div>
      )}

      <div className="card row" style={{ justifyContent: 'space-between', padding: '12px 16px' }}>
        <div className="row" style={{ gap: 8, minWidth: 0 }}>
          <span style={{ fontSize: 20 }}>{day?.summary ? '📝' : '💬'}</span>
          <div className="grow" style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14 }}>{day?.summary ? (day.summary.title || '饮食总结') : '还没有今天的饮食总结'}</div>
            <div className="sub">{day?.summary ? 'AI 生成 · 点右侧查看或追问' : '点右侧生成，或直接问 AI'}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 6, flex: 'none' }}>
          {day?.summary && (
            <button className="btn sm ghost" onClick={() => go('notes')}>查看</button>
          )}
          <button className="btn sm" onClick={() => go('chat', 'date=' + date)}>问 AI</button>
        </div>
      </div>

      {MEALS.map((m) => {
        const items = (day?.entries || []).filter((e) => e.meal === m.k);
        const kc = items.reduce((s, e) => s + (e.kcal || 0), 0);
        return (
          <div className="card meal" key={m.k}>
            <div className="head">
              <span className="t">{m.ic} {m.t}</span>
              <span className="k">{items.length ? `${Math.round(kc)} kcal` : ''}</span>
            </div>
            {items.length === 0 && <div className="empty-meal" onClick={() => go('add')}>点我记录 · {m.t}</div>}
            {items.map((e) => (
              <div className="food" key={e.id}>
                <div className="grow">
                  <div className="nm">{e.name}</div>
                  <div className="am">{e.amount ? `${e.amount}${e.unit}` : ''} · P{Math.round(e.protein || 0)} C{Math.round(e.carb || 0)} F{Math.round(e.fat || 0)}</div>
                </div>
                <span className="kc">{Math.round(e.kcal || 0)}</span>
                <button className="del" onClick={() => del(e.id)}>×</button>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Ring({ pct, kcal }) {
  const R = 50, C = 2 * Math.PI * R;
  return (
    <div className="ring-wrap">
      <svg width="120" height="120" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r={R} fill="none" stroke="var(--line)" strokeWidth="11" />
        <circle cx="60" cy="60" r={R} fill="none" stroke={pct >= 1 ? 'var(--red)' : 'var(--blue)'} strokeWidth="11" strokeLinecap="round"
          strokeDasharray={`${C * Math.min(1, pct)} ${C}`} transform="rotate(-90 60 60)" style={{ transition: 'stroke-dasharray .5s' }} />
      </svg>
      <div className="txt"><b>{Math.round(kcal)}</b><span>已摄入 kcal</span></div>
    </div>
  );
}

function Macro({ name, v, max, color }) {
  return (
    <div className="macro">
      <div className="row"><span>{name}</span><b>{Math.round(v)} / {max} g</b></div>
      <div className="bar"><i style={{ width: Math.min(100, (v / max) * 100) + '%', background: color }} /></div>
    </div>
  );
}

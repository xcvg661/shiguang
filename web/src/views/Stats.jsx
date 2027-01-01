import React, { useEffect, useState } from 'react';
import { api, todayLocal, addDays } from '../api.js';
import HealthData from './HealthData.jsx';

export default function Stats() {
  const [mode, setMode] = useState('营养');
  const [days, setDays] = useState(14);
  const [data, setData] = useState(null);
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    if (mode !== '营养') return;
    const from = addDays(todayLocal(), -(days - 1));
    Promise.all([api(`/api/stats?from=${from}&to=${todayLocal()}`), api('/api/profile')])
      .then(([s, p]) => { setData(s); setProfile(p); }).catch(() => {});
  }, [days, mode]);

  if (mode === '健康') {
    return (
      <div>
        <div className="seg" style={{ marginBottom: 12 }}>
          <button className={mode === '营养' ? 'on' : ''} onClick={() => setMode('营养')}>营养趋势</button>
          <button className={mode === '健康' ? 'on' : ''} onClick={() => setMode('健康')}>健康指标</button>
        </div>
        <HealthData />
      </div>
    );
  }

  const target = profile?.kcal_target || 0;
  const rows = data?.days || [];
  const ws = data?.weights || [];
  const dates = [];
  for (let i = 0; i < days; i++) dates.push(addDays(todayLocal(), -(days - 1 - i)));
  const byDate = Object.fromEntries(rows.map((r) => [r.date, r]));
  const wByDate = Object.fromEntries(ws.map((r) => [r.date, r.kg]));

  const maxK = Math.max(target, ...rows.map((r) => r.kcal), 100);
  const W = 320, H = 150, pad = 6;
  const bw = (W - pad * 2) / days;

  const wVals = ws.map((r) => r.kg).filter(Boolean);
  const wMin = Math.min(...wVals, 50), wMax = Math.max(...wVals, 60);

  const avg = (k) => { const v = rows.map((r) => r[k]).filter((x) => x > 0); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0; };

  return (
    <div>
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={mode === '营养' ? 'on' : ''} onClick={() => setMode('营养')}>营养趋势</button>
        <button className={mode === '健康' ? 'on' : ''} onClick={() => setMode('健康')}>健康指标</button>
      </div>
      <div className="seg" style={{ marginBottom: 12 }}>
        {[7, 14, 30, 90].map((d) => <button key={d} className={d === days ? 'on' : ''} onClick={() => setDays(d)}>{d} 天</button>)}
      </div>

      <div className="card">
        <h3>每日热量<small className="hint">目标 {target || '—'} kcal</small></h3>
        <svg className="chart" viewBox={`0 0 ${W} ${H + 18}`}>
          {target > 0 && <line x1={pad} x2={W - pad} y1={H - (target / maxK) * H} y2={H - (target / maxK) * H} stroke="var(--blue)" strokeDasharray="4 4" strokeWidth="1" opacity=".5" />}
          {dates.map((d, i) => {
            const r = byDate[d];
            const h = r ? Math.max(2, (r.kcal / maxK) * H) : 0;
            const over = r && target && r.kcal > target;
            return (
              <g key={d}>
                <rect x={pad + i * bw + 1} y={H - h} width={Math.max(2, bw - 2)} height={h} rx="2" fill={over ? 'var(--red)' : 'var(--orange)'} opacity={r ? 1 : 0}
                  onClick={() => r && alert(`${d}\n${Math.round(r.kcal)} kcal · 蛋白${Math.round(r.protein)} 碳水${Math.round(r.carb)} 脂肪${Math.round(r.fat)}`)} />
                {days <= 14 && (i % 2 === 0 || new Date(d + 'T00:00:00').getDate() === 1) && <text x={pad + i * bw + bw / 2} y={H + 12} fontSize="8" textAnchor="middle" fill="var(--sub)">{d.slice(8)}</text>}
              </g>
            );
          })}
        </svg>
        <div className="legend"><span><i style={{ background: 'var(--orange)' }} />热量</span><span><i style={{ background: 'var(--red)' }} />超标</span><span><i style={{ background: 'var(--blue)', opacity: .5 }} />目标线</span></div>
      </div>

      <div className="card">
        <h3>营养构成<small className="hint">{days} 天日均</small></h3>
        <div className="row" style={{ justifyContent: 'space-around', textAlign: 'center' }}>
          {[['蛋白质', avg('protein'), 'var(--blue)'], ['碳水', avg('carb'), 'var(--orange)'], ['脂肪', avg('fat'), 'var(--red)']].map(([t, v, c]) => (
            <div key={t}><div style={{ fontSize: 22, fontWeight: 700, color: c }}>{v}<span style={{ fontSize: 12 }}>g</span></div><div className="sub">{t}</div></div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>体重<small className="hint">{ws.length ? `${days} 天 ${ws.length} 次记录` : '暂无数据，App 会自动从 Health Connect 同步'}</small></h3>
        {ws.length >= 2 && (
          <svg className="chart" viewBox={`0 0 ${W} ${H + 18}`}>
            {dates.map((d, i) => {
              const v = wByDate[d];
              if (v == null) return null;
              const x = pad + i * bw + bw / 2;
              const y = H - ((v - wMin) / Math.max(0.5, wMax - wMin)) * (H - 20) - 10;
              return <g key={d}><circle cx={x} cy={y} r="3" fill="var(--green)" /></g>;
            })}
            <polyline fill="none" stroke="var(--green)" strokeWidth="2" strokeLinecap="round"
              points={dates.map((d, i) => { const v = wByDate[d]; return v == null ? null : `${pad + i * bw + bw / 2},${H - ((v - wMin) / Math.max(0.5, wMax - wMin)) * (H - 20) - 10}`; }).filter(Boolean).join(' ')} />
          </svg>
        )}
        <div className="row" style={{ marginTop: 6 }}>
          <input type="number" id="wq" placeholder="补记体重" style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)', outline: 'none' }} />
          <button className="btn sm" onClick={async () => { const v = document.getElementById('wq').value; if (!v) return; await api('/api/weights', { method: 'POST', body: { kg: Number(v) } }); location.reload(); }}>记录</button>
        </div>
      </div>
    </div>
  );
}

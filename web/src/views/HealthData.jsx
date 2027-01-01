import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

// 指标元数据：分组展示，颜色用于趋势小图
const META = {
  sleep_min: { label: '睡眠时长', unit: '', color: '#6a5acd', fmt: (v) => `${Math.floor(v / 60)}h${Math.round(v % 60)}m` },
  resting_hr: { label: '静息心率', unit: '次/分', color: '#e05c5c' },
  hrv: { label: '心率变异性 HRV', unit: 'ms', color: '#3a8ee6' },
  hr: { label: '平均心率', unit: '次/分', color: '#ff8a65' },
  spo2: { label: '血氧饱和度', unit: '%', color: '#26a69a' },
  resp_rate: { label: '呼吸频率', unit: '次/分', color: '#5c6bc0' },
  temp: { label: '体温', unit: '℃', color: '#ef6c00' },
  skin_temp: { label: '皮肤温度', unit: '℃', color: '#ffb74d' },
  bp_sys: { label: '血压', unit: 'mmHg', color: '#c62828' },
  weight: { label: '体重', unit: 'kg', color: '#2f7bff' },
  body_fat: { label: '体脂率', unit: '%', color: '#ab47bc' },
  lean_mass: { label: '瘦体重', unit: 'kg', color: '#5c6bc0' },
  bone_mass: { label: '骨量', unit: 'kg', color: '#78909c' },
  body_water: { label: '身体水分', unit: 'kg', color: '#29b6f6' },
  bmr: { label: '基础代谢', unit: 'kcal', color: '#ffa726' },
  height: { label: '身高', unit: 'cm', color: '#8d6e63' },
  vo2max: { label: '最大摄氧量 VO2max', unit: '', color: '#66bb6a' },
  steps: { label: '步数', unit: '步', color: '#2ec46f' },
  active_kcal: { label: '活动消耗', unit: 'kcal', color: '#ff7043' },
  total_kcal: { label: '总消耗', unit: 'kcal', color: '#e64a19' },
  distance_km: { label: '距离', unit: 'km', color: '#42a5f5' },
  floors: { label: '爬楼', unit: '层', color: '#8d6e63' },
  exercise_min: { label: '运动时长', unit: '分钟', color: '#26a69a' },
};

const GROUPS = [
  { title: '睡眠', keys: ['sleep_min'] },
  { title: '心脏与恢复', keys: ['resting_hr', 'hrv', 'hr', 'spo2'] },
  { title: '血压与体能', keys: ['bp_sys', 'vo2max', 'resp_rate', 'temp', 'skin_temp'] },
  { title: '身体成分', keys: ['weight', 'body_fat', 'lean_mass', 'bone_mass', 'body_water', 'bmr', 'height'] },
  { title: '活动', keys: ['steps', 'active_kcal', 'total_kcal', 'distance_km', 'floors', 'exercise_min'] },
];

export default function HealthData() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [days, setDays] = useState(30);

  useEffect(() => {
    api(`/api/health/series?days=${days}`).then(setData).catch((e) => setErr(e.message));
  }, [days]);

  if (err) return <div className="card"><div className="err">{err}</div></div>;
  if (!data) return <div className="card"><div className="sub">加载中…</div></div>;

  const series = data.series || {};
  const allEmpty = Object.keys(META).every((k) => !series[k] || !series[k].length);

  return (
    <div>
      <div className="seg" style={{ marginBottom: 12 }}>
        {[7, 30, 90].map((d) => <button key={d} className={d === days ? 'on' : ''} onClick={() => setDays(d)}>{d} 天</button>)}
      </div>

      {allEmpty ? (
        <div className="card" style={{ textAlign: 'center' }}>
          <div className="sub" style={{ padding: '14px 0' }}>还没有同步到健康数据。</div>
          <div className="sub" style={{ paddingBottom: 10 }}>手机安装食光 APK 后，到「设置 → 连接与更新 → Health Connect」授权并同步。支持睡眠、心率、HRV、血氧、血压、体重体脂、步数、运动等。</div>
        </div>
      ) : null}

      {GROUPS.map((g) => {
        const present = g.keys.filter((k) => series[k] && series[k].length);
        if (!present.length) return null;
        return (
          <div className="card" key={g.title}>
            <h3>{g.title}</h3>
            {present.map((k) => (
              <MetricRow key={k} k={k} list={series[k]} pair={k === 'bp_sys' ? series['bp_dia'] : null} />
            ))}
          </div>
        );
      })}

      {data.updatedAt && <div className="sub" style={{ textAlign: 'center', padding: '4px 0 12px' }}>数据更新于 {String(data.updatedAt).replace('T', ' ').slice(0, 16)}</div>}
    </div>
  );
}

function fmtVal(v, m) {
  if (v == null) return '—';
  if (m.fmt) return m.fmt(v);
  if (Math.abs(v) >= 100) return Math.round(v);
  return Math.round(v * 10) / 10;
}

function MetricRow({ k, list, pair }) {
  const m = META[k] || { label: k, unit: '', color: '#2f7bff' };
  const last = list[list.length - 1];
  let valText = fmtVal(last.val, m) + (m.unit ? ' ' + m.unit : '');
  if (k === 'bp_sys') {
    const d = pair && pair.length ? pair[pair.length - 1].val : null;
    valText = `${Math.round(last.val)}${d != null ? '/' + Math.round(d) : ''}`;
  }

  // 附加信息：睡眠分期 / 心率范围 / 血氧最低值 / 运动类型
  let sub = `最近 ${list.length} 天`;
  if (k === 'sleep_min' && last.extra) {
    const e = last.extra;
    if (e.deep != null) sub = `深睡 ${Math.round(e.deep / 60 * 10) / 10}h · 浅睡 ${Math.round((e.light || 0) / 60 * 10) / 10}h · REM ${Math.round((e.rem || 0) / 60 * 10) / 10}h`;
  } else if (k === 'hr' && last.extra && last.extra.min != null) {
    sub = `最低 ${last.extra.min} · 最高 ${last.extra.max}`;
  } else if (k === 'spo2' && last.extra && last.extra.min != null) {
    sub = `最低 ${last.extra.min}%`;
  } else if (k === 'exercise_min' && last.extra && last.extra.types) {
    sub = String(last.extra.types).replace(/"/g, '');
  } else if (last.date) {
    sub = `截至 ${last.date}`;
  }

  return (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13 }}>{m.label}</div>
        <div className="sub" style={{ fontSize: 11 }}>{sub}</div>
      </div>
      <Sparkline values={list.map((x) => x.val)} color={m.color} />
      <div style={{ minWidth: 70, textAlign: 'right' }}>
        <b style={{ fontSize: 15 }}>{valText}</b>
      </div>
    </div>
  );
}

function Sparkline({ values, color }) {
  const vs = (values || []).filter((v) => typeof v === 'number').slice(-30);
  if (vs.length < 2) return <svg width="0" height="0" />;
  const min = Math.min(...vs), max = Math.max(...vs), span = Math.max(1e-6, max - min);
  const W = 64, H = 24;
  const pts = vs.map((v, i) => `${(i / (vs.length - 1)) * W},${H - 2 - ((v - min) / span) * (H - 4)}`).join(' ');
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ flex: 'none' }}>
      <polyline fill="none" stroke={color} strokeWidth="1.8" points={pts} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

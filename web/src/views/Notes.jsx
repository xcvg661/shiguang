import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, todayLocal, addDays } from '../api.js';
import { md } from '../md.js';

// 只展示饮食类总结（含老数据里的「每日总结」）
const DIET_CATS = ['饮食总结', '每日总结', '饮食'];

export default function Notes({ go }) {
  const [all, setAll] = useState([]);
  const [date, setDate] = useState(todayLocal());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [openMonths, setOpenMonths] = useState(null);
  const [cur, setCur] = useState(null);
  const [tick, setTick] = useState(0);
  const lastStatus = useRef('');

  const load = () => api('/api/summaries?days=3650').then((list) => {
    const diet = list.filter((s) => DIET_CATS.includes(s.category || '每日总结'));
    setAll(diet);
    setOpenMonths((prev) => prev || new Set(diet.length ? [String(diet[0].date).slice(0, 7)] : []));
  }).catch((e) => setErr(e.message));

  useEffect(() => { load(); }, []);

  // 后台生成任务：轮询进度。离开本页/退出 App 不影响服务端继续生成；回来时能接着看到进度并取回结果
  useEffect(() => {
    let dead = false;
    let timer = null;
    lastStatus.current = '';
    const poll = async () => {
      try {
        const r = await api('/api/ai/summary/job?date=' + date);
        if (dead) return;
        const j = r.job;
        const prev = lastStatus.current;
        if (j && j.status === 'running') {
          lastStatus.current = 'running';
          setBusy(true);
          timer = setTimeout(poll, 2000);
          return;
        }
        lastStatus.current = j ? j.status : '';
        setBusy(false);
        if (prev === 'running' && j && j.status === 'done') {
          setMsg(`${j.date} 的饮食总结已生成`);
          await load();
          if (j.summaryId) {
            try { const s = await api('/api/summaries/' + j.summaryId); if (!dead) setCur(s); } catch { /* 列表会刷新 */ }
          }
        } else if (prev === 'running' && j && j.status === 'error') {
          setErr(j.error || '生成失败');
        } else if (prev === 'running' && j && j.status === 'cancelled') {
          setMsg('已停止生成');
        }
      } catch (e) {
        if (dead) return;
        timer = setTimeout(poll, 3000); // 网络抖动或手机切后台：不打扰，稍后重试
      }
    };
    poll();
    return () => { dead = true; if (timer) clearTimeout(timer); };
  }, [date, tick]);

  const months = useMemo(() => {
    const m = new Map();
    for (const s of all) {
      const k = String(s.date).slice(0, 7);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(s);
    }
    return Array.from(m.keys()).sort((a, b) => b.localeCompare(a)).map((k) => ({ key: k, list: m.get(k) }));
  }, [all]);

  const hasToday = all.some((s) => s.date === date);

  const gen = async () => {
    if (busy) return;
    setMsg(''); setErr('');
    try {
      const r = await api('/api/ai/summary/start', { method: 'POST', body: { date } });
      if (r.job && r.job.status === 'running') setBusy(true);
      setTick((n) => n + 1); // 重新开始轮询
    } catch (e) { setErr(e.message); }
  };

  const cancel = async () => {
    try {
      await api('/api/ai/summary/cancel', { method: 'POST', body: { date } });
      setBusy(false); setMsg('已停止生成');
      setTick((n) => n + 1);
    } catch (e) { setErr(e.message); }
  };

  const open = (id) => api('/api/summaries/' + id).then(setCur).catch((e) => setErr(e.message));

  const toggleMonth = (k) => {
    const s = new Set(openMonths || []);
    if (s.has(k)) s.delete(k); else s.add(k);
    setOpenMonths(s);
  };

  const days = [-3, -2, -1, 0].map((i) => addDays(todayLocal(), i)).reverse();

  return (
    <div>
      <div className="card">
        <h3>AI 饮食总结<small className="hint">只保留饮食总结</small></h3>
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          {days.map((d) => (
            <button key={d} onClick={() => setDate(d)} style={{
              fontSize: 12, padding: '5px 10px', borderRadius: 12,
              background: d === date ? 'var(--blue)' : '#f2f4f8',
              color: d === date ? '#fff' : 'var(--ink)',
            }}>{d === todayLocal() ? '今天' : d.slice(5)}</button>
          ))}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm grow" disabled={busy} onClick={gen}>
            {busy ? '后台生成中…' : (hasToday ? `重新生成 ${date === todayLocal() ? '今天' : date.slice(5)} 的总结` : `生成 ${date === todayLocal() ? '今天' : date.slice(5)} 的饮食总结`)}
          </button>
          {busy
            ? <button className="btn sm danger" onClick={cancel}>停止生成</button>
            : <button className="btn sm ghost" onClick={() => go('chat', 'date=' + date)}>问 AI</button>}
        </div>
        <div className="sub" style={{ marginTop: 8 }}>
          {busy
            ? '生成在服务器后台进行，可以切到别的页面或退出 App，回来还能看到进度；想中途停掉就点「停止生成」。'
            : '依据这天的饮食记录、Health Connect 健康数据、Intervals.icu 训练体能和 OpenGym 动作明细，生成「每日健康简报」。点生成后会在后台进行，不用盯着页面。'}
        </div>
        {msg && <div className="sub" style={{ marginTop: 8, color: 'var(--green)' }}>{msg}</div>}
        {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      </div>

      {all.length === 0 ? (
        <div className="card" style={{ textAlign: 'center' }}>
          <span className="sub">还没有饮食总结，点上面的按钮生成一份</span>
        </div>
      ) : (
        months.map((m) => {
          const [y, mo] = m.key.split('-');
          const isOpen = openMonths ? openMonths.has(m.key) : false;
          return (
            <div className="card" key={m.key} style={{ paddingTop: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between', cursor: 'pointer', padding: '4px 0' }} onClick={() => toggleMonth(m.key)}>
                <div className="row" style={{ gap: 8 }}>
                  <span style={{ fontSize: 18 }}>{isOpen ? '📂' : '📁'}</span>
                  <b style={{ fontSize: 15 }}>{y}年{Number(mo)}月</b>
                  <span className="sub" style={{ fontSize: 12 }}>{m.list.length} 篇</span>
                </div>
                <span className="sub">{isOpen ? '收起' : '展开'}</span>
              </div>
              {isOpen && (
                <div style={{ marginTop: 4 }}>
                  {m.list.map((s) => (
                    <div className="note-item" key={s.id} onClick={() => open(s.id)}>
                      <div className="row" style={{ gap: 8, justifyContent: 'flex-start' }}>
                        <span className="sub" style={{ fontSize: 12, width: 46, flex: 'none' }}>{String(s.date).slice(5)}</span>
                        <b style={{ fontSize: 14, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title || '饮食总结'}</b>
                      </div>
                      {s.preview && <div className="sub" style={{ marginTop: 3, paddingLeft: 54, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.preview}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}

      {cur && (
        <Detail
          cur={cur}
          onClose={() => { setCur(null); load(); }}
          onAsk={() => { const d = cur.date; setCur(null); go('chat', 'date=' + d); }}
        />
      )}
    </div>
  );
}

function Detail({ cur, onClose, onAsk }) {
  const del = async () => {
    if (!confirm('删除这天的饮食总结？')) return;
    await api('/api/summaries/' + cur.id, { method: 'DELETE' });
    onClose();
  };
  return (
    <div className="mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{cur.title || '饮食总结'}<span className="x" onClick={onClose}>×</span></h2>
        <div className="sub" style={{ marginBottom: 10 }}>{cur.date} · {cur.source === 'ai' ? 'AI 生成' : '外部推送'}</div>
        <div className="md-body" dangerouslySetInnerHTML={{ __html: md(cur.content) }} />
        <div className="row" style={{ gap: 8, marginTop: 14 }}>
          <button className="btn sm danger" onClick={del}>删除</button>
          <button className="btn sm grow" onClick={onAsk}>针对这天问 AI</button>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, todayLocal, addDays } from '../api.js';
import { md } from '../md.js';

const QUICK = [
  '今天吃得怎么样？',
  '晚上还能吃点什么？',
  '蛋白质够不够？',
  '帮我安排明天的三餐',
];

// 从 hash 里取 ?date=YYYY-MM-DD
function dateFromHash() {
  const q = (location.hash.split('?')[1] || '');
  const m = /(?:^|&)date=(\d{4}-\d{2}-\d{2})/.exec(q);
  return m ? m[1] : todayLocal();
}

const keyOf = (d) => 'sg_chat_' + d;

export default function Chat() {
  const [date, setDate] = useState(dateFromHash());
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const listRef = useRef(null);

  // 切换日期时从本地恢复该日的对话
  useEffect(() => {
    try {
      const raw = localStorage.getItem(keyOf(date));
      setMsgs(raw ? JSON.parse(raw) : []);
    } catch { setMsgs([]); }
    setErr('');
  }, [date]);

  useEffect(() => {
    try { localStorage.setItem(keyOf(date), JSON.stringify(msgs.slice(-40))); } catch { /* 忽略 */ }
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [msgs, date]);

  const days = useMemo(() => [-3, -2, -1, 0].map((i) => addDays(todayLocal(), i)).reverse(), []);

  const send = async (text) => {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    const next = [...msgs, { role: 'user', content: q }];
    setMsgs(next); setInput(''); setBusy(true); setErr('');
    try {
      const r = await api('/api/ai/chat', { method: 'POST', body: { date, messages: next } });
      setMsgs([...next, { role: 'assistant', content: r.reply || '（没有返回内容）' }]);
    } catch (e) {
      setErr(e.message);
      setMsgs(next);
    }
    setBusy(false);
  };

  const clear = () => {
    if (!msgs.length) return;
    if (!confirm('清空这一天的对话？')) return;
    setMsgs([]);
    try { localStorage.removeItem(keyOf(date)); } catch { /* 忽略 */ }
  };

  return (
    <div className="chat-page">
      <div className="card" style={{ padding: '10px 14px', marginBottom: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row" style={{ gap: 6 }}>
            {days.map((d) => (
              <button key={d} onClick={() => setDate(d)} style={{
                fontSize: 12, padding: '5px 10px', borderRadius: 12,
                background: d === date ? 'var(--blue)' : '#f2f4f8',
                color: d === date ? '#fff' : 'var(--ink)',
              }}>{d === todayLocal() ? '今天' : d.slice(5)}</button>
            ))}
          </div>
          {msgs.length > 0 && <button className="btn sm ghost" style={{ padding: '5px 10px', fontSize: 12 }} onClick={clear}>清空</button>}
        </div>
        <div className="sub" style={{ marginTop: 6, fontSize: 12 }}>
          会带上 {date === todayLocal() ? '今天' : date} 的饮食记录、目标和当天总结来回答
        </div>
      </div>

      <div className="chat-list" ref={listRef}>
        {msgs.length === 0 && (
          <div className="card" style={{ textAlign: 'left' }}>
            <h3>问 AI<small className="hint">基于你的记录</small></h3>
            <div className="sub" style={{ marginBottom: 10 }}>
              可以问今天吃得怎么样、晚上还能吃什么、蛋白质够不够，或者让它帮你规划明天。如果你已经让 AI 生成过当天的饮食总结，它也会一并参考。
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {QUICK.map((q) => (
                <button key={q} className="btn sm ghost" style={{ fontSize: 12, padding: '7px 11px' }} onClick={() => send(q)}>{q}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={'bubble ' + (m.role === 'user' ? 'me' : 'ai')}>
            {m.role === 'user'
              ? m.content
              : <div className="md-body" dangerouslySetInnerHTML={{ __html: md(m.content) }} />}
          </div>
        ))}
        {busy && <div className="bubble ai"><span className="sub">正在想…</span></div>}
      </div>

      {err && <div className="err" style={{ margin: '8px 0' }}>{err}</div>}

      <div className="chat-input">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="问问今天的饮食…"
          disabled={busy}
        />
        <button className="btn" disabled={busy || !input.trim()} onClick={() => send()}>{busy ? '…' : '发送'}</button>
      </div>
    </div>
  );
}

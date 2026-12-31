import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { md } from '../md.js';

const CURL = `curl -X POST https://你的地址/api/inbox/summary \\
  -H "Authorization: Bearer 令牌" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"今日总结","content":"## 今天..."}'`;

export default function Notes() {
  const [list, setList] = useState([]);
  const [cur, setCur] = useState(null);
  const [err, setErr] = useState('');

  const load = () => api('/api/summaries?days=90').then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const open = (id) => api('/api/summaries/' + id).then(setCur).catch((e) => setErr(e.message));
  const del = async () => {
    if (!confirm('删除这条总结？')) return;
    await api('/api/summaries/' + cur.id, { method: 'DELETE' });
    setCur(null); load();
  };

  return (
    <div>
      <div className="card">
        <h3>每日总结<small className="hint">外部 AI 推送到这里</small></h3>
        {err && <div className="err">{err}</div>}
        {list.length === 0 && (
          <>
            <div className="sub" style={{ padding: '14px 0', textAlign: 'center' }}>还没有总结。<br />在设置页生成 API 令牌后，你的 NAS AI 一条命令即可推送。</div>
            <div className="code-box">{CURL}</div>
          </>
        )}
        {list.map((s) => (
          <div className="note-item" key={s.id} onClick={() => open(s.id)}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b style={{ fontSize: 14 }}>{s.title || '每日总结'}</b>
              <span className="d">{s.date}</span>
            </div>
            <div className="sub" style={{ marginTop: 2 }}>{s.preview}</div>
          </div>
        ))}
      </div>

      {cur && (
        <div className="mask" onClick={() => setCur(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <h2>{cur.title || '每日总结'}<span className="x" onClick={() => setCur(null)}>×</span></h2>
            <div className="sub" style={{ marginBottom: 8 }}>{cur.date} · 来自 {cur.source === 'external' ? '外部 AI' : cur.source}</div>
            <div className="md-body" dangerouslySetInnerHTML={{ __html: md(cur.content) }} />
            <button className="btn sm danger" style={{ marginTop: 14 }} onClick={del}>删除</button>
          </div>
        </div>
      )}
    </div>
  );
}

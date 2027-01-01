import React, { useState } from 'react';
import { downloadAndInstall } from '../updater.js';

export default function UpdateSheet({ info, onClose }) {
  const [stage, setStage] = useState('ask'); // ask | downloading | done | error
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState('');

  const start = async () => {
    setStage('downloading'); setErr('');
    try { await downloadAndInstall(info.url, setPct); setStage('done'); }
    catch (e) { setErr(String(e?.message || e)); setStage('error'); }
  };

  const notes = (info.notes || '').replace(/\r/g, '').slice(0, 400);

  return (
    <div className="mask" onClick={stage === 'downloading' ? undefined : onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>发现新版本 v{info.latest}<span className="x" onClick={onClose}>×</span></h2>
        <div className="sub">当前版本 v{info.current} → 新版本 v{info.latest}</div>
        {notes && (
          <div className="card" style={{ margin: '10px 0', background: '#f8f9fc', fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 180, overflow: 'auto' }}>{notes}</div>
        )}
        {stage === 'downloading' && (
          <div style={{ margin: '12px 0' }}>
            <div className="bar"><i style={{ width: pct + '%', background: 'var(--blue)' }} /></div>
            <div className="sub" style={{ marginTop: 6 }}>下载中 {pct}%（下载完会自动弹出安装界面）</div>
          </div>
        )}
        {stage === 'done' && <div className="sub" style={{ marginBottom: 10, color: 'var(--green)' }}>已调起安装界面，请在系统弹窗里点「安装」。</div>}
        {err && <div className="err" style={{ marginBottom: 10 }}>{err}</div>}
        {stage !== 'downloading'
          ? <button className="btn" style={{ width: '100%' }} onClick={start}>{stage === 'done' || stage === 'error' ? '重新下载安装' : '立即更新'}</button>
          : <div className="sub" style={{ textAlign: 'center' }}>请稍候，下载期间不要切走…</div>}
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import Home from './views/Home.jsx';
import Add from './views/Add.jsx';
import Stats from './views/Stats.jsx';
import Notes from './views/Notes.jsx';
import Settings from './views/Settings.jsx';

const TABS = [
  { k: 'home', t: '首页', icon: '🏠' },
  { k: 'stats', t: '趋势', icon: '📈' },
  { k: 'add', t: '', icon: '＋' },
  { k: 'notes', t: '总结', icon: '📝' },
  { k: 'settings', t: '设置', icon: '⚙️' },
];

export default function App() {
  const [user, setUser] = useState(null);
  const [tab, setTab] = useState('home');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api('/api/me').then((u) => { setUser(u); setReady(true); }).catch(() => { setToken(''); setReady(true); });
  }, []);

  useEffect(() => {
    const on = () => setTab((location.hash.replace('#/', '') || 'home').split('?')[0]);
    on();
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const go = (k) => { location.hash = '#/' + k; };

  if (!ready) return <div className="center">加载中…</div>;
  if (!user) return <Login onOk={setUser} />;

  return (
    <div className="app">
      <div className="page">
        {tab === 'home' && <Home go={go} />}
        {tab === 'stats' && <Stats />}
        {tab === 'add' && <Add go={go} />}
        {tab === 'notes' && <Notes />}
        {tab === 'settings' && <Settings user={user} onLogout={() => { setToken(''); setUser(null); }} />}
      </div>
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.k} className={t.k === 'add' ? 'add' : tab === t.k ? 'on' : ''} onClick={() => go(t.k)}>
            <span className="ic">{t.icon}</span>
            {t.t && <span className="lb">{t.t}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Login({ onOk }) {
  const [mode, setMode] = useState('login');
  const [regOpen, setRegOpen] = useState(true);
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { fetch('/api/config').then((r) => r.json()).then((j) => setRegOpen(j.registration_open)).catch(() => {}); }, []);

  const submit = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api(`/api/${mode === 'login' ? 'login' : 'register'}`, { method: 'POST', body: { username: u.trim(), password: p } });
      setToken(r.token);
      onOk(await api('/api/me'));
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="app login">
      <div className="logo">食光<small>记下每餐，营养一目了然 · 数据在你自己的 NAS 上</small></div>
      <input placeholder="用户名" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" />
      <input placeholder="密码" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" onKeyDown={(e) => e.key === 'Enter' && submit()} />
      {err && <div className="err">{err}</div>}
      <button className="btn" disabled={busy || !u || p.length < 6} onClick={submit}>
        {mode === 'login' ? '登录' : '注册并登录'}
      </button>
      {regOpen && (
        <div className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
          {mode === 'login' ? '没有账号？注册一个' : '已有账号？去登录'}
        </div>
      )}
    </div>
  );
}

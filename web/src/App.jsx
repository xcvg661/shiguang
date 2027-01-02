import React, { useEffect, useRef, useState } from 'react';
import { api, getToken, setToken, getServer, setServer, isNative } from './api.js';
import { hcStatus, hcSync } from './health.js';
import { checkUpdate } from './updater.js';
import UpdateSheet from './views/Update.jsx';
import Home from './views/Home.jsx';
import Add from './views/Add.jsx';
import Stats from './views/Stats.jsx';
import Notes from './views/Notes.jsx';
import Chat from './views/Chat.jsx';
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
  const [upd, setUpd] = useState(null);

  // Android App 启动后自动检查新版本：每天最多提醒一次，避免每次打开都弹
  useEffect(() => {
    if (!isNative()) return;
    const t = setTimeout(async () => {
      try {
        const today = new Date().toISOString().slice(0, 10);
        if (localStorage.getItem('sg_upd_prompt') === today) return;
        const r = await checkUpdate();
        if (r?.hasUpdate) {
          localStorage.setItem('sg_upd_prompt', today);
          setUpd(r);
        }
      } catch { /* 网络不通就静默 */ }
    }, 3000);
    return () => clearTimeout(t);
  }, []);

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

  // 切换底部标签时回到页面顶部，否则会保留上一页的滚动位置（点「设置」时顶部标签栏会被顶出屏幕）
  const pageRef = useRef(null);
  const prevTabRef = useRef(null);
  useEffect(() => {
    if (prevTabRef.current !== null && prevTabRef.current !== tab) {
      if (pageRef.current) pageRef.current.scrollTop = 0;
      window.scrollTo(0, 0);
    }
    prevTabRef.current = tab;
  }, [tab]);

  // Android App：打开 / 回到前台时自动同步 Health Connect（已授权才读）
  useEffect(() => {
    if (!user || !isNative()) return;
    let running = false;
    const run = async () => {
      if (running) return; running = true;
      try { const st = await hcStatus(); if (st.status === 'available' && (st.grantedCount > 0 || st.granted)) await hcSync(30); } catch { /* 静默 */ }
      running = false;
    };
    run();
    const onVis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [user]);

  const go = (k, q) => { location.hash = '#/' + k + (q ? '?' + q : ''); };

  if (!ready) return <div className="center">加载中…</div>;
  if (!user) return <Login onOk={setUser} />;

  return (
    <div className="app">
      <div className="page" ref={pageRef}>
        <ErrorBoundary key={tab} onReset={() => go('home')}>
          {tab === 'home' && <Home go={go} />}
          {tab === 'stats' && <Stats />}
          {tab === 'add' && <Add go={go} />}
          {tab === 'notes' && <Notes go={go} />}
          {tab === 'chat' && <Chat go={go} />}
          {tab === 'settings' && <Settings user={user} onLogout={() => { setToken(''); setUser(null); }} />}
        </ErrorBoundary>
      </div>
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.k} className={t.k === 'add' ? 'add' : (tab === t.k || (t.k === 'notes' && tab === 'chat')) ? 'on' : ''} onClick={() => go(t.k)}>
            <span className="ic">{t.icon}</span>
            {t.t && <span className="lb">{t.t}</span>}
          </button>
        ))}
      </nav>
      {upd && <UpdateSheet info={upd} onClose={() => setUpd(null)} />}
    </div>
  );
}

function Login({ onOk }) {
  const [mode, setMode] = useState('login');
  const [regOpen, setRegOpen] = useState(true);
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [srv, setSrv] = useState(getServer());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const native = isNative();

  useEffect(() => {
    const base = native ? getServer() : '';
    if (native && !base) return;
    fetch(base + '/api/config').then((r) => r.json()).then((j) => setRegOpen(j.registration_open)).catch(() => {});
  }, []);

  const submit = async () => {
    setErr('');
    if (native) {
      const v = srv.trim();
      if (!/^https?:\/\//.test(v)) { setErr('请先填 NAS 地址，如 http://192.168.1.10:8787'); return; }
      setServer(v);
    }
    setBusy(true);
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
      {native && (
        <input placeholder="NAS 地址，如 http://192.168.1.10:8787" value={srv} onChange={(e) => setSrv(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" />
      )}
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

class ErrorBoundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="card" style={{ marginTop: 30 }}>
        <h3>页面出错了</h3>
        <div className="sub" style={{ marginBottom: 12 }}>{String(this.state.err?.message || this.state.err)}</div>
        <button className="btn sm" onClick={() => { this.setState({ err: null }); this.props.onReset && this.props.onReset(); }}>返回首页</button>
      </div>
    );
  }
}

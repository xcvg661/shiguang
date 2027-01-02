import React, { useEffect, useState } from 'react';
import { api, setToken, getToken, getServer, setServer, isNative } from '../api.js';
import { hcStatus, hcRequest, hcRevoke, hcOpenSettings, hcSync, hcLast } from '../health.js';
import { checkUpdate, currentVersion, updatePlugin } from '../updater.js';
import UpdateSheet from './Update.jsx';

const GOALS = [['lose', '减脂'], ['maintain', '保持'], ['gain', '增肌']];
const ACTS = [[1.2, '久坐少动'], [1.375, '轻度活动'], [1.5, '中等偏低'], [1.55, '中度活动'], [1.725, '高强度'], [1.9, '专业训练']];;

async function exportJson(path, name) {
  const data = await api(path);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function Settings({ user, onLogout }) {
  const [tab, setTab] = useState('me');
  const [showPw, setShowPw] = useState(false);
  return (
    <div>
      <div className="seg" style={{ marginBottom: 12 }}>
        {[['me', '我的档案'], ['ai', 'AI 服务'], ['data', '数据与接入'], ['conn', '连接与更新']].map(([k, t]) => (
        <button key={k} className={k === tab ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
      ))}
      </div>
      {tab === 'me' && <Profile />}
      {tab === 'ai' && <Ai />}
      {tab === 'data' && <Data user={user} />}
      {tab === 'conn' && <Connect />}
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div><b>{user.username}</b>{user.is_admin ? <span className="sub"> · 管理员</span> : ''}</div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm ghost" onClick={() => setShowPw(true)}>修改密码</button>
            <button className="btn sm ghost" onClick={async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); setToken(''); onLogout(); }}>退出登录</button>
          </div>
        </div>
      </div>
      {showPw && <PwSheet close={() => setShowPw(false)} />}
    </div>
  );
}

function AppUpdate() {
  const [cur, setCur] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);

  useEffect(() => { currentVersion().then((c) => setCur(c)).catch(() => {}); }, []);

  const check = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await checkUpdate();
      if (r.error) setMsg(r.error);
      else if (r.hasUpdate) setInfo(r);
      else setMsg(`已是最新版本（v${r.current}）`);
    } catch (e) { setMsg('检查失败：' + String(e?.message || e)); }
    setBusy(false);
  };

  if (!updatePlugin()) return null; // 网页版无需手动更新，NAS 镜像自动/手动更新
  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <b>应用更新</b>
          <div className="sub">当前版本 v{cur?.versionName || '…'} · 有新版时会弹窗提示</div>
          {msg && <div className="sub" style={{ marginTop: 4 }}>{msg}</div>}
        </div>
        <button className="btn sm ghost" disabled={busy} onClick={check}>{busy ? <span className="spin" /> : '检查更新'}</button>
      </div>
      {info && <UpdateSheet info={info} onClose={() => setInfo(null)} />}
    </div>
  );
}

function PwSheet({ close }) {
  const [oldPw, setOldPw] = useState('');
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setMsg('');
    if (pw1.length < 6) { setMsg('新密码至少 6 位'); return; }
    if (pw1 !== pw2) { setMsg('两次输入的新密码不一致'); return; }
    setBusy(true);
    try {
      await api('/api/me/password', { method: 'PUT', body: { old_password: oldPw, new_password: pw1 } });
      setMsg('密码已修改，其它设备会自动下线');
      setTimeout(close, 1200);
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };

  return (
    <div className="mask" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>修改密码<span className="x" onClick={close}>×</span></h2>
        <input type="password" placeholder="当前密码" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoComplete="current-password"
          style={{ width: '100%', padding: '12px 13px', borderRadius: 12, border: '1px solid var(--line)', marginBottom: 10, outline: 'none' }} />
        <input type="password" placeholder="新密码（至少 6 位）" value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password"
          style={{ width: '100%', padding: '12px 13px', borderRadius: 12, border: '1px solid var(--line)', marginBottom: 10, outline: 'none' }} />
        <input type="password" placeholder="再输一遍新密码" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password"
          style={{ width: '100%', padding: '12px 13px', borderRadius: 12, border: '1px solid var(--line)', marginBottom: 10, outline: 'none' }} />
        {msg && <div className="sub" style={{ marginBottom: 10 }}>{msg}</div>}
        <button className="btn" style={{ width: '100%' }} disabled={busy || !oldPw || !pw1 || !pw2} onClick={save}>
          {busy ? <span className="spin" /> : '确认修改'}
        </button>
      </div>
    </div>
  );
}

function Profile() {
  const [p, setP] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = () => api('/api/profile').then((r) => { setP(r); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (!p) return <div className="card" style={{ textAlign: 'center' }}>{err ? <><div className="err">{err}</div><button className="btn sm" style={{ marginTop: 8 }} onClick={load}>重试</button></> : <span className="sub">加载中…</span>}</div>;
  const set = (k, v) => setP({ ...p, [k]: v });

  const save = async (recalc) => {
    setMsg('');
    try {
      const r = await api('/api/profile', { method: 'PUT', body: { ...p, recalc } });
      setP(r);
      setMsg(recalc ? '目标已重新计算' : '已保存');
      setTimeout(() => setMsg(''), 1800);
    } catch (e) { setMsg(e.message); }
  };

  return (
    <>
      <div className="card">
        <h3>基本信息</h3>
        <div className="field"><label>性别</label>
          <select value={p.sex} onChange={(e) => set('sex', e.target.value)}>
            <option value="male">男</option><option value="female">女</option>
          </select></div>
        <div className="field"><label>年龄</label><input type="number" value={p.age ?? ''} onChange={(e) => set('age', e.target.value)} /><span className="unit">岁</span></div>
        <div className="field"><label>身高</label><input type="number" value={p.height ?? ''} onChange={(e) => set('height', e.target.value)} /><span className="unit">cm</span></div>
        <div className="field"><label>体重</label><input type="number" step="0.1" value={p.weight ?? ''} onChange={(e) => set('weight', e.target.value)} /><span className="unit">kg</span></div>
      </div>

      <div className="card">
        <h3>目标</h3>
        <div className="field"><label>方向</label>
          <select value={p.goal} onChange={(e) => set('goal', e.target.value)}>{GOALS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
        <div className="field"><label>活动量</label>
          <select value={p.activity} onChange={(e) => set('activity', Number(e.target.value))}>{ACTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
        <div className="field"><label>每日热量</label><input type="number" value={p.kcal_target ?? ''} onChange={(e) => set('kcal_target', e.target.value)} /><span className="unit">kcal</span></div>
        <div className="cand-grid" style={{ marginTop: 10 }}>
          {[['protein_target', '蛋白 g'], ['carb_target', '碳水 g'], ['fat_target', '脂肪 g']].map(([k, t]) => (
            <label key={k}>{t}<input type="number" value={p[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></label>
          ))}
        </div>
        {msg && <div className="sub" style={{ marginTop: 8, color: 'var(--green)' }}>{msg}</div>}
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn ghost sm grow" onClick={() => save(true)}>按身高体重自动算</button>
          <button className="btn sm grow" onClick={() => save(false)}>保存</button>
        </div>
      </div>

      <WeightCard p={p} onSaved={setP} />
    </>
  );
}

function WeightCard({ p, onSaved }) {
  const [list, setList] = useState([]);
  const [kg, setKg] = useState('');
  const [bf, setBf] = useState('');
  const load = () => api('/api/weights?days=30').then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  const add = async () => {
    if (!kg) return;
    await api('/api/weights', { method: 'POST', body: { kg: Number(kg), body_fat: bf === '' ? null : Number(bf) } });
    setKg(''); setBf('');
    const r = await api('/api/profile', { method: 'PUT', body: { weight: Number(kg) } });
    onSaved(r);
    load();
  };
  return (
    <div className="card">
      <h3>体重记录<small className="hint">Android App 会自动从 Health Connect 同步</small></h3>
      <div className="row" style={{ gap: 8 }}>
        <input type="number" step="0.1" placeholder="kg" value={kg} onChange={(e) => setKg(e.target.value)} style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)' }} />
        <input type="number" step="0.1" placeholder="体脂%" value={bf} onChange={(e) => setBf(e.target.value)} style={{ width: 80, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)' }} />
        <button className="btn sm" onClick={add}>记</button>
      </div>
      <div style={{ marginTop: 10 }}>
        {list.slice(-8).reverse().map((w) => (
          <div className="row" key={w.date} style={{ justifyContent: 'space-between', padding: '6px 2px', borderTop: '1px solid var(--line)', fontSize: 13 }}>
            <span className="sub">{w.date}</span>
            <span>{w.kg} kg{w.body_fat ? ` · ${w.body_fat}%` : ''} <span className="sub">{w.source === 'manual' ? '手动' : '同步'}</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Ai() {
  const [c, setC] = useState(null);
  const [f, setF] = useState({ baseUrl: '', model: '', visionModel: '', apiKey: '' });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [models, setModels] = useState([]);
  const [mBusy, setMBusy] = useState(false);

  const load = () => api('/api/ai/config').then((r) => { setC(r); setF({ baseUrl: r.baseUrl, model: r.model, visionModel: r.visionModel, apiKey: '' }); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (!c) return <div className="card" style={{ textAlign: 'center' }}>{err ? <><div className="err">{err}</div><button className="btn sm" style={{ marginTop: 8 }} onClick={load}>重试</button></> : <span className="sub">加载中…</span>}</div>;
  const set = (k, v) => setF({ ...f, [k]: v });

  const pullModels = async () => {
    setMBusy(true); setMsg('');
    try {
      const r = await api('/api/ai/models', { method: 'POST', body: { baseUrl: f.baseUrl, apiKey: f.apiKey || undefined } });
      setModels(r.models || []);
      setMsg(`拉取到 ${r.count} 个模型：下面两个下拉框选一个即可，也可以直接在上面手填。`);
      // 模型列表拿来后自动填一个看起来合适的文本模型（仅当当前为空时）
      if (!f.model && r.models && r.models.length) {
        const def = r.models.find((m) => !/embed|tts|bge-|rerank/i.test(m)) || r.models[0];
        setF((prev) => ({ ...prev, model: def }));
      }
    } catch (e) { setMsg('拉取模型失败：' + e.message); }
    setMBusy(false);
  };

  const PRESETS = [
    { t: 'Kimi（月之暗面）', u: 'https://api.moonshot.cn/v1', m: 'moonshot-v1-8k', v: 'moonshot-v1-8k-vision-preview' },
    { t: 'DeepSeek', u: 'https://api.deepseek.com/v1', m: 'deepseek-chat', v: '' },
    { t: '通义千问', u: 'https://dashscope.aliyuncs.com/compatible-mode/v1', m: 'qwen-plus', v: 'qwen-vl-plus' },
    { t: '智谱 GLM', u: 'https://open.bigmodel.cn/api/paas/v4', m: 'glm-4-flash', v: 'glm-4v-flash' },
    { t: 'OpenAI', u: 'https://api.openai.com/v1', m: 'gpt-4o-mini', v: 'gpt-4o-mini' },
    { t: '硅基流动', u: 'https://api.siliconflow.cn/v1', m: 'Qwen/Qwen2.5-7B-Instruct', v: 'Qwen/Qwen2-VL-7B-Instruct' },
  ];

  const save = async () => {
    setBusy(true); setMsg('');
    try {
      const body = { baseUrl: f.baseUrl, model: f.model, visionModel: f.visionModel };
      if (f.apiKey) body.apiKey = f.apiKey;
      await api('/api/ai/config', { method: 'PUT', body });
      setC(await api('/api/ai/config'));
      setF({ ...f, apiKey: '' });
      setMsg('已保存');
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await api('/api/ai/test', {
        method: 'POST',
        body: { baseUrl: f.baseUrl, model: f.model, visionModel: f.visionModel, apiKey: f.apiKey || undefined },
      });
      setMsg('连通正常：' + r.reply);
    } catch (e) { setMsg('失败：' + e.message); }
    setBusy(false);
  };

  return (
    <>
      <div className="card">
        <h3>服务商预设<small className="hint">{c.ready ? '已配置' : '未配置'}</small></h3>
        <div className="preset-grid">
          {PRESETS.map((x) => <button key={x.t} className="btn sm ghost" style={{ padding: '10px 8px', fontSize: 13, textAlign: 'center' }} onClick={() => setF({ ...f, baseUrl: x.u, model: x.m, visionModel: x.v })}>{x.t}</button>)}
        </div>
      </div>
      <div className="card">
        <div className="field"><label>接口地址</label><input value={f.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} placeholder="https://api.moonshot.cn/v1" /></div>
        <div className="field"><label>文本模型</label><input value={f.model} onChange={(e) => set('model', e.target.value)} placeholder="moonshot-v1-8k" /></div>
        <div className="field"><label>视觉模型</label><input value={f.visionModel} onChange={(e) => set('visionModel', e.target.value)} placeholder="识图用，可留空" /></div>
        <div className="field"><label>API Key</label><input type="password" value={f.apiKey} onChange={(e) => set('apiKey', e.target.value)} placeholder={c.hasKey ? '已保存，留空则用已保存的 Key' : 'sk-...'} /></div>
        <button className="btn ghost sm" style={{ width: '100%', marginTop: 12 }} disabled={mBusy || !f.baseUrl.trim()} onClick={pullModels}>
          {mBusy ? <span className="spin" /> : (models.length ? `重新拉取模型列表（已有 ${models.length} 个）` : '拉取模型列表')}
        </button>
        {models.length > 0 && (
          <div style={{ marginTop: 10, padding: '10px', background: '#f8f9fc', borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label className="sub" style={{ fontSize: 12 }}>从列表选择文本模型：
              <select value={models.includes(f.model) ? f.model : ''} onChange={(e) => e.target.value && set('model', e.target.value)}
                style={{ width: '100%', marginTop: 5, padding: '9px 10px', borderRadius: 8, border: '1px solid var(--line)', background: '#fff' }}>
                <option value="">— 请选择（共 {models.length} 个）—</option>
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label className="sub" style={{ fontSize: 12 }}>从列表选择视觉模型（拍照识图用）：
              <select value={models.includes(f.visionModel) ? f.visionModel : ''} onChange={(e) => set('visionModel', e.target.value)}
                style={{ width: '100%', marginTop: 5, padding: '9px 10px', borderRadius: 8, border: '1px solid var(--line)', background: '#fff' }}>
                <option value="">— 不指定 / 请选择 —</option>
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </div>
        )}
        {msg && <div className="sub" style={{ marginTop: 8 }}>{msg}</div>}
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn ghost sm grow" disabled={busy} onClick={test}>测试连通</button>
          <button className="btn sm grow" disabled={busy} onClick={save}>保存</button>
        </div>
        <div className="sub" style={{ marginTop: 10 }}>Key 只存在 NAS 后端的数据库里，所有设备共用一套，不会下发到浏览器明文保存。</div>
      </div>
    </>
  );
}

function Data({ user }) {
  const [tokens, setTokens] = useState([]);
  const [newTok, setNewTok] = useState('');
  const [label, setLabel] = useState('');
  const [openReg, setOpenReg] = useState(true);
  const [err, setErr] = useState('');
  const [mcpCfg, setMcpCfg] = useState('');
  const [copied, setCopied] = useState(false);
  const setMsgCopy = () => { setCopied(true); setTimeout(() => setCopied(false), 1500); };

  const load = () => api('/api/tokens').then(setTokens).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    api('/api/me').then((m) => setOpenReg(m.registration_open)).catch(() => {});
  }, []);

  const create = async (lbl) => {
    try {
      const r = await api('/api/tokens', { method: 'POST', body: { label: lbl || label.trim() || '个人访问令牌' } });
      setNewTok(r.token); setLabel(''); load();
      return r.token;
    } catch (e) { setErr(e.message); return ''; }
  };
  const genMcpConfig = async () => {
    const t = await create('MCP客户端');
    if (!t) return;
    const url = `${base}/mcp`;
    const cfg = JSON.stringify({ mcpServers: { shiguang: { type: 'http', url, headers: { Authorization: `Bearer ${t}` } } } }, null, 2);
    setMcpCfg(cfg);
  };
  const revoke = async (t) => {
    if (!confirm('撤销这个令牌？使用它的客户端（如 MCP）将立即无法访问。')) return;
    try {
      await api('/api/tokens/' + (t.id ?? t.token), { method: 'DELETE' });
      setMcpCfg(''); load();
    } catch (e) { setErr(e.message); }
  };
  const toggleReg = async () => {
    try { const r = await api('/api/users/openreg', { method: 'PUT', body: { open: !openReg } }); setOpenReg(r.open); }
    catch (e) { setErr(e.message); }
  };

  const base = getServer() || location.origin;
  const curl = `curl -X POST ${base}/api/inbox/summary \\
  -H "Authorization: Bearer 你的令牌" \\
  -H "Content-Type: application/json" \\
  -d '{
    "date": "2026-12-31",
    "title": "今日总结",
    "content": "## 饮食\\n今天摄入 1850 kcal，蛋白质达标。\\n\\n## 建议\\n- 晚餐补一份绿叶菜"
  }'`;

  return (
    <>
      <div className="card">
        <h3>MCP 服务（供 AI 客户端直接调用）<small className="hint">Streamable HTTP</small></h3>
        <div className="sub">MCP 地址（支持 Claude Code、Cursor、Cherry Studio、LM Studio 等支持 Streamable HTTP 的客户端）：</div>
        <div className="code-box" onClick={() => navigator.clipboard?.writeText(`${base}/mcp`)}>{`${base}/mcp`}</div>
        <div className="sub">点上面地址可复制。手机上用的话，把地址换成你手机能访问的地址（如域名 https://你的域名/mcp）。</div>
        <button className="btn sm" style={{ marginTop: 10 }} onClick={genMcpConfig}>一键生成 MCP 配置（含新令牌）</button>
        {mcpCfg && (
          <>
            <div className="sub" style={{ marginTop: 8 }}>复制下面整段配置，粘贴到支持 mcpServers 的客户端配置文件里（<b>含令牌，等同于密码，请妥善保管</b>）：</div>
            <div className="code-box" onClick={() => { navigator.clipboard?.writeText(mcpCfg); setMsgCopy(); }}>{mcpCfg}</div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(mcpCfg)}>复制配置</button>
              {copied && <span className="sub" style={{ alignSelf: 'center', color: 'var(--green)' }}>已复制</span>}
            </div>
          </>
        )}
        <div className="sub" style={{ marginTop: 10 }}>
          AI 可直接调用的 9 个工具：查某天/近段营养与目标对比、搜食物库、查体重、查 Health Connect 健康指标（睡眠/HRV/心率等）、查历史总结、查个人目标、记录一条饮食、推送一条总结。无时间限制，撤销对应令牌即失效。
        </div>
      </div>

      <div className="card">
        <h3>个人访问令牌<small className="hint">长期有效 · MCP 与脚本通用</small></h3>
        {err && <div className="err">{err}</div>}
        {tokens.map((t) => (
          <div className="row" key={t.id || t.token} style={{ justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
            <div><div style={{ fontSize: 13 }}>{t.label}</div><div className="sub">{t.token} · {String(t.created_at || '').slice(0, 10)}</div></div>
            <button className="btn sm danger" onClick={() => revoke(t)}>撤销</button>
          </div>
        ))}
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="用途备注（如：Claude、NAS AI）" style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', fontSize: 13 }} />
          <button className="btn sm" disabled={false} onClick={() => create()}>生成新令牌</button>
        </div>
        {newTok && (
          <>
            <div className="sub" style={{ marginTop: 10 }}>新令牌（只显示这一次，请立刻复制保存）：</div>
            <div className="code-box" onClick={() => { navigator.clipboard?.writeText(newTok); setMsgCopy(); }}>{newTok}</div>
          </>
        )}
      </div>

      <div className="card">
        <h3>脚本推送格式</h3>
        <div className="sub">你的 NAS AI 或飞书机器人，用个人访问令牌一条 curl 即可推送：</div>
        <div className="code-box">{curl}</div>
        <div className="sub">content 支持 Markdown。date 与 category（如 工作/健康/日报）留空会自动处理。</div>
      </div>

      {user.is_admin === true && (
        <div className="card">
          <h3>实例设置</h3>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div><div style={{ fontSize: 14 }}>允许新用户注册</div><div className="sub">关掉后只有你注册的账号能进</div></div>
            <button className={'btn sm ' + (openReg ? '' : 'ghost')} onClick={toggleReg}>{openReg ? '已开启' : '已关闭'}</button>
          </div>
        </div>
      )}

      <div className="card">
        <h3>数据导出</h3>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm ghost grow" onClick={() => exportJson('/api/export/day?date=' + new Date().toISOString().slice(0, 10), 'shiguang-day.json').catch((e) => setErr(e.message))}>导出今日 JSON</button>
          <button className="btn sm ghost grow" onClick={() => exportJson('/api/stats?from=2000-01-01&to=2999-12-31', 'shiguang-stats.json').catch((e) => setErr(e.message))}>导出全部统计</button>
        </div>
        <div className="sub" style={{ marginTop: 10 }}>完整备份直接拷贝 NAS 上的 data 目录即可（含数据库与照片）。</div>
      </div>
    </>
  );
}

// Intervals.icu：训练与体能数据（CTL/ATL/TSB、睡眠评分、负荷、FTP）
function Intervals() {
  const [c, setC] = useState(null);
  const [athleteId, setAthleteId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api('/api/intervals/config').then((r) => {
    setC(r); setAthleteId(r.athleteId || ''); setApiKey(''); setErr('');
  }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const save = async () => {
    setBusy(true); setMsg(''); setErr('');
    try {
      const body = { athleteId: athleteId.trim() };
      if (apiKey) body.apiKey = apiKey.trim();
      await api('/api/intervals/config', { method: 'PUT', body });
      setApiKey('');
      setC(await api('/api/intervals/config'));
      setMsg('已保存');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const test = async () => {
    setBusy(true); setMsg(''); setErr('');
    try {
      const r = await api('/api/intervals/test', { method: 'POST' });
      const i = r.info || {};
      setMsg(`连接正常：${i.name || '运动员'}${i.ftp ? ` · 骑行 FTP ${i.ftp} W` : ''}${i.restingHr ? ` · 静息心率 ${i.restingHr}` : ''}`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="card">
      <h3>Intervals.icu<small className="hint">{c?.ready ? '已连接' : '未配置'}</small></h3>
      <div className="sub" style={{ marginBottom: 10 }}>
        接入后，每日总结会额外带上体能（CTL/ATL/TSB）、睡眠评分、训练负荷与强度系数、FTP 等。在 intervals.icu → 头像 → Settings → API 里能看到 Athlete ID 与 API Key。
      </div>
      <div className="field"><label>Athlete ID</label><input value={athleteId} onChange={(e) => setAthleteId(e.target.value)} placeholder="i778068" /></div>
      <div className="field"><label>API Key</label><input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={c?.hasKey ? '已保存，留空则不修改' : '在 Settings → API 生成'} /></div>
      {msg && <div className="sub" style={{ marginTop: 8, color: 'var(--green)' }}>{msg}</div>}
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn ghost sm grow" disabled={busy || !c?.ready} onClick={test}>测试连接</button>
        <button className="btn sm grow" disabled={busy} onClick={save}>保存</button>
      </div>
    </div>
  );
}

// OpenGym：力量训练明细（动作、组数、重量、次数）
function Opengym() {
  const [c, setC] = useState(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api('/api/opengym/config').then((r) => {
    setC(r); setBaseUrl(r.baseUrl || ''); setName(r.name || ''); setPassword(''); setErr('');
  }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const save = async () => {
    setBusy(true); setMsg(''); setErr('');
    try {
      const body = { baseUrl: baseUrl.trim(), name: name.trim() };
      if (password) body.password = password;
      await api('/api/opengym/config', { method: 'PUT', body });
      setPassword('');
      setC(await api('/api/opengym/config'));
      setMsg('已保存');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const test = async () => {
    setBusy(true); setMsg(''); setErr('');
    try {
      const r = await api('/api/opengym/test', { method: 'POST' });
      const i = r.info || {};
      setMsg(`连接正常：共 ${i.workouts} 条训练记录${i.lastWorkout ? ` · 最近一次 ${i.lastWorkout}` : ''}${i.lastWeight != null ? ` · 体重 ${i.lastWeight} kg` : ''}`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="card">
      <h3>OpenGym<small className="hint">{c?.ready ? '已连接' : '未配置'}</small></h3>
      <div className="sub" style={{ marginBottom: 10 }}>
        接入后，每日总结会额外带上力量训练的具体动作、组数、重量和次数。填 openGym 的登录用户名与密码即可（服务端会自动换取会话，约 90 天有效）。
      </div>
      <div className="field"><label>地址</label><input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://192.168.1.8:8095" /></div>
      <div className="field"><label>用户名</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="xcvg" /></div>
      <div className="field"><label>密码</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={c?.hasPassword ? '已保存，留空则不修改' : '登录密码'} /></div>
      {msg && <div className="sub" style={{ marginTop: 8, color: 'var(--green)' }}>{msg}</div>}
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn ghost sm grow" disabled={busy || !c?.ready} onClick={test}>测试连接</button>
        <button className="btn sm grow" disabled={busy} onClick={save}>保存</button>
      </div>
    </div>
  );
}

function Connect() {
  const native = isNative();
  return (
    <>
      <ServerUpdate />
      {updatePlugin() && <div className="card"><AppUpdate /></div>}
      <HealthConnect native={native} />
      <Intervals />
      <Opengym />
    </>
  );
}

// 服务端（NAS 上的 Docker 容器）自更新
function ServerUpdate() {
  const [info, setInfo] = useState(null);
  const [state, setState] = useState('idle'); // idle | has | updating | error
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => api('/api/system/info').then((r) => {
    setInfo(r);
    if (r.lastError) setErr(`上次更新失败已自动回退（${r.lastError.version || ''}）：${r.lastError.reason || '原因未知'}`);
  }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const check = async () => {
    setMsg('检查中…'); setErr(''); setState('idle');
    try {
      const r = await api('/api/system/check', { method: 'POST' });
      if (r.error) { setErr(r.error); setMsg(''); return; }
      setInfo((s) => ({ ...(s || {}), canSelfUpdate: r.canSelfUpdate, latest: r.latest }));
      if (r.hasUpdate) { setState('has'); setMsg(`发现新版本 v${r.latest}（当前 v${r.current}）`); }
      else setMsg(`已是最新版本（v${r.current}）`);
    } catch (e) { setErr(e.message); setMsg(''); }
  };

  const doUpdate = async () => {
    if (!confirm('将从 GitHub 下载新版本程序包（自动备份数据库，失败自动回退），切换时服务短暂中断几秒。继续吗？')) return;
    setState('updating'); setMsg('正在下载并校验新版本…'); setErr('');
    let targetVer = '';
    try {
      const r = await api('/api/system/update', { method: 'POST' });
      targetVer = r.target || '';
    } catch (e) { setErr('更新失败：' + e.message); setState('error'); setMsg(''); return; }
    setMsg(`v${targetVer} 已下载备份完成，正在切换重启（几秒）…`);
    const t0 = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - t0 > 180000) {
        clearInterval(timer);
        setErr('更新超时，请刷新页面确认服务器状态');
        setState('error');
        return;
      }
      try {
        const r = await fetch((getServer() || '') + '/api/system/info', { headers: { Authorization: 'Bearer ' + (getToken() || '') } });
        if (!r.ok) return;
        const j = await r.json();
        if (j.version === targetVer) {
          clearInterval(timer);
          setMsg(`已更新到 v${j.version}，即将刷新页面…`);
          setTimeout(() => location.reload(), 1000);
        } else if (Date.now() - t0 > 12000) {
          // 服务已恢复但版本仍是旧的 → 说明新版本启动失败已自动回滚
          clearInterval(timer);
          const reason = j.lastError?.reason ? `：${j.lastError.reason}` : '';
          setErr(`已自动回退到 v${j.version}（新版本未能启动${reason}）`);
          setState('error');
        } else {
          setMsg('服务器已重新上线，确认版本中…');
        }
      } catch { /* 等下次轮询 */ }
    }, 2000);
  };

  if (!info) return <div className="card"><h3>服务器更新</h3><div className="sub">{err || '加载中…'}</div></div>;

  return (
    <div className="card">
      <h3>服务器更新<small className="hint">NAS 上的食光后端</small></h3>
      <div className="sub">当前版本 v{info.version} · {info.canSelfUpdate ? '支持 App 内一键更新（免 Docker 权限）' : '容器模式'}</div>
      {!info.canSelfUpdate && (
        <div className="sub" style={{ marginTop: 4 }}>当前服务不是通过内置入口启动，请更新容器一次后即可在 App 内更新：在 NAS 上执行 docker compose pull && docker compose up -d。</div>
      )}
      {msg && <div className="sub" style={{ marginTop: 8, color: state === 'has' ? 'var(--blue)' : undefined }}>{msg}</div>}
      {err && <div className="err" style={{ marginTop: 6 }}>{err}</div>}
      {state === 'updating' && <div className="bar" style={{ marginTop: 10 }}><i style={{ width: '60%', background: 'var(--blue)' }} /></div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn ghost sm grow" disabled={state === 'updating'} onClick={check}>检查服务器更新</button>
        {(state === 'has' || state === 'error') && info.canSelfUpdate && (
          <button className="btn sm grow" disabled={state === 'updating'} onClick={doUpdate}>一键更新服务器</button>
        )}
      </div>
    </div>
  );
}

function HealthConnect({ native }) {
  const [srv, setSrv] = useState(getServer());
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(hcLast());

  const refresh = () => { if (native) hcStatus().then(setSt).catch(() => {}); };
  useEffect(() => { refresh(); }, []);

  const auth = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await hcRequest();
      setSt(r);
      setMsg(`已授权 ${r.grantedCount}/${r.totalCount} 项，可点「立即同步」拉取`);
    } catch (e) { setMsg(String((e && e.message) || e)); }
    setBusy(false);
  };

  const sync = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await hcSync(90);
      setMsg(`同步完成：共写入 ${r.saved} 条数据，覆盖 ${r.metricCount} 项指标`);
      setLast(hcLast());
    } catch (e) { setMsg(String((e && e.message) || e)); }
    setBusy(false);
  };

  const revoke = async () => {
    if (!confirm('撤销食光在 Health Connect 的全部读取权限？撤销后将停止自动同步，已同步到 NAS 的数据会保留。')) return;
    setBusy(true); setMsg('');
    try {
      const r = await hcRevoke();
      setSt(r);
      setMsg(`已撤销授权（剩余 ${r.grantedCount || 0} 项）`);
    } catch (e) { setMsg('撤销失败：' + String((e && e.message) || e)); }
    setBusy(false);
  };

  const openSettings = async () => {
    try { await hcOpenSettings(); } catch (e) { setMsg(String((e && e.message) || e)); }
  };

  const label = { available: '可用', update: '需要更新 Health Connect', missing: '未安装 Health Connect', unsupported: '系统不支持', web: '网页版不支持', error: '检测失败' };
  const NAME = {
    weight: '体重', body_fat: '体脂', lean_mass: '瘦体重', bone_mass: '骨量', body_water: '身体水分', height: '身高',
    bmr: '基础代谢', steps: '步数', active_kcal: '活动消耗', total_kcal: '总消耗', distance_km: '距离', floors: '楼层',
    sleep_min: '睡眠', resting_hr: '静息心率', hr: '心率', hrv: 'HRV', spo2: '血氧', resp_rate: '呼吸频率',
    temp: '体温', skin_temp: '皮肤温度', bp_sys: '血压(收缩/舒张)', vo2max: '最大摄氧量', exercise_min: '运动记录',
  };

  return (
    <>
      {native && (
        <div className="card">
          <h3>服务器地址</h3>
          <div className="row" style={{ gap: 8 }}>
            <input value={srv} onChange={(e) => setSrv(e.target.value)} placeholder="http://192.168.1.10:8787" inputMode="url" autoCapitalize="none"
              style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)' }} />
            <button className="btn sm" onClick={() => { setServer(srv); setMsg('地址已保存，重新打开 App 生效'); }}>保存</button>
          </div>
          <div className="sub" style={{ marginTop: 8 }}>局域网填 http://NAS的IP:8787；外网填你的 HTTPS 域名。</div>
        </div>
      )}

      <div className="card">
        <h3>Health Connect<small className="hint">Android App · 只读</small></h3>
        {!native ? (
          <div className="sub">Health Connect 自动同步（睡眠、心率、HRV、血氧、血压、体重、步数、运动等 24 类指标）只在 Android App 里可用。安装 APK 后：设置 → 连接与更新 → 授权 Health Connect。</div>
        ) : (
          <>
            <div className="sub">状态：{st ? (label[st.status] || st.status) : '检测中…'}
              {st && st.status === 'available' ? ` · 已授权 ${st.grantedCount || 0}/${st.totalCount || 24} 项权限` : ''}</div>
            {st && st.perms && (
              <div className="sub" style={{ marginTop: 6, lineHeight: 1.6 }}>
                {Object.keys(NAME).filter((k) => st.perms[k]).map((k) => NAME[k]).join('、') || '尚未授予任何权限'}
              </div>
            )}
            {msg && <div className="sub" style={{ marginTop: 6 }}>{msg}</div>}
            {last && <div className="sub" style={{ marginTop: 6 }}>上次同步：{new Date(last.at).toLocaleString()} · {last.saved ?? 0} 条 · {last.metricCount ?? '-'} 项指标</div>}

            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <button className="btn ghost sm grow" disabled={busy} onClick={auth}>授权</button>
              <button className="btn sm grow" disabled={busy} onClick={sync}>立即同步</button>
            </div>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button className="btn sm danger grow" disabled={busy} onClick={revoke}>取消授权</button>
              <button className="btn ghost sm grow" disabled={busy} onClick={openSettings}>系统权限页</button>
            </div>
            <div className="sub" style={{ marginTop: 10 }}>
              同步范围：睡眠（含深睡/浅睡/REM/清醒分期）、心率、静息心率、HRV、血氧、呼吸频率、体温、皮肤温度、血压、体重、体脂、瘦体重、骨量、身体水分、基础代谢、VO2Max、身高、步数、活动/总消耗、距离、楼层、运动记录。
              数据在「趋势 → 健康」查看。打开 App 或回到前台会自动同步最近 30 天；只读不写回，可随时点「取消授权」。
            </div>
          </>
        )}
      </div>
    </>
  );
}

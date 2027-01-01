import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { md } from '../md.js';

const PRESETS = ['每日总结', '工作', '健康', '日报'];

const CURL = `curl -X POST https://你的地址/api/inbox/summary \\
  -H "Authorization: Bearer 令牌" \\
  -H "Content-Type: application/json" \\
  -d '{"date":"2027-01-01","title":"工作总结","category":"工作","content":"## 今天..."}'`;

const CAT_COLOR = {
  '每日总结': { bg: '#eaf2ff', fg: '#2f7bff' },
  '工作': { bg: '#fff2e2', fg: '#d97a16' },
  '健康': { bg: '#e6f8ee', fg: '#1fa35b' },
  '日报': { bg: '#f1ebff', fg: '#7a4de8' },
};
const catStyle = (c) => {
  const s = CAT_COLOR[c] || { bg: '#f0f1f5', fg: '#5a6275' };
  return { fontSize: 11, padding: '2px 8px', borderRadius: 8, background: s.bg, color: s.fg, flex: 'none' };
};

export default function Notes() {
  const [all, setAll] = useState([]);
  const [err, setErr] = useState('');
  const [cat, setCat] = useState('全部');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('desc'); // desc 最新在前 | asc 最早在前
  const [grouped, setGrouped] = useState(true); // 按月收纳 / 平铺
  const [openMonths, setOpenMonths] = useState(null);
  const [cur, setCur] = useState(null);

  const load = () => api('/api/summaries?days=3650').then((list) => {
    setAll(list);
    // 默认只展开最近一个月（按月收纳时不会一打开一长串）
    if (list.length) setOpenMonths(new Set([String(list[0].date).slice(0, 7)]));
  }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  // 已有分类（预设 + 自定义出现的）
  const cats = useMemo(() => {
    const set = new Set(PRESETS);
    all.forEach((s) => s.category && set.add(s.category));
    return ['全部', ...Array.from(set)];
  }, [all]);

  const counts = useMemo(() => {
    const c = { '全部': all.length };
    for (const s of all) c[s.category] = (c[s.category] || 0) + 1;
    return c;
  }, [all]);

  const filtered = useMemo(() => {
    let list = all;
    if (cat !== '全部') list = list.filter((s) => (s.category || '每日总结') === cat);
    const kw = q.trim().toLowerCase();
    if (kw) list = list.filter((s) => (s.title || '').toLowerCase().includes(kw) || (s.preview || '').toLowerCase().includes(kw));
    const sorted = [...list].sort((a, b) => {
      if (a.date !== b.date) return sort === 'desc' ? (a.date < b.date ? 1 : -1) : (a.date > b.date ? 1 : -1);
      return sort === 'desc' ? b.id - a.id : a.id - b.id;
    });
    return sorted;
  }, [all, cat, q, sort]);

  // 按月分组
  const months = useMemo(() => {
    const m = new Map();
    for (const s of filtered) {
      const k = String(s.date).slice(0, 7);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(s);
    }
    const keys = Array.from(m.keys());
    keys.sort((a, b) => sort === 'desc' ? b.localeCompare(a) : a.localeCompare(b));
    return keys.map((k) => ({ key: k, list: m.get(k) }));
  }, [filtered, sort]);

  const open = (id) => api('/api/summaries/' + id).then(setCur).catch((e) => setErr(e.message));

  const toggleMonth = (k) => {
    const s = new Set(openMonths || []);
    if (s.has(k)) s.delete(k); else s.add(k);
    setOpenMonths(s);
  };

  // 正在筛选分类或搜索时自动展开所有匹配月份，避免只看到“1 篇”文件夹却找不到内容
  const hasFilter = cat !== '全部' || q.trim().length > 0;

  const renderItem = (s) => (
    <div className="note-item" key={s.id} onClick={() => open(s.id)}>
      <div className="row" style={{ gap: 8, justifyContent: 'flex-start' }}>
        <span className="sub" style={{ fontSize: 12, width: 46, flex: 'none' }}>{String(s.date).slice(5)}</span>
        <span style={catStyle(s.category || '每日总结')}>{s.category || '每日总结'}</span>
        <b style={{ fontSize: 14, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title || '总结'}</b>
      </div>
      {s.preview && <div className="sub" style={{ marginTop: 3, paddingLeft: 54, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.preview}</div>}
    </div>
  );

  return (
    <div>
      {/* 筛选与排序 */}
      <div className="card" style={{ paddingBottom: 12 }}>
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8 }}>
          {cats.map((c) => (
            <button key={c} onClick={() => setCat(c)} style={{
              flex: 'none', fontSize: 12, padding: '5px 11px', borderRadius: 14,
              background: cat === c ? 'var(--blue)' : '#f2f4f8', color: cat === c ? '#fff' : 'var(--ink)',
            }}>{c}{counts[c] ? ` ${counts[c]}` : ''}</button>
          ))}
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索标题或内容关键词"
          style={{ width: '100%', padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)', outline: 'none', marginTop: 2 }} />
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
          <div className="seg" style={{ padding: 2 }}>
            <button className={sort === 'desc' ? 'on' : ''} onClick={() => setSort('desc')} style={{ padding: '5px 12px', fontSize: 12 }}>最新在前</button>
            <button className={sort === 'asc' ? 'on' : ''} onClick={() => setSort('asc')} style={{ padding: '5px 12px', fontSize: 12 }}>最早在前</button>
          </div>
          <div className="seg" style={{ padding: 2 }}>
            <button className={grouped ? 'on' : ''} onClick={() => setGrouped(true)} style={{ padding: '5px 12px', fontSize: 12 }}>按月收纳</button>
            <button className={!grouped ? 'on' : ''} onClick={() => setGrouped(false)} style={{ padding: '5px 12px', fontSize: 12 }}>平铺</button>
          </div>
        </div>
      </div>

      {err && <div className="err" style={{ marginBottom: 10 }}>{err}</div>}

      {all.length === 0 ? (
        <div className="card">
          <h3>每日总结<small className="hint">外部 AI 推送到这里</small></h3>
          <div className="sub" style={{ padding: '10px 0' }}>还没有总结。支持推送不同类型（每日总结/工作/健康/日报），App 内自动按分类、按月收纳。</div>
          <div className="code-box">{CURL}</div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card" style={{ textAlign: 'center' }}><span className="sub">没有符合条件的总结</span></div>
      ) : grouped ? (
        months.map((m) => {
          const [y, mo] = m.key.split('-');
          const isOpen = hasFilter || (openMonths ? openMonths.has(m.key) : false);
          const subCats = {};
          m.list.forEach((s) => { const c = s.category || '每日总结'; subCats[c] = (subCats[c] || 0) + 1; });
          return (
            <div className="card" key={m.key} style={{ paddingTop: 10, paddingBottom: isOpen ? 10 : 10 }}>
              <div className="row" style={{ justifyContent: 'space-between', cursor: 'pointer', padding: '4px 0' }} onClick={() => toggleMonth(m.key)}>
                <div className="row" style={{ gap: 8 }}>
                  <span style={{ fontSize: 18 }}>{isOpen ? '📂' : '📁'}</span>
                  <b style={{ fontSize: 15 }}>{y}年{Number(mo)}月</b>
                  <span className="sub" style={{ fontSize: 12 }}>{m.list.length} 篇</span>
                </div>
                <span className="sub">{isOpen ? '收起' : '展开'}</span>
              </div>
              <div className="sub" style={{ fontSize: 11, marginTop: 2, paddingLeft: 28 }}>
                {Object.entries(subCats).map(([c, n]) => `${c} ${n}`).join(' · ')}
              </div>
              {isOpen && <div style={{ marginTop: 4 }}>{m.list.map(renderItem)}</div>}
            </div>
          );
        })
      ) : (
        <div className="card">{filtered.map(renderItem)}</div>
      )}

      {cur && <Detail cur={cur} allCats={Array.from(new Set([...PRESETS, ...all.map((s) => s.category).filter(Boolean)]))} onClose={() => { setCur(null); load(); }} />}
    </div>
  );
}

function Detail({ cur, allCats, onClose }) {
  const [category, setCategory] = useState(cur.category || '每日总结');
  const [customCat, setCustomCat] = useState('');
  const [title, setTitle] = useState(cur.title || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const isCustom = category === '__custom';
  const effCat = isCustom ? (customCat.trim() || '每日总结') : category;

  const save = async () => {
    setSaving(true); setMsg('');
    try {
      await api('/api/summaries/' + cur.id, { method: 'PUT', body: { category: effCat, title: title.trim() || effCat } });
      setMsg('已保存');
      setTimeout(onClose, 500);
    } catch (e) { setMsg(e.message); }
    setSaving(false);
  };

  const del = async () => {
    if (!confirm('删除这条总结？')) return;
    await api('/api/summaries/' + cur.id, { method: 'DELETE' });
    onClose();
  };

  return (
    <div className="mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>总结详情<span className="x" onClick={onClose}>×</span></h2>
        <div className="sub" style={{ marginBottom: 10 }}>{cur.date} · {cur.source === 'external' ? '外部推送' : cur.source}</div>

        <div className="row" style={{ gap: 8, marginBottom: 10 }}>
          <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid var(--line)', background: '#fff' }}>
            {allCats.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__custom">自定义分类…</option>
          </select>
          {isCustom && <input placeholder="输入分类名，如：周报" value={customCat} onChange={(e) => setCustomCat(e.target.value)} style={{ flex: 1, padding: '8px 10px', borderRadius: 10, border: '1px solid var(--line)' }} />}
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="标题" style={{ width: '100%', padding: '9px 11px', borderRadius: 10, border: '1px solid var(--line)', marginBottom: 10 }} />

        <div className="md-body" dangerouslySetInnerHTML={{ __html: md(cur.content) }} />

        {msg && <div className="sub" style={{ marginTop: 10 }}>{msg}</div>}
        <div className="row" style={{ gap: 8, marginTop: 14 }}>
          <button className="btn sm danger" onClick={del}>删除</button>
          <button className="btn sm grow" disabled={saving} onClick={save}>保存分类/标题</button>
        </div>
      </div>
    </div>
  );
}

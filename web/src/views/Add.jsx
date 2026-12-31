import React, { useEffect, useRef, useState } from 'react';
import { api, todayLocal, compressImage } from '../api.js';

const MEAL_OPTS = [['breakfast', '早餐'], ['lunch', '午餐'], ['dinner', '晚餐'], ['snack', '加餐']];
const guessMeal = () => { const h = new Date().getHours(); return h >= 6 && h < 10 ? 'breakfast' : h >= 10 && h < 14 ? 'lunch' : h >= 17 && h < 21 ? 'dinner' : 'snack'; };

export default function Add({ go }) {
  const [sheet, setSheet] = useState('');
  const [toast, setToast] = useState('');
  const say = (t) => { setToast(t); setTimeout(() => setToast(''), 2200); };

  const METHODS = [
    { k: 'text', ic: '✨', bg: '#eef4ff', t: 'AI 文字', d: '说一句话就记好' },
    { k: 'photo', ic: '📷', bg: '#fff4e8', t: '拍照识别', d: '拍一下识别菜品' },
    { k: 'foods', ic: '🔍', bg: '#e9f9f0', t: '食物库', d: '1619 条成分表' },
    { k: 'barcode', ic: '📦', bg: '#f3eeff', t: '扫码', d: '包装食品条码' },
    { k: 'manual', ic: '✍️', bg: '#ffeef0', t: '手动', d: '自己填营养' },
    { k: 'recent', ic: '⚡', bg: '#fffbe8', t: '最近常吃', d: '一键复用' },
  ];

  return (
    <div>
      <div className="card">
        <h3>记一笔<small className="hint">AI 只出候选，确认后才写入</small></h3>
        <div className="methods">
          {METHODS.map((m) => (
            <button key={m.k} onClick={() => setSheet(m.k)}>
              <span className="mi" style={{ background: m.bg }}>{m.ic}</span>
              <b style={{ fontSize: 13 }}>{m.t}</b>
              <span className="sub" style={{ fontSize: 11 }}>{m.d}</span>
            </button>
          ))}
        </div>
      </div>
      {sheet === 'text' && <TextSheet close={() => setSheet('')} say={say} go={go} />}
      {sheet === 'photo' && <PhotoSheet close={() => setSheet('')} say={say} go={go} />}
      {sheet === 'foods' && <FoodSheet close={() => setSheet('')} say={say} go={go} />}
      {sheet === 'barcode' && <BarcodeSheet close={() => setSheet('')} say={say} go={go} />}
      {sheet === 'manual' && <ManualSheet close={() => setSheet('')} say={say} go={go} />}
      {sheet === 'recent' && <RecentSheet close={() => setSheet('')} say={say} go={go} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function Sheet({ title, onClose, children }) {
  return (
    <div className="mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{title}<span className="x" onClick={onClose}>×</span></h2>
        {children}
      </div>
    </div>
  );
}

// ---------- 候选卡（AI 文字/拍照共用） ----------
function Candidates({ items, setItems, photo, onDone, busy, setBusy, err, say, go }) {
  const patch = (i, k, v) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const save = async () => {
    setBusy(true);
    try {
      for (const x of items) {
        await api('/api/entries', { method: 'POST', body: { ...x, date: todayLocal(), photo: photo || undefined, source: 'ai' } });
      }
      say(`已写入 ${items.length} 条`);
      onDone();
      setTimeout(() => go('home'), 400);
    } catch (e) { say(e.message); }
    setBusy(false);
  };
  return (
    <div>
      {items.map((x, i) => (
        <div className="cand" key={i}>
          <div className="top">
            <input className="grow" style={{ border: 'none', fontSize: 15, fontWeight: 600, padding: '2px 0' }} value={x.name} onChange={(e) => patch(i, 'name', e.target.value)} />
            <select value={x.meal} onChange={(e) => patch(i, 'meal', e.target.value)} style={{ border: 'none', textAlign: 'right' }}>
              {MEAL_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
            <button className="del" onClick={() => setItems(items.filter((_, j) => j !== i))}>×</button>
          </div>
          <div className="cand-grid">
            {[['amount', '量'], ['kcal', '千卡'], ['protein', '蛋白'], ['carb', '碳水'], ['fat', '脂肪']].map(([k, t]) => (
              <label key={k}>{t}
                <input type="number" value={x[k] ?? ''} onChange={(e) => patch(i, k, e.target.value === '' ? '' : Number(e.target.value))} />
              </label>
            ))}
          </div>
        </div>
      ))}
      {err && <div className="err" style={{ marginBottom: 8 }}>{err}</div>}
      <button className="btn" style={{ width: '100%' }} disabled={busy || !items.length} onClick={save}>
        {busy ? <span className="spin" /> : `确认写入 ${items.length} 条`}
      </button>
    </div>
  );
}

function TextSheet({ close, say, go }) {
  const [text, setText] = useState('');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const run = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api('/api/ai/recognize', { method: 'POST', body: { text } });
      if (!r.items.length) throw new Error('没识别出食物，换个说法试试');
      setItems(r.items);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Sheet title="AI 文字记录" onClose={close}>
      {items.length === 0 ? (
        <>
          <textarea placeholder="例：中午吃了一大碗牛肉面，加个卤蛋，下午喝了杯拿铁" value={text} onChange={(e) => setText(e.target.value)}
            style={{ width: '100%', minHeight: 90, padding: 12, borderRadius: 12, border: '1px solid var(--line)', resize: 'vertical', outline: 'none' }} />
          {err && <div className="err" style={{ margin: '8px 0' }}>{err}</div>}
          <button className="btn" style={{ width: '100%', marginTop: 10 }} disabled={busy || !text.trim()} onClick={run}>
            {busy ? <><span className="spin" /> 识别中…</> : '识别'}</button>
        </>
      ) : (
        <Candidates items={items} setItems={setItems} onDone={close} busy={busy} setBusy={setBusy} err={err} say={say} go={go} />
      )}
    </Sheet>
  );
}

function PhotoSheet({ close, say, go }) {
  const [img, setImg] = useState('');
  const [text, setText] = useState('');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const fileRef = useRef(null);

  const pick = async (f) => {
    if (!f) return;
    setErr('');
    try { setImg(await compressImage(f)); } catch { setErr('图片读取失败'); }
  };

  const run = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api('/api/ai/recognize', { method: 'POST', body: { image: img, text } });
      if (!r.items.length) throw new Error('没识别出食物');
      setItems(r.items);
      try { const up = await api('/api/photos', { method: 'POST', body: { data: img } }); setPhotoUrl(up.url); } catch { /* 上传失败则只存记录 */ }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Sheet title="拍照识别" onClose={close}>
      {items.length === 0 ? (
        <>
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => pick(e.target.files[0])} />
          {img
            ? <img src={img} alt="" style={{ width: '100%', maxHeight: 240, objectFit: 'contain', borderRadius: 12, background: '#0002' }} />
            : <div className="empty-meal" style={{ padding: 34, cursor: 'pointer' }} onClick={() => fileRef.current.click()}>点击拍照或选图</div>}
          <input placeholder="补充说明（可选），如：面是二两的" value={text} onChange={(e) => setText(e.target.value)}
            style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line)', margin: '10px 0', outline: 'none' }} />
          {err && <div className="err" style={{ marginBottom: 8 }}>{err}</div>}
          <button className="btn" style={{ width: '100%' }} disabled={busy || !img} onClick={run}>
            {busy ? <><span className="spin" /> 识别中…</> : '识别'}</button>
        </>
      ) : (
        <Candidates items={items} setItems={setItems} photo={photoUrl} onDone={close} busy={busy} setBusy={setBusy} err={err} say={say} go={go} />
      )}
    </Sheet>
  );
}

// ---------- 食物库 ----------
function FoodSheet({ close, say, go }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState({ personal: [], public: [] });
  const [sel, setSel] = useState(null);
  const [amount, setAmount] = useState(100);
  const [meal, setMeal] = useState(guessMeal());

  useEffect(() => {
    const t = setTimeout(() => {
      api('/api/foods?q=' + encodeURIComponent(q)).then(setRes).catch(() => {});
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q]);

  const save = async () => {
    const isP = sel._personal;
    const f = sel;
    const s = isP ? 1 : amount / 100;
    await api('/api/entries', { method: 'POST', body: {
      name: f.name, amount: isP ? f.amount : amount, unit: isP ? f.unit : 'g', meal, source: 'food_db',
      kcal: Math.round((f.kcal || 0) * s), protein: Math.round((f.protein || 0) * s * 10) / 10,
      fat: Math.round((f.fat || 0) * s * 10) / 10, carb: Math.round((f.carb || 0) * s * 10) / 10,
      fiber: f.fiber != null ? Math.round(f.fiber * s * 10) / 10 : null, na: f.na != null ? Math.round(f.na * s) : null,
      date: todayLocal(),
    } });
    say('已记录'); close(); go('home');
  };

  return (
    <Sheet title={sel ? sel.name : '食物库'} onClose={sel ? () => setSel(null) : close}>
      {!sel ? (
        <>
          <input autoFocus placeholder="搜食物名，如：米饭、鸡胸" value={q} onChange={(e) => setQ(e.target.value)}
            style={{ width: '100%', padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', marginBottom: 8, outline: 'none' }} />
          <div className="search-list">
            {res.personal.map((f, i) => (
              <div className="item" key={'p' + i} onClick={() => { setSel({ ...f, _personal: true }); }}>
                <div><div style={{ fontSize: 14 }}>{f.name} <span className="sub">常吃了 {f.times} 次</span></div>
                  <div className="sub">{f.amount}{f.unit} ≈ {Math.round(f.kcal)} kcal</div></div>
                <span className="kc">＋</span>
              </div>
            ))}
            {res.public.map((f, i) => (
              <div className="item" key={'c' + i} onClick={() => { setSel(f); setAmount(100); }}>
                <div><div style={{ fontSize: 14 }}>{f.name}</div>
                  <div className="sub">{f.cat} · 每100g {f.kcal}kcal P{f.protein ?? '—'} C{f.carb ?? '—'} F{f.fat ?? '—'}</div></div>
                <span className="kc">＋</span>
              </div>
            ))}
            {q && !res.personal.length && !res.public.length && <div className="sub" style={{ textAlign: 'center', padding: 20 }}>没搜到，试试 AI 文字或手动记录</div>}
          </div>
        </>
      ) : (
        <>
          <div className="sub" style={{ marginBottom: 10 }}>{sel._personal ? `上次记录：${sel.amount}${sel.unit} · ${Math.round(sel.kcal || 0)} kcal` : '每 100g：' + (sel.kcal || 0) + ' kcal'}</div>
          {!sel._personal && (
            <div className="field"><label>分量</label>
              <input type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} style={{ width: 80 }} />
              <span className="unit">克</span></div>
          )}
          <div className="field"><label>餐次</label>
            <select value={meal} onChange={(e) => setMeal(e.target.value)}>{MEAL_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
          <div className="card" style={{ background: '#f8f9fc', margin: '10px 0', padding: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b style={{ fontSize: 18, color: 'var(--orange)' }}>{Math.round((sel.kcal || 0) * (sel._personal ? 1 : amount / 100))} kcal</b>
              <span className="sub">P {Math.round((sel.protein || 0) * (sel._personal ? 1 : amount / 100))} · C {Math.round((sel.carb || 0) * (sel._personal ? 1 : amount / 100))} · F {Math.round((sel.fat || 0) * (sel._personal ? 1 : amount / 100))} g</span>
            </div>
          </div>
          <button className="btn" style={{ width: '100%' }} onClick={save}>确认写入</button>
        </>
      )}
    </Sheet>
  );
}

// ---------- 扫码 ----------
function BarcodeSheet({ close, say, go }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [found, setFound] = useState(null);
  const [amount, setAmount] = useState(100);
  const [meal, setMeal] = useState(guessMeal());
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const supported = typeof BarcodeDetector !== 'undefined';

  useEffect(() => {
    if (!supported) return;
    let stop = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
        const tick = async () => {
          if (stop) return;
          try {
            const rs = await det.detect(videoRef.current);
            if (rs.length && rs[0].rawValue) { stop = true; setCode(rs[0].rawValue); look(rs[0].rawValue); return; }
          } catch {}
          setTimeout(tick, 400);
        };
        tick();
      } catch { /* 相机不可用则退回手输 */ }
    })();
    return () => { stop = true; streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, []);

  const look = async (c) => {
    setBusy(true); setErr(''); setFound(null);
    try { setFound(await api('/api/barcode?code=' + c)); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const save = async () => {
    const s = amount / 100;
    await api('/api/entries', { method: 'POST', body: {
      name: found.name, amount, unit: 'g', meal, source: 'barcode', date: todayLocal(),
      kcal: Math.round((found.kcal || 0) * s), protein: Math.round((found.protein || 0) * s * 10) / 10,
      fat: Math.round((found.fat || 0) * s * 10) / 10, carb: Math.round((found.carb || 0) * s * 10) / 10,
      fiber: found.fiber != null ? Math.round(found.fiber * s * 10) / 10 : null, na: found.na != null ? Math.round(found.na * s) : null,
    } });
    say('已记录'); close(); go('home');
  };

  return (
    <Sheet title="扫码" onClose={close}>
      {!found ? (
        <>
          {supported && <video ref={videoRef} muted playsInline style={{ width: '100%', borderRadius: 12, background: '#000', maxHeight: 220 }} />}
          <div className="row" style={{ marginTop: 10 }}>
            <input placeholder={supported ? '或手动输入条码' : '输入条码（此浏览器不支持相机扫码）'} value={code} onChange={(e) => setCode(e.target.value)}
              style={{ flex: 1, padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', outline: 'none' }} />
            <button className="btn sm" disabled={busy || !code} onClick={() => look(code)}>{busy ? <span className="spin" /> : '查询'}</button>
          </div>
          {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
        </>
      ) : (
        <>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{found.name}</div>
          <div className="sub">{found.brand} · 每100g {found.kcal ?? '—'} kcal</div>
          <div className="field"><label>分量</label><input type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} style={{ width: 80 }} /><span className="unit">克</span></div>
          <div className="field"><label>餐次</label><select value={meal} onChange={(e) => setMeal(e.target.value)}>{MEAL_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
          <button className="btn" style={{ width: '100%', marginTop: 10 }} onClick={save}>确认写入</button>
        </>
      )}
    </Sheet>
  );
}

// ---------- 手动 ----------
function ManualSheet({ close, say, go }) {
  const [f, setF] = useState({ name: '', meal: guessMeal(), amount: '', unit: 'g', kcal: '', protein: '', fat: '', carb: '' });
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async () => {
    if (!f.name.trim() || !f.kcal) { say('食物名和热量必填'); return; }
    await api('/api/entries', { method: 'POST', body: { ...f, kcal: Number(f.kcal), protein: f.protein === '' ? null : Number(f.protein), fat: f.fat === '' ? null : Number(f.fat), carb: f.carb === '' ? null : Number(f.carb), amount: f.amount === '' ? null : Number(f.amount), date: todayLocal(), source: 'manual' } });
    say('已记录'); close(); go('home');
  };
  return (
    <Sheet title="手动记录" onClose={close}>
      <div className="field"><label>食物</label><input autoFocus placeholder="如：苹果" value={f.name} onChange={(e) => set('name', e.target.value)} /></div>
      <div className="field"><label>餐次</label><select value={f.meal} onChange={(e) => set('meal', e.target.value)}>{MEAL_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
      <div className="field"><label>分量</label><input type="number" value={f.amount} onChange={(e) => set('amount', e.target.value)} placeholder="可选" /><span className="unit">{f.unit}</span></div>
      <div className="field"><label>热量</label><input type="number" value={f.kcal} onChange={(e) => set('kcal', e.target.value)} placeholder="必填" /><span className="unit">kcal</span></div>
      <div className="field"><label>蛋白质</label><input type="number" value={f.protein} onChange={(e) => set('protein', e.target.value)} placeholder="可选" /><span className="unit">g</span></div>
      <div className="field"><label>碳水</label><input type="number" value={f.carb} onChange={(e) => set('carb', e.target.value)} placeholder="可选" /><span className="unit">g</span></div>
      <div className="field"><label>脂肪</label><input type="number" value={f.fat} onChange={(e) => set('fat', e.target.value)} placeholder="可选" /><span className="unit">g</span></div>
      <button className="btn" style={{ width: '100%', marginTop: 12 }} onClick={save}>确认写入</button>
    </Sheet>
  );
}

// ---------- 最近常吃 ----------
function RecentSheet({ close, say, go }) {
  const [list, setList] = useState([]);
  useEffect(() => { api('/api/foods').then((r) => setList(r.personal)).catch(() => {}); }, []);
  const add = async (f) => {
    await api('/api/entries', { method: 'POST', body: { name: f.name, amount: f.amount, unit: f.unit, meal: guessMeal(), kcal: f.kcal, protein: f.protein, fat: f.fat, carb: f.carb, fiber: f.fiber, na: f.na, date: todayLocal(), source: 'personal' } });
    say(`已记录 ${f.name}`);
  };
  return (
    <Sheet title="最近常吃" onClose={close}>
      {list.length === 0 && <div className="sub" style={{ padding: 16, textAlign: 'center' }}>还没有历史记录，先记几笔吧</div>}
      {list.map((f, i) => (
        <div className="item row" key={i} style={{ padding: '11px 2px', borderTop: '1px solid var(--line)', cursor: 'pointer' }} onClick={() => add(f)}>
          <div className="grow"><div style={{ fontSize: 14 }}>{f.name}</div><div className="sub">{f.amount}{f.unit} · {Math.round(f.kcal || 0)} kcal · 吃过 {f.times} 次</div></div>
          <span className="kc">＋</span>
        </div>
      ))}
    </Sheet>
  );
}

// 错误路径与新增接口验证：node scripts/smoke2.mjs
const B = 'http://127.0.0.1:8787';
const j = async (p, o) => {
  const r = await fetch(B + p, o);
  return { code: r.status, body: await r.json().catch(() => ({})) };
};
const H = { 'content-type': 'application/json' };
const login = await j('/api/login', { method: 'POST', headers: H, body: JSON.stringify({ username: 'xchen', password: 'test123456' }) });
const tok = login.body.token;
const A = { ...H, authorization: 'Bearer ' + tok };
console.log('bad login:', JSON.stringify(await j('/api/login', { method: 'POST', headers: H, body: JSON.stringify({ username: 'xchen', password: 'wrong' }) })));
console.log('dup reg:', JSON.stringify(await j('/api/register', { method: 'POST', headers: H, body: JSON.stringify({ username: 'xchen', password: 'test123456' }) })));
console.log('ai noconfig:', JSON.stringify(await j('/api/ai/recognize', { method: 'POST', headers: A, body: JSON.stringify({ text: '中午吃了牛肉面' }) })));
console.log('me:', JSON.stringify(await j('/api/me', { headers: A })));
console.log('barcode:', JSON.stringify(await j('/api/barcode?code=3017620422003', { headers: A })));
console.log('entry del:', JSON.stringify(await j('/api/entries/1', { method: 'DELETE', headers: A })));

// 将《中国食物成分表(第6版)》识别结果 JSON 转换为食光种子库 server/seed/foods.json
// 用法: node scripts/convert-foods.mjs <merged_json目录>
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2];
if (!SRC) { console.error('usage: node convert-foods.mjs <dir>'); process.exit(1); }
const OUT = path.join(import.meta.dirname, '..', 'server', 'seed', 'foods.json');

const num = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s || s === '—' || s === '-') return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
};
const round = (v, d) => (v === null ? null : Number(v.toFixed(d)));

const out = [];
const seen = new Set();
for (const f of fs.readdirSync(SRC).filter((x) => x.startsWith('merged_') && x.endsWith('.json'))) {
  const base = f.replace(/^merged_/, '').replace(/\.json$/, '');
  const i = base.indexOf('-');
  const cat = i > 0 ? base.slice(0, i) : base;
  const sub = i > 0 ? base.slice(i + 1) : '';
  let arr;
  try { arr = JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8')); } catch { continue; }
  for (const r of arr) {
    const name = String(r.foodName || '').trim();
    const kcal = num(r.energyKCal);
    if (!name || !kcal || kcal <= 0) continue;
    const key = cat + '|' + name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name, cat, sub,
      kcal: round(kcal, 0),
      protein: round(num(r.protein), 1),
      fat: round(num(r.fat), 1),
      carb: round(num(r.CHO), 1),
      fiber: round(num(r.dietaryFiber), 1),
      na: round(num(r.Na), 0),
    });
  }
}
out.sort((a, b) => a.cat.localeCompare(b.cat, 'zh') || a.name.localeCompare(b.name, 'zh'));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out), 'utf8');
console.log('foods:', out.length, 'size:', (fs.statSync(OUT).size / 1024).toFixed(0) + 'KB');

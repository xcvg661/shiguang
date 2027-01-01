import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'shiguang.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
create table if not exists users (
  id integer primary key autoincrement,
  username text unique not null,
  pass_hash text not null,
  salt text not null,
  is_admin integer default 0,
  created_at text default (datetime('now'))
);
create table if not exists sessions (
  token text primary key,
  user_id integer not null,
  expires_at integer not null
);
create table if not exists api_tokens (
  token text primary key,
  user_id integer not null,
  label text,
  created_at text default (datetime('now'))
);
create table if not exists profile (
  user_id integer primary key,
  sex text default 'male',
  age integer,
  height real,
  weight real,
  goal text default 'maintain',
  activity real default 1.4,
  kcal_target integer,
  protein_target integer,
  carb_target integer,
  fat_target integer
);
create table if not exists entries (
  id integer primary key autoincrement,
  user_id integer not null,
  date text not null,
  meal text not null,
  name text not null,
  amount real,
  unit text default 'g',
  kcal real,
  protein real, fat real, carb real, fiber real, na real,
  source text default 'manual',
  photo text,
  created_at text default (datetime('now'))
);
create table if not exists personal_foods (
  id integer primary key autoincrement,
  user_id integer not null,
  name text not null,
  amount real, unit text default 'g',
  kcal real, protein real, fat real, carb real, fiber real, na real,
  times integer default 1,
  last_at text default (datetime('now')),
  unique(user_id, name, amount, unit)
);
create table if not exists weights (
  user_id integer not null,
  date text not null,
  kg real,
  body_fat real,
  source text default 'manual',
  updated_at text default (datetime('now')),
  primary key(user_id, date)
);
create table if not exists activity (
  user_id integer not null,
  date text not null,
  steps integer,
  active_kcal integer,
  updated_at text default (datetime('now')),
  primary key(user_id, date)
);
create table if not exists health_series (
  user_id integer not null,
  metric text not null,
  date text not null,
  val real,
  extra text,
  updated_at text default (datetime('now')),
  primary key(user_id, metric, date)
);
create index if not exists idx_health_user_metric on health_series(user_id, metric, date);
create table if not exists summaries (
  id integer primary key autoincrement,
  user_id integer not null,
  date text not null,
  title text,
  content text not null,
  source text default 'external',
  created_at text default (datetime('now'))
);
create table if not exists settings (
  key text primary key,
  value text
);
create index if not exists idx_entries_user_date on entries(user_id, date);
create index if not exists idx_sum_user_date on summaries(user_id, date);
`);

// 平滑迁移：老库补 category 列
try { db.exec("ALTER TABLE summaries ADD COLUMN category TEXT DEFAULT '每日总结'"); } catch { /* 已存在 */ }
try { db.exec("UPDATE summaries SET category='每日总结' WHERE category IS NULL OR category=''"); } catch { /* 忽略 */ }

export function getSetting(key) {
  const r = db.prepare('select value from settings where key=?').get(key);
  return r ? r.value : null;
}
export function setSetting(key, value) {
  db.prepare('insert into settings(key,value) values(?,?) on conflict(key) do update set value=excluded.value')
    .run(key, value);
}

// 公共食物库：首次启动时从 seed/foods.json 导入
db.exec('create table if not exists foods_public (id integer primary key autoincrement, name text, cat text, sub text, kcal real, protein real, fat real, carb real, fiber real, na real)');
const cnt = db.prepare('select count(*) c from foods_public').get().c;
if (cnt === 0) {
  const seedPath = path.join(import.meta.dirname, 'seed', 'foods.json');
  if (fs.existsSync(seedPath)) {
    const list = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    const ins = db.prepare('insert into foods_public(name,cat,sub,kcal,protein,fat,carb,fiber,na) values(?,?,?,?,?,?,?,?,?)');
    db.exec('begin');
    for (const f of list) ins.run(f.name, f.cat, f.sub, f.kcal, f.protein, f.fat, f.carb, f.fiber, f.na);
    db.exec('commit');
    console.log(`foods_public seeded: ${list.length}`);
  }
}

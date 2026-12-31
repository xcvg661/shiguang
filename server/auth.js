import crypto from 'node:crypto';
import { db } from './db.js';

const SESSION_DAYS = Number(process.env.SESSION_DAYS || 180);

export function hashPw(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 32).toString('hex');
}
export function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

export function createUser(username, password) {
  const salt = crypto.randomBytes(8).toString('hex');
  const hasUser = db.prepare('select count(*) c from users').get().c > 0;
  const r = db.prepare('insert into users(username,pass_hash,salt,is_admin) values(?,?,?,?)')
    .run(username, hashPw(password, salt), salt, hasUser ? 0 : 1);
  db.prepare('insert into profile(user_id) values(?)').run(r.lastInsertRowid);
  return Number(r.lastInsertRowid);
}

export function verifyUser(username, password) {
  const u = db.prepare('select * from users where username=?').get(username);
  if (!u) return null;
  const got = Buffer.from(hashPw(password, u.salt));
  const want = Buffer.from(u.pass_hash);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  return u;
}

export function createSession(userId) {
  const token = newToken();
  const exp = Date.now() + SESSION_DAYS * 86400000;
  db.prepare('insert into sessions(token,user_id,expires_at) values(?,?,?)').run(token, userId, exp);
  return token;
}

export function sessionUser(token) {
  if (!token) return null;
  const s = db.prepare('select * from sessions where token=?').get(token);
  if (!s || s.expires_at < Date.now()) return null;
  return db.prepare('select * from users where id=?').get(s.user_id) || null;
}

export function dropSession(token) {
  db.prepare('delete from sessions where token=?').run(token);
}

export function tokenUser(token) {
  if (!token) return null;
  const t = db.prepare('select * from api_tokens where token=?').get(token);
  if (!t) return null;
  return db.prepare('select * from users where id=?').get(t.user_id) || null;
}

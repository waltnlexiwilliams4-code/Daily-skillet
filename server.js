'use strict';
/* Daily Skillet — self-contained website server.
   No npm packages needed: Node 22.5+ built-ins only (http, sqlite, crypto). */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const UPLOADS = path.join(ROOT, 'uploads');
const DATA = path.join(ROOT, 'data');
for (const d of [UPLOADS, DATA]) fs.mkdirSync(d, { recursive: true });
const PORT = Number(process.env.PORT || 3000);
/* Permanent storage: when TURSO_DATABASE_URL + TURSO_AUTH_TOKEN are set on
   Render, accounts/posts/photos live in Turso (free) and survive restarts.
   Without them (laptop test), a local SQLite file is used instead. */
const TURSO_URL = (process.env.TURSO_DATABASE_URL || '').replace(/^(libsql|turso):\/\//, 'https://').replace(/\/$/, '');
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || '';
const localDb = (!TURSO_URL || !TURSO_TOKEN) ? new DatabaseSync(path.join(DATA, 'daily-skillet.db')) : null;
if (localDb) localDb.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 pass_hash TEXT NOT NULL, avatar TEXT DEFAULT '', bio TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('recipe','photo','reel')), title TEXT NOT NULL, body TEXT DEFAULT '',
 category TEXT DEFAULT 'Dinner', ingredients TEXT DEFAULT '[]', steps TEXT DEFAULT '[]',
 media_url TEXT DEFAULT '', budget INTEGER DEFAULT 0, kid_friendly INTEGER DEFAULT 0,
 price_per_serving REAL, cook_minutes INTEGER, servings INTEGER,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS likes(user_id INTEGER, post_id INTEGER, PRIMARY KEY(user_id,post_id));
CREATE TABLE IF NOT EXISTS saves(user_id INTEGER, post_id INTEGER, PRIMARY KEY(user_id,post_id));
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, user_id INTEGER, post_id INTEGER,
 body TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ratings(user_id INTEGER, post_id INTEGER, stars INTEGER,
 PRIMARY KEY(user_id,post_id));
CREATE TABLE IF NOT EXISTS follows(follower_id INTEGER, following_id INTEGER,
 PRIMARY KEY(follower_id,following_id));
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, user_id INTEGER, actor_id INTEGER,
 kind TEXT, text TEXT, post_id INTEGER, is_read INTEGER DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, from_id INTEGER, to_id INTEGER,
 body TEXT NOT NULL, is_read INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS stories(id INTEGER PRIMARY KEY, user_id INTEGER, media_url TEXT,
 caption TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS challenges(id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT NOT NULL,
 description TEXT DEFAULT '', ends_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS challenge_entries(challenge_id INTEGER, post_id INTEGER, user_id INTEGER,
 PRIMARY KEY(challenge_id,post_id));
CREATE TABLE IF NOT EXISTS grocery(id INTEGER PRIMARY KEY, user_id INTEGER, item TEXT NOT NULL,
 checked INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS meal_plan(id INTEGER PRIMARY KEY, user_id INTEGER, week_start TEXT NOT NULL,
 day TEXT NOT NULL, meal TEXT NOT NULL, title TEXT NOT NULL, post_id INTEGER, notes TEXT DEFAULT '',
 cooked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS lives(id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT NOT NULL,
 is_live INTEGER DEFAULT 1, hearts INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS live_chat(id INTEGER PRIMARY KEY, live_id INTEGER, user_id INTEGER,
 body TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS blocks(blocker_id INTEGER, blocked_id INTEGER,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(blocker_id,blocked_id));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, reporter_id INTEGER, target_type TEXT,
 target_id INTEGER, target_user_id INTEGER, reason TEXT, status TEXT DEFAULT 'open',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS password_resets(token_hash TEXT PRIMARY KEY, user_id INTEGER,
 expires_at TEXT, used INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS live_replay_chunks(id INTEGER PRIMARY KEY, live_id INTEGER,
 seq INTEGER, data TEXT, UNIQUE(live_id,seq));
`;
const MIGRATIONS = [
 "ALTER TABLE users ADD COLUMN is_banned INTEGER DEFAULT 0",
 "ALTER TABLE lives ADD COLUMN replay_status TEXT DEFAULT ''",
 "ALTER TABLE lives ADD COLUMN replay_mime TEXT DEFAULT ''",
 "ALTER TABLE lives ADD COLUMN ended_at TEXT",
];
function tursoArg(v) {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: String(v) };
  return { type: 'text', value: String(v) };
}
function tursoVal(v) {
  if (!v || v.type === 'null') return null;
  if (v.type === 'integer') return Number(v.value);
  if (v.type === 'float') return Number(v.value);
  return v.value;
}
async function q(sql, args = []) {
  if (localDb) {
    const stmt = localDb.prepare(sql);
    if (/^\s*(select|pragma)/i.test(sql)) return { rows: stmt.all(...args), lastInsertRowid: 0, changes: 0 };
    const info = stmt.run(...args);
    return { rows: [], lastInsertRowid: Number(info.lastInsertRowid), changes: Number(info.changes) };
  }
  const r = await fetch(TURSO_URL + '/v2/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TURSO_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [
      { type: 'execute', stmt: { sql, args: args.map(tursoArg) } },
      { type: 'close' },
    ] }),
  });
  const data = await r.json().catch(() => ({}));
  const res = data.results && data.results[0];
  if (!r.ok || !res || res.type === 'error') throw new Error('Database error: ' + JSON.stringify(res && res.error || data).slice(0, 200));
  const out = res.response.result;
  const cols = out.cols.map(c => c.name);
  return {
    rows: out.rows.map(row => Object.fromEntries(row.map((v, i) => [cols[i], tursoVal(v)]))),
    lastInsertRowid: out.last_insert_rowid ? Number(out.last_insert_rowid) : 0,
    changes: out.affected_row_count || 0,
  };
}
const dbGet = async (sql, ...args) => (await q(sql, args)).rows[0] || null;
const dbAll = async (sql, ...args) => (await q(sql, args)).rows;
const dbRun = (sql, ...args) => q(sql, args);
async function initDb() {
  for (const stmt of SCHEMA.split(';')) if (stmt.trim()) await q(stmt);
  for (const stmt of MIGRATIONS) { try { await q(stmt); } catch {} }
}

const now = () => new Date().toISOString();
const hashPass = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
function checkPass(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
function send(res, code, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 12 * 1024 * 1024) { reject(new Error('Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
async function currentUser(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/ds_session=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = await dbGet(`SELECT u.id,u.name,u.email,u.avatar,u.bio,u.is_banned FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`, tokenHash(m[1]));
  return row || null;
}
async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await dbRun('INSERT INTO sessions(token_hash,user_id) VALUES(?,?)', tokenHash(token), userId);
  return { 'Set-Cookie': `ds_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60*60*24*30}` };
}
async function notify(userId, actorId, kind, text, postId = null) {
  if (!userId || userId === actorId) return;
  await dbRun('INSERT INTO notifications(user_id,actor_id,kind,text,post_id) VALUES(?,?,?,?,?)', userId, actorId, kind, text, postId);
}
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const isAdmin = u => !!u && (ADMIN_EMAIL ? u.email === ADMIN_EMAIL : u.id === 1);
async function blockedIds(meId) {
  if (!meId) return new Set();
  const rows = await dbAll('SELECT blocked_id id FROM blocks WHERE blocker_id=? UNION SELECT blocker_id id FROM blocks WHERE blocked_id=?', meId, meId);
  return new Set(rows.map(r => r.id));
}
async function isBlockedEither(a, b) {
  if (!a || !b) return false;
  return !!await dbGet('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)', a, b, b, a);
}
async function sendResetEmail(toEmail, link) {
  const key = process.env.BREVO_API_KEY || '';
  const sender = (process.env.BREVO_SENDER_EMAIL || '').trim();
  if (!key || !sender) return false;
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'Daily Skillet', email: sender },
      to: [{ email: toEmail }],
      subject: 'Reset your Daily Skillet password',
      textContent: 'Tap this link to pick a new Daily Skillet password. It works for 1 hour:\n\n' + link + '\n\nIf you did not ask for this, ignore this email.',
      htmlContent: '<p>Tap this link to pick a new Daily Skillet password. It works for 1 hour:</p><p><a href="' + link + '">Reset my password</a></p><p>If you did not ask for this, ignore this email.</p>',
    }),
  });
  if (!r.ok) throw new Error('Email service error ' + r.status);
  return true;
}
function saveDataUrl(dataUrl) {
  // Keep the picture itself in the database (as a data URL) so profile pics
  // and post photos survive server restarts, same as accounts do.
  const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif)|video\/(?:mp4|webm|quicktime));base64,/.exec(dataUrl || '');
  return m ? dataUrl : '';
}
const clean = (v, max=500) => String(v ?? '').trim().slice(0, max);
async function postRow(r, meId) {
  if (!r) return null;
  const likes = (await dbGet('SELECT COUNT(*) c FROM likes WHERE post_id=?', r.id)).c;
  const comments = (await dbGet('SELECT COUNT(*) c FROM comments WHERE post_id=?', r.id)).c;
  const rating = await dbGet('SELECT AVG(stars) a, COUNT(*) c FROM ratings WHERE post_id=?', r.id);
  return { ...r, ingredients: JSON.parse(r.ingredients || '[]'), steps: JSON.parse(r.steps || '[]'),
    budget: !!r.budget, kid_friendly: !!r.kid_friendly, like_count: likes, comment_count: comments,
    rating_avg: rating.a ? Math.round(rating.a * 10) / 10 : null, rating_count: rating.c,
    liked: meId ? !!await dbGet('SELECT 1 FROM likes WHERE user_id=? AND post_id=?', meId, r.id) : false,
    saved: meId ? !!await dbGet('SELECT 1 FROM saves WHERE user_id=? AND post_id=?', meId, r.id) : false,
    my_stars: meId ? ((await dbGet('SELECT stars FROM ratings WHERE user_id=? AND post_id=?', meId, r.id))?.stars || 0) : 0 };
}
const POST_SELECT = `SELECT p.*, u.name AS author_name, u.avatar AS author_avatar
  FROM posts p JOIN users u ON u.id=p.user_id`;

async function api(req, res, url) {
  let me = await currentUser(req);
  if (me && me.is_banned) me = null;
  if (me) me.is_admin = isAdmin(me);
  const need = () => { if (!me) { send(res, 401, { error: 'Please log in first.' }); return true; } return false; };
  const p = url.pathname;
  const body = req.method === 'GET' ? {} : await readBody(req).catch(() => ({}));

  if (p === '/api/register' && req.method === 'POST') {
    const name = clean(body.name, 80), email = clean(body.email, 160).toLowerCase(), pw = String(body.password || '');
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || pw.length < 6)
      return send(res, 400, { error: 'Enter your name, a real email, and a password of at least 6 characters.' });
    try {
      const info = await dbRun('INSERT INTO users(name,email,pass_hash) VALUES(?,?,?)', name, email, hashPass(pw));
      const user = { id: Number(info.lastInsertRowid), name, email, avatar: '', bio: '' }; user.is_admin = isAdmin(user);
      return send(res, 201, { user }, await startSession(res, user.id));
    } catch { return send(res, 409, { error: 'That email already has an account. Try logging in.' }); }
  }
  if (p === '/api/login' && req.method === 'POST') {
    const email = clean(body.email, 160).toLowerCase();
    const u = await dbGet('SELECT * FROM users WHERE email=?', email);
    if (!u || !checkPass(String(body.password || ''), u.pass_hash))
      return send(res, 401, { error: 'Email or password is not right.' });
    if (u.is_banned) return send(res, 403, { error: 'This account has been turned off by the admin.' });
    return send(res, 200, { user: { id: u.id, name: u.name, email: u.email, avatar: u.avatar, bio: u.bio, is_admin: isAdmin(u) } },
      await startSession(res, u.id));
  }
  if (p === '/api/logout' && req.method === 'POST') {
    const m = (req.headers.cookie || '').match(/ds_session=([A-Za-z0-9_-]+)/);
    if (m) await dbRun('DELETE FROM sessions WHERE token_hash=?', tokenHash(m[1]));
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'ds_session=; HttpOnly; Path=/; Max-Age=0' });
  }
  if (p === '/api/me') return send(res, 200, { user: me });
  if (p === '/api/forgot-password' && req.method === 'POST') {
    if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL)
      return send(res, 503, { error: 'Password reset email is not set up yet. Ask the Daily Skillet admin for help.' });
    const email = clean(body.email, 160).toLowerCase();
    const u = await dbGet('SELECT id,email FROM users WHERE email=?', email);
    if (u) {
      const recent = await dbGet("SELECT COUNT(*) c FROM password_resets WHERE user_id=? AND created_at >= datetime('now','-1 hour')", u.id);
      if (recent.c < 3) {
        const token = crypto.randomBytes(32).toString('base64url');
        await dbRun('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)',
          tokenHash(token), u.id, new Date(Date.now() + 3600000).toISOString());
        const base = (process.env.APP_URL || 'https://daily-skillet.onrender.com').replace(/\/$/, '');
        try { await sendResetEmail(u.email, base + '/#/reset-password/' + token); } catch (e) { console.error(e.message); }
      }
    }
    return send(res, 200, { ok: true, message: 'If that email has an account, a reset link is on its way. Check your inbox and spam folder.' });
  }
  if (p === '/api/reset-password' && req.method === 'POST') {
    const pw = String(body.password || '');
    if (pw.length < 6) return send(res, 400, { error: 'Pick a password of at least 6 characters.' });
    const row = await dbGet('SELECT * FROM password_resets WHERE token_hash=? AND used=0', tokenHash(String(body.token || '')));
    if (!row || new Date(row.expires_at) < new Date())
      return send(res, 400, { error: 'That reset link is old or already used. Tap Forgot password to get a new one.' });
    await dbRun('UPDATE users SET pass_hash=? WHERE id=?', hashPass(pw), row.user_id);
    await dbRun('UPDATE password_resets SET used=1 WHERE token_hash=?', row.token_hash);
    await dbRun('DELETE FROM sessions WHERE user_id=?', row.user_id);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/recipe-of-the-day') {
    const rows = await dbAll(POST_SELECT + " WHERE p.kind='recipe'");
    if (!rows.length) return send(res, 200, { recipe: null });
    const day = Math.floor(Date.now() / 86400000);
    const scored = (await Promise.all(rows.map(async r => ({ r, s: (await dbGet('SELECT COUNT(*) c FROM likes WHERE post_id=?', r.id)).c +
      (await dbGet('SELECT COUNT(*) c FROM saves WHERE post_id=?', r.id)).c })))).sort((a,b)=>b.s-a.s);
    const pool = scored.slice(0, Math.min(10, scored.length));
    return send(res, 200, { recipe: await postRow(pool[day % pool.length].r, me?.id) });
  }

  if (p === '/api/posts' && req.method === 'GET') {
    const q = clean(url.searchParams.get('q'), 100).toLowerCase();
    const kind = url.searchParams.get('kind'), cat = url.searchParams.get('category');
    const feed = url.searchParams.get('feed');
    let rows = await dbAll(POST_SELECT + ' ORDER BY p.created_at DESC, p.id DESC LIMIT 200');
    const blocked = await blockedIds(me?.id);
    if (blocked.size) rows = rows.filter(r => !blocked.has(r.user_id));
    if (kind) rows = rows.filter(r => r.kind === kind);
    if (cat && cat !== 'All') rows = rows.filter(r => r.category === cat);
    if (url.searchParams.get('budget') === '1') rows = rows.filter(r => r.budget);
    if (url.searchParams.get('kid') === '1') rows = rows.filter(r => r.kid_friendly);
    const cap = parseFloat(url.searchParams.get('cap'));
    if (!Number.isNaN(cap)) rows = rows.filter(r => r.price_per_serving != null && r.price_per_serving <= cap);
    if (feed === 'following' && me) {
      const ids = new Set((await dbAll('SELECT following_id FROM follows WHERE follower_id=?', me.id)).map(r=>r.following_id));
      rows = rows.filter(r => ids.has(r.user_id));
    }
    if (feed === 'saved' && me) {
      const ids = new Set((await dbAll('SELECT post_id FROM saves WHERE user_id=?', me.id)).map(r=>r.post_id));
      rows = rows.filter(r => ids.has(r.id));
    }
    if (q) rows = rows.filter(r => (r.title + ' ' + r.body + ' ' + r.ingredients).toLowerCase().includes(q));
    return send(res, 200, { posts: await Promise.all(rows.map(r => postRow(r, me?.id))) });
  }
  if (p === '/api/posts' && req.method === 'POST') {
    if (need()) return;
    const kind = ['recipe','photo','reel'].includes(body.kind) ? body.kind : 'recipe';
    const title = clean(body.title, 160);
    if (!title) return send(res, 400, { error: 'Give it a title first.' });
    const media = body.media_data ? saveDataUrl(body.media_data) : clean(body.media_url, 500);
    const info = await dbRun(`INSERT INTO posts(user_id,kind,title,body,category,ingredients,steps,media_url,
      budget,kid_friendly,price_per_serving,cook_minutes,servings) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      me.id, kind, title, clean(body.body, 3000), clean(body.category, 40) || 'Dinner',
      JSON.stringify((body.ingredients || []).map(x => clean(x, 200)).filter(Boolean).slice(0, 60)),
      JSON.stringify((body.steps || []).map(x => clean(x, 1000)).filter(Boolean).slice(0, 60)),
      media, body.budget ? 1 : 0, body.kid_friendly ? 1 : 0,
      body.price_per_serving === '' || body.price_per_serving == null ? null : Number(body.price_per_serving),
      body.cook_minutes ? Number(body.cook_minutes) : null, body.servings ? Number(body.servings) : null);
    const row = await dbGet(POST_SELECT + ' WHERE p.id=?', Number(info.lastInsertRowid));
    return send(res, 201, { post: await postRow(row, me.id) });
  }
  const postMatch = p.match(/^\/api\/posts\/(\d+)(\/(like|save|comments|rate|edit|delete|report))?$/);
  if (postMatch) {
    const id = Number(postMatch[1]), action = postMatch[3];
    const row = await dbGet(POST_SELECT + ' WHERE p.id=?', id);
    if (!row) return send(res, 404, { error: 'Post not found.' });
    if (!action && req.method === 'GET') {
      if (me && await isBlockedEither(me.id, row.user_id)) return send(res, 404, { error: 'Post not found.' });
      const comments = await dbAll(`SELECT c.*,u.name author_name,u.avatar author_avatar FROM comments c
        JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id`, id);
      return send(res, 200, { post: await postRow(row, me?.id), comments });
    }
    if (need()) return;
    if (action === 'edit' && req.method === 'POST') {
      if (row.user_id !== me.id && !me.is_admin) return send(res, 403, { error: 'You can only edit your own post.' });
      const title = clean(body.title, 160);
      if (!title) return send(res, 400, { error: 'Give it a title first.' });
      await dbRun(`UPDATE posts SET title=?,body=?,category=?,ingredients=?,steps=?,budget=?,kid_friendly=?,
        price_per_serving=?,cook_minutes=?,servings=? WHERE id=?`,
        title, clean(body.body, 3000), clean(body.category, 40) || row.category,
        JSON.stringify((body.ingredients || []).map(x => clean(x, 200)).filter(Boolean).slice(0, 60)),
        JSON.stringify((body.steps || []).map(x => clean(x, 1000)).filter(Boolean).slice(0, 60)),
        body.budget ? 1 : 0, body.kid_friendly ? 1 : 0,
        body.price_per_serving === '' || body.price_per_serving == null ? null : Number(body.price_per_serving),
        body.cook_minutes ? Number(body.cook_minutes) : null, body.servings ? Number(body.servings) : null, id);
      const fresh = await dbGet(POST_SELECT + ' WHERE p.id=?', id);
      return send(res, 200, { post: await postRow(fresh, me.id) });
    }
    if (action === 'delete' && req.method === 'POST') {
      if (row.user_id !== me.id && !me.is_admin) return send(res, 403, { error: 'You can only delete your own post.' });
      for (const t of ['likes','saves','comments','ratings','challenge_entries'])
        await dbRun(`DELETE FROM ${t} WHERE post_id=?`, id);
      await dbRun('DELETE FROM posts WHERE id=?', id);
      return send(res, 200, { ok: true });
    }
    if (action === 'report' && req.method === 'POST') {
      await dbRun('INSERT INTO reports(reporter_id,target_type,target_id,target_user_id,reason) VALUES(?,?,?,?,?)',
        me.id, 'post', id, row.user_id, clean(body.reason, 500) || 'Reported from post');
      return send(res, 201, { ok: true });
    }
    if (action === 'like') {
      const has = await dbGet('SELECT 1 FROM likes WHERE user_id=? AND post_id=?', me.id, id);
      if (has) await dbRun('DELETE FROM likes WHERE user_id=? AND post_id=?', me.id, id);
      else { await dbRun('INSERT INTO likes VALUES(?,?)', me.id, id);
        await notify(row.user_id, me.id, 'like', `${me.name} liked your post “${row.title}”`, id); }
      return send(res, 200, { post: await postRow(row, me.id) });
    }
    if (action === 'save') {
      const has = await dbGet('SELECT 1 FROM saves WHERE user_id=? AND post_id=?', me.id, id);
      if (has) await dbRun('DELETE FROM saves WHERE user_id=? AND post_id=?', me.id, id);
      else await dbRun('INSERT INTO saves VALUES(?,?)', me.id, id);
      return send(res, 200, { post: await postRow(row, me.id) });
    }
    if (action === 'comments' && req.method === 'POST') {
      const text = clean(body.body, 1000);
      if (!text) return send(res, 400, { error: 'Write a comment first.' });
      await dbRun('INSERT INTO comments(user_id,post_id,body) VALUES(?,?,?)', me.id, id, text);
      await notify(row.user_id, me.id, 'comment', `${me.name} commented on “${row.title}”`, id);
      const comments = await dbAll(`SELECT c.*,u.name author_name,u.avatar author_avatar FROM comments c
        JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id`, id);
      return send(res, 201, { comments });
    }
    if (action === 'rate' && req.method === 'POST') {
      const stars = Math.min(5, Math.max(1, Number(body.stars) || 0));
      await dbRun('INSERT INTO ratings VALUES(?,?,?) ON CONFLICT(user_id,post_id) DO UPDATE SET stars=excluded.stars', me.id, id, stars);
      return send(res, 200, { post: await postRow(row, me.id) });
    }
  }

  const userMatch = p.match(/^\/api\/users\/(\d+)(\/(follow|block|report))?$/);
  if (userMatch && req.method === 'GET' && !userMatch[2]) {
    const u = await dbGet('SELECT id,name,avatar,bio,created_at FROM users WHERE id=?', Number(userMatch[1]));
    if (!u) return send(res, 404, { error: 'Cook not found.' });
    const posts = await dbAll(POST_SELECT + ' WHERE p.user_id=? ORDER BY p.id DESC', u.id);
    return send(res, 200, { user: { ...u,
      followers: (await dbGet('SELECT COUNT(*) c FROM follows WHERE following_id=?', u.id)).c,
      following: (await dbGet('SELECT COUNT(*) c FROM follows WHERE follower_id=?', u.id)).c,
      is_following: me ? !!await dbGet('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?', me.id, u.id) : false,
      is_blocked: me ? !!await dbGet('SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?', me.id, u.id) : false },
      posts: await Promise.all(posts.map(r => postRow(r, me?.id))) });
  }
  if (userMatch && userMatch[3] === 'block' && req.method === 'POST') {
    if (need()) return;
    const target = Number(userMatch[1]);
    if (target === me.id) return send(res, 400, { error: "You can't block yourself." });
    const has = await dbGet('SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?', me.id, target);
    if (has) await dbRun('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?', me.id, target);
    else {
      await dbRun('INSERT INTO blocks(blocker_id,blocked_id) VALUES(?,?)', me.id, target);
      await dbRun('DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)', me.id, target, target, me.id);
    }
    return send(res, 200, { blocked: !has });
  }
  if (userMatch && userMatch[3] === 'report' && req.method === 'POST') {
    if (need()) return;
    await dbRun('INSERT INTO reports(reporter_id,target_type,target_id,target_user_id,reason) VALUES(?,?,?,?,?)',
      me.id, 'user', Number(userMatch[1]), Number(userMatch[1]), clean(body.reason, 500) || 'Reported cook');
    return send(res, 201, { ok: true });
  }
  if (userMatch && userMatch[3] === 'follow' && req.method === 'POST') {
    if (need()) return;
    const target = Number(userMatch[1]);
    if (target === me.id) return send(res, 400, { error: "You can't follow yourself." });
    if (await isBlockedEither(me.id, target)) return send(res, 403, { error: 'You cannot follow this cook.' });
    const has = await dbGet('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?', me.id, target);
    if (has) await dbRun('DELETE FROM follows WHERE follower_id=? AND following_id=?', me.id, target);
    else { await dbRun('INSERT INTO follows VALUES(?,?)', me.id, target);
      await notify(target, me.id, 'follow', `${me.name} started following you`); }
    return send(res, 200, { following: !has });
  }
  if (p === '/api/profile' && req.method === 'POST') {
    if (need()) return;
    const avatar = body.avatar_data ? saveDataUrl(body.avatar_data) : me.avatar;
    await dbRun('UPDATE users SET name=?, bio=?, avatar=? WHERE id=?', clean(body.name, 80) || me.name, clean(body.bio, 300), avatar, me.id);
    const u = await dbGet('SELECT id,name,email,avatar,bio FROM users WHERE id=?', me.id);
    return send(res, 200, { user: u });
  }
  if (p === '/api/cooks') {
    const rows = await dbAll(`SELECT u.id,u.name,u.avatar,u.bio,
      (SELECT COUNT(*) FROM posts WHERE user_id=u.id) post_count,
      (SELECT COUNT(*) FROM follows WHERE following_id=u.id) followers FROM users u ORDER BY followers DESC, u.id LIMIT 100`);
    const blocked = await blockedIds(me?.id);
    return send(res, 200, { cooks: rows.filter(r => !blocked.has(r.id)) });
  }
  if (p === '/api/notifications') {
    if (need()) return;
    const rows = await dbAll('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100', me.id);
    if (req.method === 'POST') await dbRun('UPDATE notifications SET is_read=1 WHERE user_id=?', me.id);
    return send(res, 200, { notifications: rows,
      unread: rows.filter(r => !r.is_read).length });
  }
  if (p === '/api/messages' && req.method === 'GET') {
    if (need()) return;
    const other = Number(url.searchParams.get('with'));
    if (other) {
      await dbRun('UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=?', other, me.id);
      return send(res, 200, { messages: await dbAll(`SELECT * FROM messages
        WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id`, me.id, other, other, me.id) });
    }
    const rows = await dbAll(`SELECT u.id,u.name,u.avatar,
      (SELECT body FROM messages m WHERE (m.from_id=u.id AND m.to_id=?) OR (m.from_id=? AND m.to_id=u.id)
       ORDER BY m.id DESC LIMIT 1) last_body,
      (SELECT COUNT(*) FROM messages m WHERE m.from_id=u.id AND m.to_id=? AND m.is_read=0) unread
      FROM users u WHERE u.id<>? AND EXISTS(SELECT 1 FROM messages m
        WHERE (m.from_id=u.id AND m.to_id=?) OR (m.from_id=? AND m.to_id=u.id))`, me.id, me.id, me.id, me.id, me.id, me.id);
    return send(res, 200, { conversations: rows });
  }
  if (p === '/api/messages' && req.method === 'POST') {
    if (need()) return;
    const to = Number(body.to_id), text = clean(body.body, 2000);
    if (!to || !text || to === me.id) return send(res, 400, { error: 'Pick a cook and write a message.' });
    if (await isBlockedEither(me.id, to)) return send(res, 403, { error: 'You cannot message this cook.' });
    await dbRun('INSERT INTO messages(from_id,to_id,body) VALUES(?,?,?)', me.id, to, text);
    await notify(to, me.id, 'message', `${me.name} sent you a message`);
    return send(res, 201, { ok: true });
  }
  if (p === '/api/stories' && req.method === 'GET') {
    return send(res, 200, { stories: await dbAll(`SELECT s.*,u.name author_name,u.avatar author_avatar
      FROM stories s JOIN users u ON u.id=s.user_id
      WHERE s.created_at >= datetime('now','-1 day') ORDER BY s.id DESC`) });
  }
  if (p === '/api/stories' && req.method === 'POST') {
    if (need()) return;
    const media = body.media_data ? saveDataUrl(body.media_data) : clean(body.media_url, 500);
    if (!media) return send(res, 400, { error: 'Add a photo for your story.' });
    await dbRun('INSERT INTO stories(user_id,media_url,caption) VALUES(?,?,?)', me.id, media, clean(body.caption, 200));
    return send(res, 201, { ok: true });
  }
  if (p === '/api/challenges' && req.method === 'GET') {
    const rows = await dbAll(`SELECT c.*,u.name author_name,
      (SELECT COUNT(*) FROM challenge_entries WHERE challenge_id=c.id) entry_count
      FROM challenges c JOIN users u ON u.id=c.user_id ORDER BY c.id DESC`);
    for (const c of rows) c.entries = await dbAll(`SELECT p.id,p.title,p.media_url,u.name author_name,
      (SELECT COUNT(*) FROM likes WHERE post_id=p.id) like_count FROM challenge_entries e
      JOIN posts p ON p.id=e.post_id JOIN users u ON u.id=p.user_id WHERE e.challenge_id=?
      ORDER BY like_count DESC`, c.id);
    return send(res, 200, { challenges: rows });
  }
  if (p === '/api/challenges' && req.method === 'POST') {
    if (need()) return;
    const title = clean(body.title, 160);
    if (!title) return send(res, 400, { error: 'Give the challenge a title.' });
    const days = [3,7,14].includes(Number(body.days)) ? Number(body.days) : 7;
    const ends = new Date(Date.now() + days * 86400000).toISOString();
    await dbRun('INSERT INTO challenges(user_id,title,description,ends_at) VALUES(?,?,?,?)', me.id, title, clean(body.description, 1000), ends);
    return send(res, 201, { ok: true });
  }
  const enterMatch = p.match(/^\/api\/challenges\/(\d+)\/enter$/);
  if (enterMatch && req.method === 'POST') {
    if (need()) return;
    const postId = Number(body.post_id);
    const post = await dbGet('SELECT * FROM posts WHERE id=? AND user_id=?', postId, me.id);
    if (!post) return send(res, 400, { error: 'Pick one of your own posts to enter.' });
    await dbRun('INSERT OR IGNORE INTO challenge_entries VALUES(?,?,?)', Number(enterMatch[1]), postId, me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/grocery' && req.method === 'GET') {
    if (need()) return;
    return send(res, 200, { items: await dbAll('SELECT * FROM grocery WHERE user_id=? ORDER BY checked,id', me.id) });
  }
  if (p === '/api/grocery' && req.method === 'POST') {
    if (need()) return;
    const items = (body.items || [body.item]).map(x => clean(x, 200)).filter(Boolean).slice(0, 100);
    for (const item of items) await dbRun('INSERT INTO grocery(user_id,item) VALUES(?,?)', me.id, item);
    return send(res, 201, { items: await dbAll('SELECT * FROM grocery WHERE user_id=? ORDER BY checked,id', me.id) });
  }
  const groceryMatch = p.match(/^\/api\/grocery\/(\d+)$/);
  if (groceryMatch && req.method === 'POST') {
    if (need()) return;
    if (body.action === 'toggle') await dbRun('UPDATE grocery SET checked=1-checked WHERE id=? AND user_id=?', Number(groceryMatch[1]), me.id);
    if (body.action === 'delete') await dbRun('DELETE FROM grocery WHERE id=? AND user_id=?', Number(groceryMatch[1]), me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/grocery-clear' && req.method === 'POST') {
    if (need()) return;
    await dbRun('DELETE FROM grocery WHERE user_id=? AND checked=1', me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/meal-plan' && req.method === 'GET') {
    if (need()) return;
    const week = clean(url.searchParams.get('week'), 20);
    return send(res, 200, { entries: await dbAll('SELECT * FROM meal_plan WHERE user_id=? AND week_start=? ORDER BY id', me.id, week) });
  }
  if (p === '/api/meal-plan' && req.method === 'POST') {
    if (need()) return;
    if (body.action === 'delete') { await dbRun('DELETE FROM meal_plan WHERE id=? AND user_id=?', Number(body.id), me.id); return send(res,200,{ok:true}); }
    if (body.action === 'toggle') { await dbRun('UPDATE meal_plan SET cooked=1-cooked WHERE id=? AND user_id=?', Number(body.id), me.id); return send(res,200,{ok:true}); }
    if (body.action === 'copy-week') {
      const rows = await dbAll('SELECT * FROM meal_plan WHERE user_id=? AND week_start=?', me.id, clean(body.from_week,20));
      for (const r of rows) await dbRun('INSERT INTO meal_plan(user_id,week_start,day,meal,title,post_id,notes) VALUES(?,?,?,?,?,?,?)', me.id, clean(body.to_week,20), r.day, r.meal, r.title, r.post_id, r.notes);
      return send(res, 200, { ok: true });
    }
    const title = clean(body.title, 200);
    if (!title) return send(res, 400, { error: 'Type a meal or pick a recipe.' });
    await dbRun('INSERT INTO meal_plan(user_id,week_start,day,meal,title,post_id,notes) VALUES(?,?,?,?,?,?,?)', me.id, clean(body.week_start,20), clean(body.day,20), clean(body.meal,20), title,
        body.post_id ? Number(body.post_id) : null, clean(body.notes,300));
    return send(res, 201, { ok: true });
  }
  if (p === '/api/lives' && req.method === 'GET') {
    let lives = await dbAll(`SELECT l.*,u.name author_name,u.avatar author_avatar,
      (SELECT COUNT(*) FROM live_replay_chunks WHERE live_id=l.id) replay_chunks
      FROM lives l JOIN users u ON u.id=l.user_id ORDER BY l.is_live DESC,l.id DESC LIMIT 50`);
    const blocked = await blockedIds(me?.id);
    if (blocked.size) lives = lives.filter(l => !blocked.has(l.user_id));
    for (const l of lives) l.has_replay = !l.is_live && l.replay_chunks > 0;
    return send(res, 200, { lives });
  }
  if (p === '/api/lives' && req.method === 'POST') {
    if (need()) return;
    if (body.action === 'end') {
      await dbRun("UPDATE lives SET is_live=0, ended_at=datetime('now'), replay_status=CASE WHEN (SELECT COUNT(*) FROM live_replay_chunks WHERE live_id=lives.id)>0 THEN 'ready' ELSE replay_status END WHERE id=? AND user_id=?", Number(body.id), me.id);
      return send(res,200,{ok:true});
    }
    if (body.action === 'delete') {
      const live = await dbGet('SELECT * FROM lives WHERE id=?', Number(body.id));
      if (!live) return send(res, 404, { error: 'Live not found.' });
      if (live.user_id !== me.id && !me.is_admin) return send(res, 403, { error: 'You can only delete your own live.' });
      await dbRun('DELETE FROM live_replay_chunks WHERE live_id=?', live.id);
      await dbRun('DELETE FROM live_chat WHERE live_id=?', live.id);
      await dbRun('DELETE FROM lives WHERE id=?', live.id);
      return send(res, 200, { ok: true });
    }
    if (body.action === 'report') {
      const live = await dbGet('SELECT * FROM lives WHERE id=?', Number(body.id));
      if (!live) return send(res, 404, { error: 'Live not found.' });
      await dbRun('INSERT INTO reports(reporter_id,target_type,target_id,target_user_id,reason) VALUES(?,?,?,?,?)',
        me.id, 'live', live.id, live.user_id, clean(body.reason, 500) || 'Reported live');
      return send(res, 201, { ok: true });
    }
    if (body.action === 'heart') { await dbRun('UPDATE lives SET hearts=hearts+1 WHERE id=?', Number(body.id)); return send(res,200,{ok:true}); }
    const title = clean(body.title, 160) || `${me.name} is cooking live`;
    const info = await dbRun('INSERT INTO lives(user_id,title) VALUES(?,?)', me.id, title);
    const followers = await dbAll('SELECT follower_id FROM follows WHERE following_id=?', me.id);
    for (const f of followers)
      await notify(f.follower_id, me.id, 'live', `🔴 ${me.name} is live now: ${title}`);
    return send(res, 201, { id: Number(info.lastInsertRowid) });
  }
  const replayMatch = p.match(/^\/api\/lives\/(\d+)\/replay(-chunk)?$/);
  if (replayMatch && replayMatch[2] && req.method === 'POST') {
    if (need()) return;
    const live = await dbGet('SELECT * FROM lives WHERE id=?', Number(replayMatch[1]));
    if (!live || live.user_id !== me.id) return send(res, 403, { error: 'Only the host can save this replay.' });
    const data = String(body.data || '');
    if (!/^[A-Za-z0-9+/=]+$/.test(data) || data.length > 2 * 1024 * 1024)
      return send(res, 400, { error: 'Replay piece was too big.' });
    const total = await dbGet('SELECT COALESCE(SUM(LENGTH(data)),0) s, COUNT(*) c FROM live_replay_chunks WHERE live_id=?', live.id);
    if (total.s > 140 * 1024 * 1024) return send(res, 413, { error: 'Replay is full for this live (about 100 MB). The live keeps going, the replay stops saving here.' });
    await dbRun('INSERT OR REPLACE INTO live_replay_chunks(live_id,seq,data) VALUES(?,?,?)',
      live.id, Math.max(0, Number(body.seq) || 0), data);
    if (body.mime) await dbRun('UPDATE lives SET replay_mime=?, replay_status=? WHERE id=?',
      clean(body.mime, 80), live.is_live ? 'recording' : 'ready', live.id);
    return send(res, 201, { ok: true, chunks: total.c + 1 });
  }
  if (replayMatch && !replayMatch[2] && req.method === 'GET') {
    if (need()) return;
    const live = await dbGet('SELECT * FROM lives WHERE id=?', Number(replayMatch[1]));
    if (!live) return send(res, 404, { error: 'Live not found.' });
    if (await isBlockedEither(me.id, live.user_id)) return send(res, 404, { error: 'Live not found.' });
    const chunks = await dbAll('SELECT data FROM live_replay_chunks WHERE live_id=? ORDER BY seq', live.id);
    if (!chunks.length) return send(res, 404, { error: 'No replay was saved for this live.' });
    const buf = Buffer.concat(chunks.map(c => Buffer.from(c.data, 'base64')));
    res.writeHead(200, { 'Content-Type': live.replay_mime || 'video/webm',
      'Content-Length': buf.length, 'Cache-Control': 'private, max-age=3600' });
    return res.end(buf);
  }
  const liveChat = p.match(/^\/api\/lives\/(\d+)\/chat$/);
  if (liveChat && req.method === 'GET') {
    return send(res, 200, { chat: await dbAll(`SELECT c.*,u.name author_name FROM live_chat c
      JOIN users u ON u.id=c.user_id WHERE c.live_id=? ORDER BY c.id DESC LIMIT 100`, Number(liveChat[1])).reverse() });
  }
  if (liveChat && req.method === 'POST') {
    if (need()) return;
    const text = clean(body.body, 500);
    if (!text) return send(res, 400, { error: 'Write something first.' });
    const liveRow = await dbGet('SELECT user_id FROM lives WHERE id=?', Number(liveChat[1]));
    if (liveRow && await isBlockedEither(me.id, liveRow.user_id))
      return send(res, 403, { error: 'You cannot chat in this live.' });
    await dbRun('INSERT INTO live_chat(live_id,user_id,body) VALUES(?,?,?)', Number(liveChat[1]), me.id, text);
    return send(res, 201, { ok: true });
  }

  if (p === '/api/livekit-token' && req.method === 'POST') {
    if (need()) return;
    const lkUrl = process.env.LIVEKIT_URL || '';
    const lkKey = process.env.LIVEKIT_API_KEY || '';
    const lkSecret = process.env.LIVEKIT_API_SECRET || '';
    if (!lkUrl || !lkKey || !lkSecret)
      return send(res, 503, { error: 'Live video is not set up yet. Chat and hearts still work.' });
    const live = await dbGet('SELECT * FROM lives WHERE id=?', Number(body.id));
    if (!live || !live.is_live) return send(res, 404, { error: 'That live has ended.' });
    if (await isBlockedEither(me.id, live.user_id)) return send(res, 403, { error: 'You cannot watch this live.' });
    const isHost = live.user_id === me.id;
    const now = Math.floor(Date.now() / 1000);
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({
      iss: lkKey, sub: String(me.id), name: me.name, nbf: now, exp: now + 4 * 3600,
      video: { room: 'skillet-live-' + live.id, roomJoin: true,
        canPublish: isHost, canSubscribe: true, canPublishData: true } });
    const sig = crypto.createHmac('sha256', lkSecret).update(unsigned).digest('base64url');
    return send(res, 200, { url: lkUrl, token: unsigned + '.' + sig, host: isHost });
  }
  if (p === '/api/admin' && req.method === 'GET') {
    if (need()) return;
    if (!me.is_admin) return send(res, 403, { error: 'Admin only.' });
    const counts = {};
    for (const t of ['users','posts','lives','comments','reports'])
      counts[t] = (await dbGet(`SELECT COUNT(*) c FROM ${t}`)).c;
    counts.open_reports = (await dbGet("SELECT COUNT(*) c FROM reports WHERE status='open'")).c;
    return send(res, 200, {
      counts,
      users: await dbAll(`SELECT u.id,u.name,u.email,u.is_banned,u.created_at,
        (SELECT COUNT(*) FROM posts WHERE user_id=u.id) post_count FROM users u ORDER BY u.id`),
      reports: await dbAll(`SELECT r.*,u.name reporter_name FROM reports r
        LEFT JOIN users u ON u.id=r.reporter_id ORDER BY r.status='open' DESC, r.id DESC LIMIT 100`),
      posts: await dbAll(`SELECT p.id,p.title,p.user_id,u.name author_name,p.created_at
        FROM posts p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 50`),
      lives: await dbAll(`SELECT l.id,l.title,l.user_id,l.is_live,u.name author_name,l.created_at,
        (SELECT COUNT(*) FROM live_replay_chunks WHERE live_id=l.id) replay_chunks
        FROM lives l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 50`),
    });
  }
  if (p === '/api/admin/action' && req.method === 'POST') {
    if (need()) return;
    if (!me.is_admin) return send(res, 403, { error: 'Admin only.' });
    const id = Number(body.id);
    if (body.action === 'ban-user' || body.action === 'unban-user') {
      if (id === me.id) return send(res, 400, { error: "You can't turn off your own admin account." });
      await dbRun('UPDATE users SET is_banned=? WHERE id=?', body.action === 'ban-user' ? 1 : 0, id);
      if (body.action === 'ban-user') await dbRun('DELETE FROM sessions WHERE user_id=?', id);
    } else if (body.action === 'resolve-report') {
      await dbRun("UPDATE reports SET status='done' WHERE id=?", id);
    } else if (body.action === 'delete-post') {
      for (const t of ['likes','saves','comments','ratings','challenge_entries'])
        await dbRun(`DELETE FROM ${t} WHERE post_id=?`, id);
      await dbRun('DELETE FROM posts WHERE id=?', id);
    } else if (body.action === 'delete-live') {
      await dbRun('DELETE FROM live_replay_chunks WHERE live_id=?', id);
      await dbRun('DELETE FROM live_chat WHERE live_id=?', id);
      await dbRun('DELETE FROM lives WHERE id=?', id);
    } else return send(res, 400, { error: 'Unknown admin action.' });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found.' });
}

const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
  '.json':'application/json', '.webmanifest':'application/manifest+json', '.webp':'image/webp',
  '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif',
  '.mp4':'video/mp4', '.webm':'video/webm', '.mov':'video/quicktime', '.svg':'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let file;
    if (url.pathname.startsWith('/uploads/')) file = path.join(UPLOADS, path.basename(url.pathname));
    else if (url.pathname === '/') file = path.join(PUBLIC, 'index.html');
    else file = path.join(PUBLIC, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(PUBLIC) && !file.startsWith(UPLOADS)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(file, (err, data) => {
      if (err) { // SPA fallback
        return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, html) => {
          res.writeHead(e2 ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html || 'Not found'); });
      }
      const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' };
      if (path.basename(file) === 'sw.js') headers['Cache-Control'] = 'no-cache';
      res.writeHead(200, headers); res.end(data);
    });
  } catch (e) { console.error(e); send(res, 500, { error: 'Something went wrong on the server.' }); }
});
initDb().then(() => server.listen(PORT, () =>
  console.log(`Daily Skillet is running at http://localhost:${PORT} (${localDb ? 'local database' : 'permanent Turso database'})`)))
  .catch(e => { console.error('Database setup failed:', e.message); process.exit(1); });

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
const db = new DatabaseSync(path.join(DATA, 'daily-skillet.db'));
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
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
`);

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
function currentUser(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/ds_session=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = db.prepare(`SELECT u.id,u.name,u.email,u.avatar,u.bio FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).get(tokenHash(m[1]));
  return row || null;
}
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions(token_hash,user_id) VALUES(?,?)').run(tokenHash(token), userId);
  return { 'Set-Cookie': `ds_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60*60*24*30}` };
}
function notify(userId, actorId, kind, text, postId = null) {
  if (!userId || userId === actorId) return;
  db.prepare('INSERT INTO notifications(user_id,actor_id,kind,text,post_id) VALUES(?,?,?,?,?)')
    .run(userId, actorId, kind, text, postId);
}
function saveDataUrl(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif)|video\/(?:mp4|webm|quicktime));base64,(.+)$/.exec(dataUrl || '');
  if (!m) return '';
  const ext = { 'image/png':'png','image/jpeg':'jpg','image/jpg':'jpg','image/webp':'webp','image/gif':'gif',
    'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov' }[m[1]];
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), Buffer.from(m[2], 'base64'));
  return '/uploads/' + name;
}
const clean = (v, max=500) => String(v ?? '').trim().slice(0, max);
function postRow(r, meId) {
  if (!r) return null;
  const likes = db.prepare('SELECT COUNT(*) c FROM likes WHERE post_id=?').get(r.id).c;
  const comments = db.prepare('SELECT COUNT(*) c FROM comments WHERE post_id=?').get(r.id).c;
  const rating = db.prepare('SELECT AVG(stars) a, COUNT(*) c FROM ratings WHERE post_id=?').get(r.id);
  return { ...r, ingredients: JSON.parse(r.ingredients || '[]'), steps: JSON.parse(r.steps || '[]'),
    budget: !!r.budget, kid_friendly: !!r.kid_friendly, like_count: likes, comment_count: comments,
    rating_avg: rating.a ? Math.round(rating.a * 10) / 10 : null, rating_count: rating.c,
    liked: meId ? !!db.prepare('SELECT 1 FROM likes WHERE user_id=? AND post_id=?').get(meId, r.id) : false,
    saved: meId ? !!db.prepare('SELECT 1 FROM saves WHERE user_id=? AND post_id=?').get(meId, r.id) : false,
    my_stars: meId ? (db.prepare('SELECT stars FROM ratings WHERE user_id=? AND post_id=?').get(meId, r.id)?.stars || 0) : 0 };
}
const POST_SELECT = `SELECT p.*, u.name AS author_name, u.avatar AS author_avatar
  FROM posts p JOIN users u ON u.id=p.user_id`;

async function api(req, res, url) {
  const me = currentUser(req);
  const need = () => { if (!me) { send(res, 401, { error: 'Please log in first.' }); return true; } return false; };
  const p = url.pathname;
  const body = req.method === 'GET' ? {} : await readBody(req).catch(() => ({}));

  if (p === '/api/register' && req.method === 'POST') {
    const name = clean(body.name, 80), email = clean(body.email, 160).toLowerCase(), pw = String(body.password || '');
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || pw.length < 6)
      return send(res, 400, { error: 'Enter your name, a real email, and a password of at least 6 characters.' });
    try {
      const info = db.prepare('INSERT INTO users(name,email,pass_hash) VALUES(?,?,?)').run(name, email, hashPass(pw));
      const user = { id: Number(info.lastInsertRowid), name, email, avatar: '', bio: '' };
      return send(res, 201, { user }, startSession(res, user.id));
    } catch { return send(res, 409, { error: 'That email already has an account. Try logging in.' }); }
  }
  if (p === '/api/login' && req.method === 'POST') {
    const email = clean(body.email, 160).toLowerCase();
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    if (!u || !checkPass(String(body.password || ''), u.pass_hash))
      return send(res, 401, { error: 'Email or password is not right.' });
    return send(res, 200, { user: { id: u.id, name: u.name, email: u.email, avatar: u.avatar, bio: u.bio } },
      startSession(res, u.id));
  }
  if (p === '/api/logout' && req.method === 'POST') {
    const m = (req.headers.cookie || '').match(/ds_session=([A-Za-z0-9_-]+)/);
    if (m) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(m[1]));
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'ds_session=; HttpOnly; Path=/; Max-Age=0' });
  }
  if (p === '/api/me') return send(res, 200, { user: me });

  if (p === '/api/recipe-of-the-day') {
    const rows = db.prepare(POST_SELECT + " WHERE p.kind='recipe'").all();
    if (!rows.length) return send(res, 200, { recipe: null });
    const day = Math.floor(Date.now() / 86400000);
    const scored = rows.map(r => ({ r, s: db.prepare('SELECT COUNT(*) c FROM likes WHERE post_id=?').get(r.id).c +
      db.prepare('SELECT COUNT(*) c FROM saves WHERE post_id=?').get(r.id).c })).sort((a,b)=>b.s-a.s);
    const pool = scored.slice(0, Math.min(10, scored.length));
    return send(res, 200, { recipe: postRow(pool[day % pool.length].r, me?.id) });
  }

  if (p === '/api/posts' && req.method === 'GET') {
    const q = clean(url.searchParams.get('q'), 100).toLowerCase();
    const kind = url.searchParams.get('kind'), cat = url.searchParams.get('category');
    const feed = url.searchParams.get('feed');
    let rows = db.prepare(POST_SELECT + ' ORDER BY p.created_at DESC, p.id DESC LIMIT 200').all();
    if (kind) rows = rows.filter(r => r.kind === kind);
    if (cat && cat !== 'All') rows = rows.filter(r => r.category === cat);
    if (url.searchParams.get('budget') === '1') rows = rows.filter(r => r.budget);
    if (url.searchParams.get('kid') === '1') rows = rows.filter(r => r.kid_friendly);
    const cap = parseFloat(url.searchParams.get('cap'));
    if (!Number.isNaN(cap)) rows = rows.filter(r => r.price_per_serving != null && r.price_per_serving <= cap);
    if (feed === 'following' && me) {
      const ids = new Set(db.prepare('SELECT following_id FROM follows WHERE follower_id=?').all(me.id).map(r=>r.following_id));
      rows = rows.filter(r => ids.has(r.user_id));
    }
    if (feed === 'saved' && me) {
      const ids = new Set(db.prepare('SELECT post_id FROM saves WHERE user_id=?').all(me.id).map(r=>r.post_id));
      rows = rows.filter(r => ids.has(r.id));
    }
    if (q) rows = rows.filter(r => (r.title + ' ' + r.body + ' ' + r.ingredients).toLowerCase().includes(q));
    return send(res, 200, { posts: rows.map(r => postRow(r, me?.id)) });
  }
  if (p === '/api/posts' && req.method === 'POST') {
    if (need()) return;
    const kind = ['recipe','photo','reel'].includes(body.kind) ? body.kind : 'recipe';
    const title = clean(body.title, 160);
    if (!title) return send(res, 400, { error: 'Give it a title first.' });
    const media = body.media_data ? saveDataUrl(body.media_data) : clean(body.media_url, 500);
    const info = db.prepare(`INSERT INTO posts(user_id,kind,title,body,category,ingredients,steps,media_url,
      budget,kid_friendly,price_per_serving,cook_minutes,servings) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      me.id, kind, title, clean(body.body, 3000), clean(body.category, 40) || 'Dinner',
      JSON.stringify((body.ingredients || []).map(x => clean(x, 200)).filter(Boolean).slice(0, 60)),
      JSON.stringify((body.steps || []).map(x => clean(x, 1000)).filter(Boolean).slice(0, 60)),
      media, body.budget ? 1 : 0, body.kid_friendly ? 1 : 0,
      body.price_per_serving === '' || body.price_per_serving == null ? null : Number(body.price_per_serving),
      body.cook_minutes ? Number(body.cook_minutes) : null, body.servings ? Number(body.servings) : null);
    const row = db.prepare(POST_SELECT + ' WHERE p.id=?').get(Number(info.lastInsertRowid));
    return send(res, 201, { post: postRow(row, me.id) });
  }
  const postMatch = p.match(/^\/api\/posts\/(\d+)(\/(like|save|comments|rate))?$/);
  if (postMatch) {
    const id = Number(postMatch[1]), action = postMatch[3];
    const row = db.prepare(POST_SELECT + ' WHERE p.id=?').get(id);
    if (!row) return send(res, 404, { error: 'Post not found.' });
    if (!action && req.method === 'GET') {
      const comments = db.prepare(`SELECT c.*,u.name author_name,u.avatar author_avatar FROM comments c
        JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id`).all(id);
      return send(res, 200, { post: postRow(row, me?.id), comments });
    }
    if (need()) return;
    if (action === 'like') {
      const has = db.prepare('SELECT 1 FROM likes WHERE user_id=? AND post_id=?').get(me.id, id);
      if (has) db.prepare('DELETE FROM likes WHERE user_id=? AND post_id=?').run(me.id, id);
      else { db.prepare('INSERT INTO likes VALUES(?,?)').run(me.id, id);
        notify(row.user_id, me.id, 'like', `${me.name} liked your post “${row.title}”`, id); }
      return send(res, 200, { post: postRow(row, me.id) });
    }
    if (action === 'save') {
      const has = db.prepare('SELECT 1 FROM saves WHERE user_id=? AND post_id=?').get(me.id, id);
      if (has) db.prepare('DELETE FROM saves WHERE user_id=? AND post_id=?').run(me.id, id);
      else db.prepare('INSERT INTO saves VALUES(?,?)').run(me.id, id);
      return send(res, 200, { post: postRow(row, me.id) });
    }
    if (action === 'comments' && req.method === 'POST') {
      const text = clean(body.body, 1000);
      if (!text) return send(res, 400, { error: 'Write a comment first.' });
      db.prepare('INSERT INTO comments(user_id,post_id,body) VALUES(?,?,?)').run(me.id, id, text);
      notify(row.user_id, me.id, 'comment', `${me.name} commented on “${row.title}”`, id);
      const comments = db.prepare(`SELECT c.*,u.name author_name,u.avatar author_avatar FROM comments c
        JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id`).all(id);
      return send(res, 201, { comments });
    }
    if (action === 'rate' && req.method === 'POST') {
      const stars = Math.min(5, Math.max(1, Number(body.stars) || 0));
      db.prepare('INSERT INTO ratings VALUES(?,?,?) ON CONFLICT(user_id,post_id) DO UPDATE SET stars=excluded.stars')
        .run(me.id, id, stars);
      return send(res, 200, { post: postRow(row, me.id) });
    }
  }

  const userMatch = p.match(/^\/api\/users\/(\d+)(\/follow)?$/);
  if (userMatch && req.method === 'GET' && !userMatch[2]) {
    const u = db.prepare('SELECT id,name,avatar,bio,created_at FROM users WHERE id=?').get(Number(userMatch[1]));
    if (!u) return send(res, 404, { error: 'Cook not found.' });
    const posts = db.prepare(POST_SELECT + ' WHERE p.user_id=? ORDER BY p.id DESC').all(u.id);
    return send(res, 200, { user: { ...u,
      followers: db.prepare('SELECT COUNT(*) c FROM follows WHERE following_id=?').get(u.id).c,
      following: db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(u.id).c,
      is_following: me ? !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?').get(me.id, u.id) : false },
      posts: posts.map(r => postRow(r, me?.id)) });
  }
  if (userMatch && userMatch[2] && req.method === 'POST') {
    if (need()) return;
    const target = Number(userMatch[1]);
    if (target === me.id) return send(res, 400, { error: "You can't follow yourself." });
    const has = db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?').get(me.id, target);
    if (has) db.prepare('DELETE FROM follows WHERE follower_id=? AND following_id=?').run(me.id, target);
    else { db.prepare('INSERT INTO follows VALUES(?,?)').run(me.id, target);
      notify(target, me.id, 'follow', `${me.name} started following you`); }
    return send(res, 200, { following: !has });
  }
  if (p === '/api/profile' && req.method === 'POST') {
    if (need()) return;
    const avatar = body.avatar_data ? saveDataUrl(body.avatar_data) : me.avatar;
    db.prepare('UPDATE users SET name=?, bio=?, avatar=? WHERE id=?')
      .run(clean(body.name, 80) || me.name, clean(body.bio, 300), avatar, me.id);
    const u = db.prepare('SELECT id,name,email,avatar,bio FROM users WHERE id=?').get(me.id);
    return send(res, 200, { user: u });
  }
  if (p === '/api/cooks') {
    const rows = db.prepare(`SELECT u.id,u.name,u.avatar,u.bio,
      (SELECT COUNT(*) FROM posts WHERE user_id=u.id) post_count,
      (SELECT COUNT(*) FROM follows WHERE following_id=u.id) followers FROM users u ORDER BY followers DESC, u.id LIMIT 100`).all();
    return send(res, 200, { cooks: rows });
  }
  if (p === '/api/notifications') {
    if (need()) return;
    const rows = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100').all(me.id);
    if (req.method === 'POST') db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(me.id);
    return send(res, 200, { notifications: rows,
      unread: rows.filter(r => !r.is_read).length });
  }
  if (p === '/api/messages' && req.method === 'GET') {
    if (need()) return;
    const other = Number(url.searchParams.get('with'));
    if (other) {
      db.prepare('UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=?').run(other, me.id);
      return send(res, 200, { messages: db.prepare(`SELECT * FROM messages
        WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id`).all(me.id, other, other, me.id) });
    }
    const rows = db.prepare(`SELECT u.id,u.name,u.avatar,
      (SELECT body FROM messages m WHERE (m.from_id=u.id AND m.to_id=?) OR (m.from_id=? AND m.to_id=u.id)
       ORDER BY m.id DESC LIMIT 1) last_body,
      (SELECT COUNT(*) FROM messages m WHERE m.from_id=u.id AND m.to_id=? AND m.is_read=0) unread
      FROM users u WHERE u.id<>? AND EXISTS(SELECT 1 FROM messages m
        WHERE (m.from_id=u.id AND m.to_id=?) OR (m.from_id=? AND m.to_id=u.id))`)
      .all(me.id, me.id, me.id, me.id, me.id, me.id);
    return send(res, 200, { conversations: rows });
  }
  if (p === '/api/messages' && req.method === 'POST') {
    if (need()) return;
    const to = Number(body.to_id), text = clean(body.body, 2000);
    if (!to || !text || to === me.id) return send(res, 400, { error: 'Pick a cook and write a message.' });
    db.prepare('INSERT INTO messages(from_id,to_id,body) VALUES(?,?,?)').run(me.id, to, text);
    notify(to, me.id, 'message', `${me.name} sent you a message`);
    return send(res, 201, { ok: true });
  }
  if (p === '/api/stories' && req.method === 'GET') {
    return send(res, 200, { stories: db.prepare(`SELECT s.*,u.name author_name,u.avatar author_avatar
      FROM stories s JOIN users u ON u.id=s.user_id
      WHERE s.created_at >= datetime('now','-1 day') ORDER BY s.id DESC`).all() });
  }
  if (p === '/api/stories' && req.method === 'POST') {
    if (need()) return;
    const media = body.media_data ? saveDataUrl(body.media_data) : clean(body.media_url, 500);
    if (!media) return send(res, 400, { error: 'Add a photo for your story.' });
    db.prepare('INSERT INTO stories(user_id,media_url,caption) VALUES(?,?,?)').run(me.id, media, clean(body.caption, 200));
    return send(res, 201, { ok: true });
  }
  if (p === '/api/challenges' && req.method === 'GET') {
    const rows = db.prepare(`SELECT c.*,u.name author_name,
      (SELECT COUNT(*) FROM challenge_entries WHERE challenge_id=c.id) entry_count
      FROM challenges c JOIN users u ON u.id=c.user_id ORDER BY c.id DESC`).all();
    for (const c of rows) c.entries = db.prepare(`SELECT p.id,p.title,p.media_url,u.name author_name,
      (SELECT COUNT(*) FROM likes WHERE post_id=p.id) like_count FROM challenge_entries e
      JOIN posts p ON p.id=e.post_id JOIN users u ON u.id=p.user_id WHERE e.challenge_id=?
      ORDER BY like_count DESC`).all(c.id);
    return send(res, 200, { challenges: rows });
  }
  if (p === '/api/challenges' && req.method === 'POST') {
    if (need()) return;
    const title = clean(body.title, 160);
    if (!title) return send(res, 400, { error: 'Give the challenge a title.' });
    const days = [3,7,14].includes(Number(body.days)) ? Number(body.days) : 7;
    const ends = new Date(Date.now() + days * 86400000).toISOString();
    db.prepare('INSERT INTO challenges(user_id,title,description,ends_at) VALUES(?,?,?,?)')
      .run(me.id, title, clean(body.description, 1000), ends);
    return send(res, 201, { ok: true });
  }
  const enterMatch = p.match(/^\/api\/challenges\/(\d+)\/enter$/);
  if (enterMatch && req.method === 'POST') {
    if (need()) return;
    const postId = Number(body.post_id);
    const post = db.prepare('SELECT * FROM posts WHERE id=? AND user_id=?').get(postId, me.id);
    if (!post) return send(res, 400, { error: 'Pick one of your own posts to enter.' });
    db.prepare('INSERT OR IGNORE INTO challenge_entries VALUES(?,?,?)').run(Number(enterMatch[1]), postId, me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/grocery' && req.method === 'GET') {
    if (need()) return;
    return send(res, 200, { items: db.prepare('SELECT * FROM grocery WHERE user_id=? ORDER BY checked,id').all(me.id) });
  }
  if (p === '/api/grocery' && req.method === 'POST') {
    if (need()) return;
    const items = (body.items || [body.item]).map(x => clean(x, 200)).filter(Boolean).slice(0, 100);
    const ins = db.prepare('INSERT INTO grocery(user_id,item) VALUES(?,?)');
    for (const item of items) ins.run(me.id, item);
    return send(res, 201, { items: db.prepare('SELECT * FROM grocery WHERE user_id=? ORDER BY checked,id').all(me.id) });
  }
  const groceryMatch = p.match(/^\/api\/grocery\/(\d+)$/);
  if (groceryMatch && req.method === 'POST') {
    if (need()) return;
    if (body.action === 'toggle') db.prepare('UPDATE grocery SET checked=1-checked WHERE id=? AND user_id=?').run(Number(groceryMatch[1]), me.id);
    if (body.action === 'delete') db.prepare('DELETE FROM grocery WHERE id=? AND user_id=?').run(Number(groceryMatch[1]), me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/grocery-clear' && req.method === 'POST') {
    if (need()) return;
    db.prepare('DELETE FROM grocery WHERE user_id=? AND checked=1').run(me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/meal-plan' && req.method === 'GET') {
    if (need()) return;
    const week = clean(url.searchParams.get('week'), 20);
    return send(res, 200, { entries: db.prepare('SELECT * FROM meal_plan WHERE user_id=? AND week_start=? ORDER BY id').all(me.id, week) });
  }
  if (p === '/api/meal-plan' && req.method === 'POST') {
    if (need()) return;
    if (body.action === 'delete') { db.prepare('DELETE FROM meal_plan WHERE id=? AND user_id=?').run(Number(body.id), me.id); return send(res,200,{ok:true}); }
    if (body.action === 'toggle') { db.prepare('UPDATE meal_plan SET cooked=1-cooked WHERE id=? AND user_id=?').run(Number(body.id), me.id); return send(res,200,{ok:true}); }
    if (body.action === 'copy-week') {
      const rows = db.prepare('SELECT * FROM meal_plan WHERE user_id=? AND week_start=?').all(me.id, clean(body.from_week,20));
      const ins = db.prepare('INSERT INTO meal_plan(user_id,week_start,day,meal,title,post_id,notes) VALUES(?,?,?,?,?,?,?)');
      for (const r of rows) ins.run(me.id, clean(body.to_week,20), r.day, r.meal, r.title, r.post_id, r.notes);
      return send(res, 200, { ok: true });
    }
    const title = clean(body.title, 200);
    if (!title) return send(res, 400, { error: 'Type a meal or pick a recipe.' });
    db.prepare('INSERT INTO meal_plan(user_id,week_start,day,meal,title,post_id,notes) VALUES(?,?,?,?,?,?,?)')
      .run(me.id, clean(body.week_start,20), clean(body.day,20), clean(body.meal,20), title,
        body.post_id ? Number(body.post_id) : null, clean(body.notes,300));
    return send(res, 201, { ok: true });
  }
  if (p === '/api/lives' && req.method === 'GET') {
    return send(res, 200, { lives: db.prepare(`SELECT l.*,u.name author_name,u.avatar author_avatar
      FROM lives l JOIN users u ON u.id=l.user_id ORDER BY l.is_live DESC,l.id DESC LIMIT 50`).all() });
  }
  if (p === '/api/lives' && req.method === 'POST') {
    if (need()) return;
    if (body.action === 'end') { db.prepare('UPDATE lives SET is_live=0 WHERE id=? AND user_id=?').run(Number(body.id), me.id); return send(res,200,{ok:true}); }
    if (body.action === 'heart') { db.prepare('UPDATE lives SET hearts=hearts+1 WHERE id=?').run(Number(body.id)); return send(res,200,{ok:true}); }
    const title = clean(body.title, 160) || `${me.name} is cooking live`;
    const info = db.prepare('INSERT INTO lives(user_id,title) VALUES(?,?)').run(me.id, title);
    return send(res, 201, { id: Number(info.lastInsertRowid) });
  }
  const liveChat = p.match(/^\/api\/lives\/(\d+)\/chat$/);
  if (liveChat && req.method === 'GET') {
    return send(res, 200, { chat: db.prepare(`SELECT c.*,u.name author_name FROM live_chat c
      JOIN users u ON u.id=c.user_id WHERE c.live_id=? ORDER BY c.id DESC LIMIT 100`).all(Number(liveChat[1])).reverse() });
  }
  if (liveChat && req.method === 'POST') {
    if (need()) return;
    const text = clean(body.body, 500);
    if (!text) return send(res, 400, { error: 'Write something first.' });
    db.prepare('INSERT INTO live_chat(live_id,user_id,body) VALUES(?,?,?)').run(Number(liveChat[1]), me.id, text);
    return send(res, 201, { ok: true });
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
server.listen(PORT, () => console.log(`Daily Skillet is running at http://localhost:${PORT}`));

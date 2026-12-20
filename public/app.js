'use strict';
/* Daily Skillet front end — plain JavaScript, no build step. */
const $app = document.getElementById('app');
const $modal = document.getElementById('modal-root');
let me = null;
let deferredInstall = null;
const CATEGORIES = ['Breakfast','Lunch','Dinner','Baking','Desserts','Quick Meals','Kids Favorites','Snacks'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' },
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.getElementById('toast-root').appendChild(t);
  setTimeout(() => t.remove(), 3200);
}
function avatarHtml(user, size) {
  if (user && user.avatar) return `<span class="avatar" ${size?`style="width:${size}px;height:${size}px"`:''}><img src="${esc(user.avatar)}" alt=""></span>`;
  const initial = esc(((user && (user.name || user.author_name)) || '?').trim().charAt(0).toUpperCase() || '?');
  return `<span class="avatar" ${size?`style="width:${size}px;height:${size}px"`:''}>${initial}</span>`;
}
function badges(p) {
  return `<span class="badge cat">${esc(p.category)}</span>` +
    (p.budget ? `<span class="badge budget">Budget${p.price_per_serving != null ? ' · $' + Number(p.price_per_serving).toFixed(2) + '/serving' : ''}</span>` : '') +
    (p.kid_friendly ? '<span class="badge kid">Kid-friendly</span>' : '');
}
function mediaHtml(p, cls='media') {
  if (!p.media_url) return '';
  if (p.kind === 'reel' || /\.(mp4|webm|mov)$/i.test(p.media_url))
    return `<video class="${cls}" src="${esc(p.media_url)}" controls playsinline preload="metadata"></video>`;
  return `<img class="${cls}" src="${esc(p.media_url)}" alt="${esc(p.title)}">`;
}
function postCard(p) {
  return `<article class="card" data-post="${p.id}">
    <div class="author">${avatarHtml({name:p.author_name, avatar:p.author_avatar})}
      <div><a href="#/cook/${p.user_id}"><strong>${esc(p.author_name)}</strong></a>
      <div class="muted small">${new Date(p.created_at.replace(' ','T')+'Z').toLocaleDateString()}</div></div></div>
    <h3 style="margin:6px 0"><a href="#/post/${p.id}">${esc(p.title)}</a></h3>
    <div>${badges(p)}</div>
    ${p.body ? `<p>${esc(p.body)}</p>` : ''}
    ${mediaHtml(p)}
    ${p.rating_avg ? `<p>⭐ ${p.rating_avg} (${p.rating_count} rating${p.rating_count>1?'s':''})</p>` : ''}
    <div class="actions">
      <button class="chip ${p.liked?'on':''}" data-act="like" data-id="${p.id}">❤️ ${p.like_count}</button>
      <a class="chip" href="#/post/${p.id}">💬 ${p.comment_count}</a>
      <button class="chip ${p.saved?'on':''}" data-act="save" data-id="${p.id}">🔖 ${p.saved?'Saved':'Save'}</button>
      ${p.kind==='recipe' ? `<a class="chip" href="#/cook-mode/${p.id}">👩‍🍳 Cook Mode</a>` : ''}
      ${me && (me.id===p.user_id || me.is_admin) ? `<a class="chip" href="#/post-edit/${p.id}">✏️ Edit</a>
      <button class="chip" data-act="delete" data-id="${p.id}">🗑️ Delete</button>` : ''}
      ${me && me.id!==p.user_id ? `<button class="chip" data-act="report" data-id="${p.id}">🚩 Report</button>` : ''}
    </div></article>`;
}
function header(active) {
  const tabs = [['#/','🏠','Home'],['#/recipes','📖','Recipes'],['#/photos','📷','Photos'],
    ['#/reels','🎬','Reels'],['#/live','🔴','Live'],['#/more','☰','More']];
  return `<header class="top"><div class="wrap">
    <img class="logo" src="/logo.webp" alt="Daily Skillet logo">
    <h1>Daily Skillet</h1><div class="spacer"></div>
    ${me ? `<a class="btn small secondary" href="#/post-new">+ Post</a>
      <a href="#/profile" aria-label="Your profile">${avatarHtml(me)}</a>`
      : '<a class="btn small" href="#/login">Log in</a>'}
    </div></header>
    <nav class="bottom">${tabs.map(([href,ic,label]) =>
      `<button class="${active===label?'on':''}" onclick="location.hash='${href}'"><span class="ic">${ic}</span>${label}</button>`).join('')}
    </nav>`;
}
function installBoxHtml() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  if (standalone) return '';
  return `<section class="installbox"><h3 style="margin-top:0">📱 Get the Daily Skillet app — free</h3>
    <p>No app store and no fee. Install it right from this website and it gets its own
    icon on your home screen, just like a regular app.</p>
    <button class="btn" id="install-btn">Install app / Add to home screen</button>
    <div id="install-help" class="small" style="margin-top:10px"></div></section>`;
}
function wireInstall() {
  const btn = document.getElementById('install-btn');
  if (!btn) return;
  btn.onclick = async () => {
    const help = document.getElementById('install-help');
    if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; return; }
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    help.innerHTML = ios
      ? '<strong>iPhone:</strong> tap the Share button (square with an arrow) at the bottom of Safari, then tap <strong>“Add to Home Screen”</strong>, then Add.'
      : '<strong>Android:</strong> tap the ⋮ menu at the top of Chrome, then tap <strong>“Install app”</strong> or <strong>“Add to Home screen”</strong>, then Install.';
  };
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

async function maybeRecipeOfDay() {
  if (!me) return;
  const key = 'ds-rotd-' + new Date().toDateString();
  if (localStorage.getItem(key)) return;
  try {
    const { recipe } = await api('/api/recipe-of-the-day');
    localStorage.setItem(key, '1');
    $modal.innerHTML = `<div class="modal-back"><div class="modal rotd" role="dialog" aria-label="Recipe of the Day">
      <h2 style="margin-top:0">🌞 Recipe of the Day</h2>
      ${recipe ? `${mediaHtml(recipe)}<h3>${esc(recipe.title)}</h3>
        <p>by ${esc(recipe.author_name)}${recipe.cook_minutes ? ' · ' + recipe.cook_minutes + ' min' : ''}${recipe.servings ? ' · serves ' + recipe.servings : ''}</p>
        <div>${badges(recipe)}</div>
        <div class="actions"><a class="btn" href="#/cook-mode/${recipe.id}" onclick="closeModal()">Cook this recipe</a>
        <button class="btn ghost" onclick="closeModal()">Maybe later</button></div>`
      : `<p>The plate is empty — no recipes posted yet. Post the first one and it becomes today's pick!</p>
        <div class="actions"><a class="btn" href="#/post-new" onclick="closeModal()">Post the first recipe</a>
        <button class="btn ghost" onclick="closeModal()">Maybe later</button></div>`}
      </div></div>`;
  } catch {}
}
window.closeModal = () => { $modal.innerHTML = ''; };

const state = { feed:'foryou', budget:false, kid:false, cap:'', category:'All', q:'' };
async function viewHome() {
  $app.innerHTML = header('Home') + `<main class="wrap">
    <div id="stories"></div>
    <div class="actions">
      <button class="chip ${state.feed==='foryou'?'on':''}" data-feed="foryou">For You</button>
      <button class="chip ${state.feed==='following'?'on':''}" data-feed="following">Following</button>
      <button class="chip ${state.feed==='saved'?'on':''}" data-feed="saved">Saved</button>
    </div>
    <input id="search" placeholder="Search a dish or ingredient…" value="${esc(state.q)}">
    <div class="filters">
      <button class="filtercard budget ${state.budget?'on':''}" id="f-budget">💚 Budget meals<small>Cheap and filling</small></button>
      <button class="filtercard kid ${state.kid?'on':''}" id="f-kid">💙 Kid-friendly<small>Meals the kids will eat</small></button>
    </div>
    ${state.budget ? `<label>Price per serving</label><select id="f-cap">
      ${[['','Any price'],['1','Under $1'],['2','Under $2'],['3','Under $3']].map(([v,l]) =>
        `<option value="${v}" ${state.cap===v?'selected':''}>${l}</option>`).join('')}</select>` : ''}
    <div class="actions" id="cats">${['All',...CATEGORIES].map(c =>
      `<button class="chip ${state.category===c?'on':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    ${installBoxHtml()}
    <div id="feed"><p class="muted">Loading…</p></div></main>`;
  wireInstall();
  document.querySelectorAll('[data-feed]').forEach(b => b.onclick = () => { state.feed = b.dataset.feed; viewHome(); });
  document.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { state.category = b.dataset.cat; viewHome(); });
  document.getElementById('f-budget').onclick = () => { state.budget = !state.budget; viewHome(); };
  document.getElementById('f-kid').onclick = () => { state.kid = !state.kid; viewHome(); };
  const cap = document.getElementById('f-cap');
  if (cap) cap.onchange = () => { state.cap = cap.value; loadFeed(); };
  let timer; document.getElementById('search').oninput = e => {
    clearTimeout(timer); timer = setTimeout(() => { state.q = e.target.value; loadFeed(); }, 350); };
  loadStories(); loadFeed();
}
async function loadStories() {
  const el = document.getElementById('stories'); if (!el) return;
  try {
    const { stories } = await api('/api/stories');
    el.innerHTML = `<div class="stories">
      ${me ? '<div class="story"><a href="#/story-new"><div class="ring"><img src="/logo.webp" alt=""></div>+ Your story</a></div>' : ''}
      ${stories.map(s => `<div class="story"><div class="ring"><img src="${esc(s.media_url)}" alt=""></div>${esc(s.author_name)}</div>`).join('')}
      </div>`;
  } catch {}
}
async function loadFeed(kind) {
  const el = document.getElementById('feed'); if (!el) return;
  const params = new URLSearchParams();
  if (kind) params.set('kind', kind);
  if (state.q) params.set('q', state.q);
  if (state.category !== 'All') params.set('category', state.category);
  if (state.budget) params.set('budget', '1');
  if (state.kid) params.set('kid', '1');
  if (state.budget && state.cap) params.set('cap', state.cap);
  if (state.feed !== 'foryou') params.set('feed', state.feed);
  try {
    const { posts } = await api('/api/posts?' + params);
    el.innerHTML = posts.length ? posts.map(postCard).join('')
      : `<div class="card"><h3>Nothing here yet</h3><p class="muted">Be the first to post something delicious.</p>
         ${me ? '<a class="btn" href="#/post-new">Post a recipe</a>' : '<a class="btn" href="#/login">Log in to post</a>'}</div>`;
    wirePostActions(el, () => loadFeed(kind));
  } catch (e) { el.innerHTML = `<div class="card">${esc(e.message)}</div>`; }
}
function wirePostActions(root, refresh) {
  root.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
    if (!me) { location.hash = '#/login'; return; }
    try {
      if (b.dataset.act === 'delete') {
        if (!confirm('Delete this post for good?')) return;
        await api(`/api/posts/${b.dataset.id}/delete`, { body: {} });
        toast('Post deleted.');
        if (location.hash.startsWith('#/post/')) location.hash = '#/'; else refresh();
        return;
      }
      if (b.dataset.act === 'report') {
        const reason = prompt('Why are you reporting this post?');
        if (reason === null) return;
        await api(`/api/posts/${b.dataset.id}/report`, { body: { reason } });
        toast('Reported. The admin will look at it.');
        return;
      }
      await api(`/api/posts/${b.dataset.id}/${b.dataset.act}`, { body: {} }); refresh();
    } catch (e) { toast(e.message); }
  });
}
async function viewKind(kind, label, title) {
  $app.innerHTML = header(label) + `<main class="wrap"><h2>${title}</h2>
    <div class="filters">
      <button class="filtercard budget ${state.budget?'on':''}" id="f-budget">💚 Budget meals</button>
      <button class="filtercard kid ${state.kid?'on':''}" id="f-kid">💙 Kid-friendly</button>
    </div><div id="feed"><p class="muted">Loading…</p></div></main>`;
  document.getElementById('f-budget').onclick = () => { state.budget = !state.budget; viewKind(kind, label, title); };
  document.getElementById('f-kid').onclick = () => { state.kid = !state.kid; viewKind(kind, label, title); };
  loadFeed(kind);
}

function fileToDataUrl(input) {
  return new Promise(resolve => {
    const f = input.files && input.files[0];
    if (!f) return resolve('');
    if (f.size > 8 * 1024 * 1024) { toast('That file is over 8 MB — pick a smaller one.'); return resolve(''); }
    const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve('');
    r.readAsDataURL(f);
  });
}
function viewLogin(mode = 'login') {
  $app.innerHTML = header('') + `<main class="wrap"><section class="hero">
    <img src="/logo.webp" alt="Daily Skillet logo">
    <h2>Welcome to Daily Skillet</h2>
    <p class="muted">Recipes, food photos, reels and live cooking from home cooks.</p></section>
    <form class="card" id="auth-form">
      ${mode === 'register' ? '<label>Your name</label><input name="name" required autocomplete="name">' : ''}
      <label>Email</label><input name="email" type="email" required autocomplete="email">
      <label>Password</label><input name="password" type="password" required autocomplete="${mode==='register'?'new-password':'current-password'}">
      <button class="btn" style="width:100%">${mode === 'register' ? 'Create my account' : 'Log in'}</button>
      <p class="small" style="text-align:center">${mode === 'register'
        ? 'Already have an account? <a href="#/login">Log in</a>'
        : 'New here? <a href="#/register">Create an account</a><br><a href="#/forgot-password">Forgot password?</a>'}</p>
      <hr>
      <button type="button" class="btn secondary" style="width:100%" onclick="toast('Facebook login is coming later — use email for now.')">Continue with Facebook (coming soon)</button>
      <button type="button" class="btn ghost" style="width:100%;margin-top:8px" onclick="toast('Phone login is coming later — use email for now.')">Continue with phone number (coming soon)</button>
    </form>${installBoxHtml()}</main>`;
  wireInstall();
  document.getElementById('auth-form').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { user } = await api(mode === 'register' ? '/api/register' : '/api/login',
        { body: Object.fromEntries(fd) });
      me = user; toast('Welcome, ' + me.name + '!');
      location.hash = '#/'; maybeRecipeOfDay();
    } catch (err) { toast(err.message); }
  };
}
function viewForgotPassword() {
  $app.innerHTML = header('') + `<main class="wrap"><h2>Forgot password</h2>
  <form class="card" id="forgot-form"><p class="muted">Type the email you signed up with and we will email you a reset link.</p>
  <label>Email</label><input name="email" type="email" required autocomplete="email">
  <button class="btn" style="width:100%">Email me a reset link</button>
  <p class="small" style="text-align:center"><a href="#/login">Back to log in</a></p></form></main>`;
  document.getElementById('forgot-form').onsubmit = async e => { e.preventDefault();
    try { const r = await api('/api/forgot-password', { body: { email: new FormData(e.target).get('email') } });
      toast(r.message); } catch (err) { toast(err.message); } };
}
function viewResetPassword(token) {
  $app.innerHTML = header('') + `<main class="wrap"><h2>Pick a new password</h2>
  <form class="card" id="reset-form"><label>New password (at least 6 characters)</label>
  <input name="password" type="password" required autocomplete="new-password">
  <button class="btn" style="width:100%">Save new password</button></form></main>`;
  document.getElementById('reset-form').onsubmit = async e => { e.preventDefault();
    try { await api('/api/reset-password', { body: { token, password: new FormData(e.target).get('password') } });
      toast('Password changed. Log in with your new one.'); location.hash = '#/login';
    } catch (err) { toast(err.message); } };
}
async function viewPostEdit(id) {
  if (!me) return viewLogin();
  const { post: p } = await api('/api/posts/' + id);
  $app.innerHTML = header('') + `<main class="wrap"><h2>Edit post</h2>
  <form class="card" id="edit-form">
    <label>Title</label><input name="title" required value="${esc(p.title)}">
    <label>About it</label><textarea name="body" rows="3">${esc(p.body || '')}</textarea>
    <label>Category</label><select name="category">${CATEGORIES.map(c=>`<option ${c===p.category?'selected':''}>${c}</option>`).join('')}</select>
    <label>Ingredients (one per line)</label><textarea name="ingredients" rows="6">${esc((p.ingredients||[]).join('\n'))}</textarea>
    <label>Steps (one per line)</label><textarea name="steps" rows="6">${esc((p.steps||[]).join('\n'))}</textarea>
    <div class="grid2"><div><label>Cook time (minutes)</label><input name="cook_minutes" type="number" min="0" value="${p.cook_minutes||''}"></div>
    <div><label>Servings</label><input name="servings" type="number" min="1" value="${p.servings||''}"></div></div>
    <div class="switchrow"><input type="checkbox" name="budget" id="cb-budget" ${p.budget?'checked':''}><label for="cb-budget">💚 Budget meal</label></div>
    <label>Price per serving ($)</label><input name="price_per_serving" type="number" step="0.01" min="0" value="${p.price_per_serving ?? ''}">
    <div class="switchrow"><input type="checkbox" name="kid_friendly" id="cb-kid" ${p.kid_friendly?'checked':''}><label for="cb-kid">💙 Kid-friendly</label></div>
    <button class="btn" style="width:100%">Save changes</button>
  </form></main>`;
  document.getElementById('edit-form').onsubmit = async e => { e.preventDefault();
    const fd = new FormData(e.target);
    try { await api('/api/posts/' + id + '/edit', { body: {
      title: fd.get('title'), body: fd.get('body'), category: fd.get('category'),
      ingredients: String(fd.get('ingredients')).split('\n'), steps: String(fd.get('steps')).split('\n'),
      cook_minutes: fd.get('cook_minutes'), servings: fd.get('servings'),
      budget: !!fd.get('budget'), kid_friendly: !!fd.get('kid_friendly'),
      price_per_serving: fd.get('price_per_serving') } });
      toast('Post updated!'); location.hash = '#/post/' + id;
    } catch (err) { toast(err.message); } };
}
function viewPostNew() {
  if (!me) return viewLogin();
  $app.innerHTML = header('') + `<main class="wrap"><h2>Post to Daily Skillet</h2>
  <form class="card" id="post-form">
    <label>What are you posting?</label>
    <select name="kind"><option value="recipe">Recipe</option><option value="photo">Food photo</option><option value="reel">Reel (video)</option></select>
    <label>Title</label><input name="title" required placeholder="Grandma's chicken and dumplings">
    <label>About it</label><textarea name="body" rows="3"></textarea>
    <label>Category</label><select name="category">${CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select>
    <label>Photo or video</label><input name="media" type="file" accept="image/*,video/mp4,video/webm,video/quicktime">
    <label>…or paste a video/photo link</label><input name="media_url" placeholder="https://…">
    <label>Ingredients (one per line)</label><textarea name="ingredients" rows="6" placeholder="2 cups flour&#10;1 tsp salt"></textarea>
    <label>Steps (one per line, for Cook Mode)</label><textarea name="steps" rows="6" placeholder="Mix the flour and salt.&#10;Bake 20 minutes."></textarea>
    <div class="grid2"><div><label>Cook time (minutes)</label><input name="cook_minutes" type="number" min="0"></div>
    <div><label>Servings</label><input name="servings" type="number" min="1"></div></div>
    <div class="switchrow"><input type="checkbox" name="budget" id="cb-budget"><label for="cb-budget">💚 Budget meal</label></div>
    <div id="price-row" style="display:none"><label>About how much per serving? ($)</label>
      <input name="price_per_serving" type="number" step="0.01" min="0" placeholder="1.50"></div>
    <div class="switchrow"><input type="checkbox" name="kid_friendly" id="cb-kid"><label for="cb-kid">💙 Kid-friendly</label></div>
    <button class="btn" style="width:100%">Post it</button>
  </form></main>`;
  const cb = document.getElementById('cb-budget');
  cb.onchange = () => document.getElementById('price-row').style.display = cb.checked ? '' : 'none';
  document.getElementById('post-form').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const media_data = await fileToDataUrl(e.target.media);
    try {
      const { post } = await api('/api/posts', { body: {
        kind: fd.get('kind'), title: fd.get('title'), body: fd.get('body'), category: fd.get('category'),
        media_data, media_url: fd.get('media_url'),
        ingredients: String(fd.get('ingredients')).split('\n'), steps: String(fd.get('steps')).split('\n'),
        cook_minutes: fd.get('cook_minutes'), servings: fd.get('servings'),
        budget: !!fd.get('budget'), kid_friendly: !!fd.get('kid_friendly'),
        price_per_serving: fd.get('price_per_serving') } });
      toast('Posted!'); location.hash = '#/post/' + post.id;
    } catch (err) { toast(err.message); }
  };
}
async function viewPost(id) {
  $app.innerHTML = header('') + '<main class="wrap"><p class="muted">Loading…</p></main>';
  try {
    const { post: p, comments } = await api('/api/posts/' + id);
    $app.innerHTML = header('') + `<main class="wrap">${postCard(p)}
      ${p.ingredients.length ? `<section class="card"><h3>Ingredients</h3><ul>${p.ingredients.map(i=>`<li>${esc(i)}</li>`).join('')}</ul>
        <div class="actions"><button class="btn small secondary" id="to-grocery">🛒 Add ingredients to grocery list</button>
        <button class="btn small ghost" id="to-plan">🗓️ Add to meal planner</button></div></section>` : ''}
      ${p.steps.length ? `<section class="card"><h3>Steps</h3><ol>${p.steps.map(s=>`<li>${esc(s)}</li>`).join('')}</ol>
        <a class="btn" href="#/cook-mode/${p.id}">👩‍🍳 Start Cook Mode</a></section>` : ''}
      <section class="card"><h3>Rate this recipe</h3><div class="stars" id="stars">
        ${[1,2,3,4,5].map(n=>`<button data-stars="${n}" class="${p.my_stars>=n?'on':''}">★</button>`).join('')}</div>
        ${p.rating_avg ? `<p class="muted">${p.rating_avg} average from ${p.rating_count}</p>` : ''}</section>
      <section class="card"><h3>Comments</h3><div id="comments">
        ${comments.length ? comments.map(c=>`<div class="author">${avatarHtml({name:c.author_name,avatar:c.author_avatar})}
          <div><strong>${esc(c.author_name)}</strong><div>${esc(c.body)}</div></div></div>`).join('')
          : '<p class="muted">No comments yet. Say something nice!</p>'}</div>
        ${me ? `<form id="comment-form"><input name="body" placeholder="Write a comment…" required>
          <button class="btn small">Comment</button></form>` : '<a class="btn small" href="#/login">Log in to comment</a>'}
      </section></main>`;
    wirePostActions($app, () => viewPost(id));
    document.querySelectorAll('#stars button').forEach(b => b.onclick = async () => {
      if (!me) return location.hash = '#/login';
      await api(`/api/posts/${id}/rate`, { body: { stars: Number(b.dataset.stars) } }); viewPost(id); });
    const g = document.getElementById('to-grocery');
    if (g) g.onclick = async () => {
      if (!me) return location.hash = '#/login';
      await api('/api/grocery', { body: { items: p.ingredients } }); toast('Added to your grocery list 🛒'); };
    const pl = document.getElementById('to-plan');
    if (pl) pl.onclick = () => { sessionStorage.setItem('ds-plan-post', JSON.stringify({ id: p.id, title: p.title })); location.hash = '#/planner'; };
    const cf = document.getElementById('comment-form');
    if (cf) cf.onsubmit = async e => { e.preventDefault();
      await api(`/api/posts/${id}/comments`, { body: { body: new FormData(cf).get('body') } }); viewPost(id); };
  } catch (e) { $app.innerHTML = header('') + `<main class="wrap"><div class="card">${esc(e.message)}</div></main>`; }
}
async function viewCookMode(id) {
  const { post: p } = await api('/api/posts/' + id).catch(() => ({ post: null }));
  if (!p) { $app.innerHTML = header('') + '<main class="wrap"><div class="card">Recipe not found.</div></main>'; return; }
  let step = 0;
  const steps = p.steps.length ? p.steps : ['No steps were added to this recipe yet.'];
  function draw() {
    $app.innerHTML = header('') + `<main class="wrap"><h2>👩‍🍳 ${esc(p.title)}</h2>
      ${p.ingredients.length ? `<section class="card"><h3>Ingredients</h3><ul>${p.ingredients.map(i=>`<li>${esc(i)}</li>`).join('')}</ul></section>` : ''}
      <section class="card"><p class="muted">Step ${step+1} of ${steps.length}</p>
      <div class="progress"><div style="width:${(step+1)/steps.length*100}%"></div></div>
      <p class="cookstep">${esc(steps[step])}</p>
      <div class="actions">
        <button class="btn secondary" id="prev" ${step===0?'disabled':''}>← Back</button>
        ${step < steps.length-1 ? '<button class="btn" id="next">Next step →</button>'
          : '<button class="btn" id="done">🎉 Done — enjoy!</button>'}
      </div></section></main>`;
    const prev = document.getElementById('prev'), next = document.getElementById('next'), done = document.getElementById('done');
    if (prev) prev.onclick = () => { step--; draw(); };
    if (next) next.onclick = () => { step++; draw(); };
    if (done) done.onclick = () => { toast('You did it, chef! 🎉'); location.hash = '#/post/' + p.id; };
  }
  draw();
}
async function viewCook(id) {
  try {
    const { user: u, posts } = await api('/api/users/' + id);
    $app.innerHTML = header('') + `<main class="wrap"><section class="card" style="text-align:center">
      ${avatarHtml(u, 96)}<h2>${esc(u.name)}</h2><p>${esc(u.bio || '')}</p>
      <p class="muted">${u.followers} followers · ${u.following} following · ${posts.length} posts</p>
      ${me && me.id !== u.id ? `<div class="actions" style="justify-content:center">
        <button class="btn" id="follow-btn">${u.is_following ? 'Following' : 'Follow'}</button>
        <a class="btn secondary" href="#/messages/${u.id}">Message</a>
        <button class="btn ghost" id="block-btn">${u.is_blocked ? 'Unblock' : '🚫 Block'}</button>
        <button class="btn ghost" id="report-btn">🚩 Report</button></div>` : ''}
      </section>${posts.length ? posts.map(postCard).join('') : '<div class="card muted">No posts yet.</div>'}</main>`;
    wirePostActions($app, () => viewCook(id));
    const fb = document.getElementById('follow-btn');
    if (fb) fb.onclick = async () => { await api(`/api/users/${id}/follow`, { body: {} }); viewCook(id); };
    const bb = document.getElementById('block-btn');
    if (bb) bb.onclick = async () => {
      if (!u.is_blocked && !confirm('Block ' + u.name + '? You will not see each other\'s posts, lives or messages.')) return;
      const r = await api(`/api/users/${id}/block`, { body: {} });
      toast(r.blocked ? 'Blocked.' : 'Unblocked.'); viewCook(id); };
    const rb = document.getElementById('report-btn');
    if (rb) rb.onclick = async () => {
      const reason = prompt('Why are you reporting this cook?');
      if (reason === null) return;
      await api(`/api/users/${id}/report`, { body: { reason } });
      toast('Reported. The admin will look at it.'); };
  } catch (e) { $app.innerHTML = header('') + `<main class="wrap"><div class="card">${esc(e.message)}</div></main>`; }
}
async function viewProfile() {
  if (!me) return viewLogin();
  const { user: u, posts } = await api('/api/users/' + me.id);
  $app.innerHTML = header('') + `<main class="wrap page-profile">
    <section class="banner" style="text-align:center">${avatarHtml(me, 96)}
      <h2>${esc(me.name)}</h2><p>${esc(me.bio || '')}</p>
      <p>${u.followers} followers · ${u.following} following</p></section>
    <form class="card" id="profile-form"><h3>Edit profile</h3>
      <label>Profile picture</label><input name="avatar" type="file" accept="image/*">
      <label>Name</label><input name="name" value="${esc(me.name)}">
      <label>Bio</label><textarea name="bio" rows="2">${esc(me.bio || '')}</textarea>
      <button class="btn">Save profile</button></form>
    <div class="card"><div class="actions">
      <a class="chip" href="#/notifications">🔔 Notifications</a>
      <a class="chip" href="#/messages">✉️ Messages</a>
      <a class="chip" href="#/grocery">🛒 Grocery list</a>
      <a class="chip" href="#/planner">🗓️ Meal planner</a>
      <a class="chip" href="#/challenges">🏆 Challenges</a>
      ${me.is_admin ? '<a class="chip" href="#/admin">🛡️ Admin page</a>' : ''}
      <button class="chip" id="logout">Log out</button></div></div>
    ${installBoxHtml()}
    <h3>Your posts</h3>${posts.length ? posts.map(postCard).join('') : '<div class="card muted">No posts yet.</div>'}
    </main>`;
  wireInstall(); wirePostActions($app, viewProfile);
  document.getElementById('logout').onclick = async () => {
    await api('/api/logout', { body: {} }); me = null; location.hash = '#/login'; };
  document.getElementById('profile-form').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    const avatar_data = await fileToDataUrl(e.target.avatar);
    const { user } = await api('/api/profile', { body: { name: fd.get('name'), bio: fd.get('bio'), avatar_data } });
    me = user; toast('Profile saved!'); viewProfile();
  };
}

async function viewNotifications() {
  if (!me) return viewLogin();
  const { notifications } = await api('/api/notifications');
  $app.innerHTML = header('More') + `<main class="wrap"><h2>🔔 Notifications</h2>
    ${notifications.length ? notifications.map(n => `<div class="card">${n.is_read ? '' : '🟠 '}${esc(n.text)}
      <div class="muted small">${new Date(n.created_at.replace(' ','T')+'Z').toLocaleString()}</div></div>`).join('')
      : '<div class="card muted">Nothing yet. Likes, comments, follows and messages will show up here.</div>'}</main>`;
  api('/api/notifications', { body: {} }).catch(() => {});
}
async function viewMessages(otherId) {
  if (!me) return viewLogin();
  if (otherId) {
    const [{ messages }, { user: u }] = await Promise.all([
      api('/api/messages?with=' + otherId), api('/api/users/' + otherId)]);
    $app.innerHTML = header('More') + `<main class="wrap"><h2>✉️ ${esc(u.name)}</h2>
      <div>${messages.length ? messages.map(m => `<div class="card" style="${m.from_id===me.id?'margin-left:15%':'margin-right:15%'}">
        ${esc(m.body)}<div class="muted small">${new Date(m.created_at.replace(' ','T')+'Z').toLocaleString()}</div></div>`).join('')
        : '<p class="muted">No messages yet. Say hi!</p>'}</div>
      <form id="msg-form" class="card"><input name="body" placeholder="Write a message…" required>
      <button class="btn">Send</button></form></main>`;
    document.getElementById('msg-form').onsubmit = async e => { e.preventDefault();
      await api('/api/messages', { body: { to_id: Number(otherId), body: new FormData(e.target).get('body') } });
      viewMessages(otherId); };
    return;
  }
  const [{ conversations }, { cooks }] = await Promise.all([api('/api/messages'), api('/api/cooks')]);
  $app.innerHTML = header('More') + `<main class="wrap"><h2>✉️ Messages</h2>
    ${conversations.length ? conversations.map(c => `<a class="card author" href="#/messages/${c.id}">
      ${avatarHtml(c)}<div><strong>${esc(c.name)}</strong>${c.unread ? ` <span class="badge budget">${c.unread} new</span>` : ''}
      <div class="muted">${esc(c.last_body || '')}</div></div></a>`).join('')
      : '<div class="card muted">No conversations yet.</div>'}
    <h3>Start a message</h3>
    ${cooks.filter(c => c.id !== me.id).map(c => `<a class="card author" href="#/messages/${c.id}">
      ${avatarHtml(c)}<div><strong>${esc(c.name)}</strong><div class="muted small">${c.post_count} posts</div></div></a>`).join('') || '<p class="muted">No other cooks yet.</p>'}
    </main>`;
}
function viewStoryNew() {
  if (!me) return viewLogin();
  $app.innerHTML = header('') + `<main class="wrap"><h2>Add a story</h2>
    <form class="card" id="story-form"><p class="muted">Stories disappear after 24 hours.</p>
    <label>Photo</label><input name="media" type="file" accept="image/*" required>
    <label>Caption</label><input name="caption">
    <button class="btn" style="width:100%">Share story</button></form></main>`;
  document.getElementById('story-form').onsubmit = async e => { e.preventDefault();
    const media_data = await fileToDataUrl(e.target.media);
    await api('/api/stories', { body: { media_data, caption: new FormData(e.target).get('caption') } });
    toast('Story shared!'); location.hash = '#/'; };
}
async function viewChallenges() {
  const { challenges } = await api('/api/challenges');
  let myPosts = [];
  if (me) myPosts = (await api('/api/users/' + me.id)).posts;
  $app.innerHTML = header('More') + `<main class="wrap"><h2>🏆 Cooking Challenges</h2>
    ${me ? `<form class="card" id="challenge-form"><h3>Start a challenge</h3>
      <label>Title</label><input name="title" required placeholder="Best $10 family dinner">
      <label>Details</label><textarea name="description" rows="2"></textarea>
      <label>Runs for</label><select name="days"><option value="3">3 days</option>
      <option value="7" selected>1 week</option><option value="14">2 weeks</option></select>
      <button class="btn">Start challenge</button></form>` : '<div class="card"><a class="btn" href="#/login">Log in to join</a></div>'}
    ${challenges.length ? challenges.map(c => `<section class="card">
      <h3>${esc(c.title)}</h3><p>${esc(c.description)}</p>
      <p class="muted small">by ${esc(c.author_name)} · ends ${new Date(c.ends_at).toLocaleDateString()} · ${c.entry_count} entries</p>
      ${c.entries.length ? `<ol>${c.entries.map((e,i)=>`<li>${i===0?'👑 ':''}<a href="#/post/${e.id}">${esc(e.title)}</a>
        by ${esc(e.author_name)} — ❤️ ${e.like_count}</li>`).join('')}</ol>` : '<p class="muted">No entries yet.</p>'}
      ${me && myPosts.length ? `<form class="enter-form" data-id="${c.id}">
        <select name="post_id">${myPosts.map(p=>`<option value="${p.id}">${esc(p.title)}</option>`).join('')}</select>
        <button class="btn small secondary">Enter this post</button></form>` : ''}
      </section>`).join('') : '<div class="card muted">No challenges yet. Start the first one!</div>'}
    </main>`;
  const cf = document.getElementById('challenge-form');
  if (cf) cf.onsubmit = async e => { e.preventDefault();
    await api('/api/challenges', { body: Object.fromEntries(new FormData(cf)) }); viewChallenges(); };
  document.querySelectorAll('.enter-form').forEach(f => f.onsubmit = async e => { e.preventDefault();
    await api(`/api/challenges/${f.dataset.id}/enter`, { body: { post_id: Number(new FormData(f).get('post_id')) } });
    toast('Entered! Good luck 🏆'); viewChallenges(); });
}
async function viewGrocery() {
  if (!me) return viewLogin();
  const { items } = await api('/api/grocery');
  $app.innerHTML = header('More') + `<main class="wrap"><h2>🛒 Grocery List</h2>
    <form class="card" id="grocery-form"><label>Add an item</label>
    <input name="item" required placeholder="Eggs"><button class="btn">Add</button></form>
    <section class="card">${items.length ? items.map(i => `<div class="grocery-item">
      <input type="checkbox" data-toggle="${i.id}" ${i.checked?'checked':''} style="width:auto;margin:0;transform:scale(1.4)">
      <span class="${i.checked?'done':''}" style="flex:1">${esc(i.item)}</span>
      <button class="chip" data-del="${i.id}">✕</button></div>`).join('')
      : '<p class="muted">Your list is empty. Add items here, or send a recipe\'s ingredients over.</p>'}
    ${items.some(i=>i.checked) ? '<button class="btn ghost" id="clear-checked" style="margin-top:12px">Clear checked items</button>' : ''}
    </section></main>`;
  document.getElementById('grocery-form').onsubmit = async e => { e.preventDefault();
    await api('/api/grocery', { body: { item: new FormData(e.target).get('item') } }); viewGrocery(); };
  document.querySelectorAll('[data-toggle]').forEach(c => c.onchange = async () => {
    await api('/api/grocery/' + c.dataset.toggle, { body: { action: 'toggle' } }); viewGrocery(); });
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    await api('/api/grocery/' + b.dataset.del, { body: { action: 'delete' } }); viewGrocery(); });
  const cc = document.getElementById('clear-checked');
  if (cc) cc.onclick = async () => { await api('/api/grocery-clear', { body: {} }); viewGrocery(); };
}
function mondayOf(d) { const x = new Date(d); const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - day); return x.toISOString().slice(0, 10); }
let planWeek = mondayOf(new Date());
async function viewPlanner() {
  if (!me) return viewLogin();
  const [{ entries }, { posts }] = await Promise.all([
    api('/api/meal-plan?week=' + planWeek), api('/api/posts?kind=recipe')]);
  const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const meals = ['Breakfast','Lunch','Dinner','Snacks'];
  const picked = JSON.parse(sessionStorage.getItem('ds-plan-post') || 'null');
  $app.innerHTML = header('More') + `<main class="wrap"><h2>🗓️ Weekly Meal Planner</h2>
    <div class="actions"><button class="chip" id="prev-week">← Last week</button>
    <strong>Week of ${planWeek}</strong><button class="chip" id="next-week">Next week →</button>
    <button class="chip" id="copy-week">Copy last week</button></div>
    <div style="overflow-x:auto"><table class="plan"><tr><th></th>${days.map(d=>`<th>${d.slice(0,3)}</th>`).join('')}</tr>
    ${meals.map(meal => `<tr><th>${meal}</th>${days.map(day => {
      const cell = entries.filter(e => e.day === day && e.meal === meal);
      return `<td>${cell.map(e => `<div>${e.cooked ? '✅ ' : ''}${e.post_id ? `<a href="#/post/${e.post_id}">${esc(e.title)}</a>` : esc(e.title)}
        <button class="chip" data-plan-toggle="${e.id}" title="Mark cooked">✓</button>
        <button class="chip" data-plan-del="${e.id}" title="Remove">✕</button></div>`).join('')}</td>`; }).join('')}</tr>`).join('')}
    </table></div>
    <form class="card" id="plan-form"><h3>Add a meal</h3>
      <div class="grid2"><div><label>Day</label><select name="day">${days.map(d=>`<option>${d}</option>`).join('')}</select></div>
      <div><label>Meal</label><select name="meal">${meals.map(m=>`<option>${m}</option>`).join('')}</select></div></div>
      <label>Pick a recipe (optional)</label><select name="post_id" id="plan-post">
        <option value="">— type it below instead —</option>
        ${posts.map(p=>`<option value="${p.id}" data-title="${esc(p.title)}" ${picked && picked.id===p.id?'selected':''}>${esc(p.title)}</option>`).join('')}</select>
      <label>Or type the meal</label><input name="title" value="${picked ? esc(picked.title) : ''}" placeholder="Taco night">
      <label>Notes</label><input name="notes">
      <button class="btn">Add to planner</button></form>
    <button class="btn secondary" id="plan-grocery">🛒 Send this week's recipe ingredients to grocery list</button>
    </main>`;
  const shift = n => { const d = new Date(planWeek + 'T12:00:00'); d.setDate(d.getDate() + n);
    planWeek = d.toISOString().slice(0,10); viewPlanner(); };
  document.getElementById('prev-week').onclick = () => shift(-7);
  document.getElementById('next-week').onclick = () => shift(7);
  document.getElementById('copy-week').onclick = async () => {
    const d = new Date(planWeek + 'T12:00:00'); d.setDate(d.getDate() - 7);
    await api('/api/meal-plan', { body: { action:'copy-week', from_week: d.toISOString().slice(0,10), to_week: planWeek } });
    toast('Copied last week!'); viewPlanner(); };
  document.querySelectorAll('[data-plan-toggle]').forEach(b => b.onclick = async () => {
    await api('/api/meal-plan', { body: { action:'toggle', id: Number(b.dataset.planToggle) } }); viewPlanner(); });
  document.querySelectorAll('[data-plan-del]').forEach(b => b.onclick = async () => {
    await api('/api/meal-plan', { body: { action:'delete', id: Number(b.dataset.planDel) } }); viewPlanner(); });
  document.getElementById('plan-form').onsubmit = async e => { e.preventDefault();
    const fd = new FormData(e.target);
    const sel = document.getElementById('plan-post');
    const title = fd.get('title') || (sel.selectedOptions[0] && sel.selectedOptions[0].dataset.title) || '';
    await api('/api/meal-plan', { body: { week_start: planWeek, day: fd.get('day'), meal: fd.get('meal'),
      title, post_id: fd.get('post_id') || null, notes: fd.get('notes') } });
    sessionStorage.removeItem('ds-plan-post'); viewPlanner(); };
  document.getElementById('plan-grocery').onclick = async () => {
    const ids = [...new Set(entries.map(e => e.post_id).filter(Boolean))];
    let items = [];
    for (const id of ids) { const { post } = await api('/api/posts/' + id); items.push(...post.ingredients); }
    if (!items.length) return toast('No recipes in this week yet.');
    await api('/api/grocery', { body: { items } }); toast('Ingredients sent to your grocery list 🛒'); };
}

let liveRoom = null;
let liveState = null;
function blobToBase64(blob) {
  return blob.arrayBuffer().then(buf => {
    const bytes = new Uint8Array(buf); let bin = '';
    for (let i = 0; i < bytes.length; i += 32768)
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return btoa(bin);
  });
}
function startReplayRecording(current, videoEl, audioTrack) {
  try {
    if (!window.MediaRecorder || !videoEl) return;
    const canvas = document.createElement('canvas');
    canvas.width = 720; canvas.height = 960;
    const ctx = canvas.getContext('2d');
    let drawing = true;
    (function draw() {
      if (!drawing) return;
      if (liveState && liveState.camOff) { ctx.fillStyle = '#000'; ctx.fillRect(0,0,720,960);
        ctx.fillStyle = '#fff'; ctx.font = '36px sans-serif'; ctx.fillText('Camera off', 260, 480); }
      else if (videoEl.videoWidth) ctx.drawImage(videoEl, 0, 0, 720, 960);
      requestAnimationFrame(draw);
    })();
    const stream = canvas.captureStream(24);
    if (audioTrack) stream.addTrack(audioTrack);
    const mime = ['video/webm;codecs=vp8,opus','video/webm','video/mp4']
      .find(m => MediaRecorder.isTypeSupported(m)) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 900000 } : undefined);
    let seq = 0; let queue = Promise.resolve();
    rec.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      const mySeq = seq++;
      queue = queue.then(async () => {
        const data = await blobToBase64(e.data);
        await api(`/api/lives/${current.id}/replay-chunk`, { body: { seq: mySeq, data, mime: rec.mimeType } });
      }).catch(err => { const st = document.getElementById('live-status');
        if (st) st.textContent = 'Replay note: ' + err.message; });
    };
    rec.start(5000);
    liveState.recorder = rec;
    liveState.stopDrawing = () => { drawing = false; };
    liveState.replayQueue = () => queue;
  } catch (e) { console.warn('Replay recording unavailable', e); }
}
async function stopReplayRecording() {
  if (!liveState || !liveState.recorder) return;
  const rec = liveState.recorder; liveState.recorder = null;
  await new Promise(resolve => { rec.onstop = resolve; try { rec.stop(); } catch { resolve(); } });
  if (liveState.stopDrawing) liveState.stopDrawing();
  if (liveState.replayQueue) await liveState.replayQueue();
}
async function connectLive(current) {
  const stage = document.getElementById('live-stage');
  const status = document.getElementById('live-status');
  if (!stage || !me) { if (status) status.textContent = 'Log in to watch the live video.'; return; }
  try {
    const { url, token, host } = await api('/api/livekit-token', { body: { id: current.id } });
    const LK = await import('https://cdn.jsdelivr.net/npm/livekit-client@2/dist/livekit-client.esm.mjs');
    if (liveRoom) { try { await liveRoom.disconnect(); } catch {} }
    liveRoom = new LK.Room();
    liveRoom.on(LK.RoomEvent.TrackSubscribed, track => {
      const el = track.attach();
      el.style.cssText = 'width:100%;border-radius:14px;background:#000';
      el.setAttribute('playsinline', '');
      stage.appendChild(el);
    });
    liveRoom.on(LK.RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => el.remove()));
    await liveRoom.connect(url, token);
    if (host) {
      await liveRoom.localParticipant.enableCameraAndMicrophone();
      liveState = { LK, muted: false, camOff: false, facing: 'user' };
      const pub = liveRoom.localParticipant.getTrackPublication(LK.Track.Source.Camera);
      let videoEl = null;
      if (pub && pub.track) {
        videoEl = pub.track.attach();
        videoEl.muted = true; videoEl.setAttribute('playsinline', '');
        videoEl.style.cssText = 'width:100%;border-radius:14px;background:#000';
        stage.appendChild(videoEl);
      }
      const micPub = liveRoom.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
      startReplayRecording(current, videoEl, micPub && micPub.track && micPub.track.mediaStreamTrack);
      const controls = document.getElementById('live-controls');
      if (controls) {
        controls.innerHTML = `
          <button class="chip" id="lc-mute">🔇 Mute</button>
          <button class="chip" id="lc-cam">📷 Camera off</button>
          <button class="chip" id="lc-flip">🔄 Flip camera</button>
          <button class="chip" id="lc-end">⏹️ End live</button>`;
        document.getElementById('lc-mute').onclick = async e => {
          liveState.muted = !liveState.muted;
          await liveRoom.localParticipant.setMicrophoneEnabled(!liveState.muted);
          e.target.textContent = liveState.muted ? '🎤 Unmute' : '🔇 Mute';
          status.textContent = liveState.muted ? 'You are muted.' : '🔴 You are broadcasting — viewers can hear you.'; };
        document.getElementById('lc-cam').onclick = async e => {
          liveState.camOff = !liveState.camOff;
          await liveRoom.localParticipant.setCameraEnabled(!liveState.camOff);
          e.target.textContent = liveState.camOff ? '📷 Camera on' : '📷 Camera off';
          status.textContent = liveState.camOff ? 'Camera is off. Viewers cannot see you.' : '🔴 Camera is back on.'; };
        document.getElementById('lc-flip').onclick = async () => {
          liveState.facing = liveState.facing === 'user' ? 'environment' : 'user';
          const camPub = liveRoom.localParticipant.getTrackPublication(LK.Track.Source.Camera);
          try { await camPub.track.restartTrack({ facingMode: liveState.facing }); }
          catch { toast('Could not flip the camera on this phone.'); } };
        document.getElementById('lc-end').onclick = async () => {
          status.textContent = 'Saving your replay…';
          await stopReplayRecording();
          await api('/api/lives', { body: { action: 'end', id: current.id } });
          try { await liveRoom.disconnect(); } catch {}
          toast('Live ended. Replay saved.'); viewLive(current.id); };
      }
      status.textContent = '🔴 You are broadcasting — viewers can see and hear you now. Replay is saving.';
    } else {
      status.textContent = 'Connected — video starts when the cook turns their camera on.';
    }
  } catch (e) {
    status.textContent = e.message || 'Live video could not connect. Chat and hearts still work.';
  }
}

let liveTimer = null;
async function viewLive(liveId) {
  clearInterval(liveTimer);
  const { lives } = await api('/api/lives');
  const current = liveId ? lives.find(l => l.id === Number(liveId)) : lives.find(l => l.is_live);
  $app.innerHTML = header('Live') + `<main class="wrap page-live">
    <section class="banner"><h2 style="margin:0">🔴 Live Cooking</h2>
    <p>Cook along, chat, and send hearts.</p></section>
    ${me ? `<form class="card" id="live-form"><label>Go live — what's cooking?</label>
      <input name="title" placeholder="Making boudin balls live!">
      <video id="cam" autoplay muted playsinline style="width:100%;border-radius:14px;background:#000;display:none"></video>
      <div class="actions"><button type="button" class="btn secondary" id="cam-btn">📷 Turn my camera on</button>
      <button class="btn">🔴 Start live</button></div>
      <p class="small muted">Start the live, then open it — your camera and mic broadcast to viewers for real.</p></form>`
      : '<div class="card"><a class="btn" href="#/login">Log in to go live</a></div>'}
    <div id="live-list">${lives.length ? lives.map(l => `<div class="card">
      <strong>${l.is_live ? '🔴 LIVE — ' : ''}${esc(l.title)}</strong>
      <div class="muted small">by ${esc(l.author_name)} · ❤️ ${l.hearts}</div>
      <div class="actions"><a class="chip" href="#/live/${l.id}">${l.is_live ? 'Watch live' : (l.has_replay ? '▶️ Watch replay' : 'Open')}</a>
      ${me && me.id === l.user_id && l.is_live ? `<button class="chip" data-end="${l.id}">End live</button>` : ''}
      ${me && (me.id === l.user_id || me.is_admin) ? `<button class="chip" data-del-live="${l.id}">🗑️ Delete</button>` : ''}
      ${me && me.id !== l.user_id ? `<button class="chip" data-report-live="${l.id}">🚩 Report</button>` : ''}
      </div></div>`).join('')
      : '<div class="card muted">Nobody is live right now. Be the first!</div>'}</div>
    ${current ? `<section class="card"><h3>${esc(current.title)}</h3>
      <p class="muted">by ${esc(current.author_name)} · <span id="heart-count">❤️ ${current.hearts}</span></p>
      <div id="live-stage">${!current.is_live && current.has_replay && me
        ? `<video src="/api/lives/${current.id}/replay" controls playsinline style="width:100%;border-radius:14px;background:#000"></video>
           <p class="small muted">▶️ Replay of this live</p>`
        : (!current.is_live ? '<p class="muted">This live has ended and no replay was saved.</p>' : '')}</div>
      <p class="small muted" id="live-status"></p>
      <div class="actions" id="live-controls"></div>
      <button class="btn" id="heart-btn">❤️ Send a heart</button>
      <h4>Live chat</h4><div id="live-chat"><p class="muted">Loading chat…</p></div>
      ${me ? `<form id="live-chat-form"><input name="body" placeholder="Say something…" required>
        <button class="btn small">Send</button></form>` : ''}</section>` : ''}
    </main>`;
  document.querySelectorAll('[data-end]').forEach(b => b.onclick = async () => {
    await stopReplayRecording();
    await api('/api/lives', { body: { action:'end', id: Number(b.dataset.end) } }); viewLive(); });
  document.querySelectorAll('[data-del-live]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this live and its replay for good?')) return;
    await api('/api/lives', { body: { action:'delete', id: Number(b.dataset.delLive) } });
    toast('Live deleted.'); viewLive(); });
  document.querySelectorAll('[data-report-live]').forEach(b => b.onclick = async () => {
    const reason = prompt('Why are you reporting this live?');
    if (reason === null) return;
    await api('/api/lives', { body: { action:'report', id: Number(b.dataset.reportLive), reason } });
    toast('Reported. The admin will look at it.'); });
  const camBtn = document.getElementById('cam-btn');
  if (camBtn) camBtn.onclick = async () => {
    try { const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const v = document.getElementById('cam'); v.srcObject = stream; v.style.display = ''; }
    catch { toast('Camera permission was not given.'); } };
  const lf = document.getElementById('live-form');
  if (lf) lf.onsubmit = async e => { e.preventDefault();
    const { id } = await api('/api/lives', { body: { title: new FormData(lf).get('title') } });
    location.hash = '#/live/' + id; };
  if (current) {
    if (current.is_live) connectLive(current);
    const loadChat = async () => {
      const el = document.getElementById('live-chat'); if (!el) { clearInterval(liveTimer); return; }
      const { chat } = await api(`/api/lives/${current.id}/chat`);
      el.innerHTML = chat.length ? chat.map(c => `<p><strong>${esc(c.author_name)}:</strong> ${esc(c.body)}</p>`).join('')
        : '<p class="muted">No chat yet.</p>'; };
    loadChat(); liveTimer = setInterval(loadChat, 4000);
    document.getElementById('heart-btn').onclick = async () => {
      await api('/api/lives', { body: { action:'heart', id: current.id } }); toast('❤️'); };
    const cf = document.getElementById('live-chat-form');
    if (cf) cf.onsubmit = async e => { e.preventDefault();
      await api(`/api/lives/${current.id}/chat`, { body: { body: new FormData(cf).get('body') } });
      cf.reset(); loadChat(); };
  }
}
async function viewAdmin() {
  if (!me) return viewLogin();
  try {
    const d = await api('/api/admin');
    $app.innerHTML = header('More') + `<main class="wrap"><h2>🛡️ Admin page</h2>
    <section class="card"><h3>Daily Skillet at a glance</h3>
    <p>${d.counts.users} cooks · ${d.counts.posts} posts · ${d.counts.lives} lives · ${d.counts.comments} comments</p>
    <p><strong>${d.counts.open_reports} open report${d.counts.open_reports===1?'':'s'}</strong></p></section>
    <section class="card"><h3>🚩 Reports</h3>
    ${d.reports.length ? d.reports.map(r => `<div style="border-bottom:1px solid #eee;padding:8px 0">
      <strong>${esc(r.target_type)} #${r.target_id}</strong> reported by ${esc(r.reporter_name || 'someone')}
      <div>${esc(r.reason || '')}</div><div class="muted small">${esc(r.status)} · ${esc(r.created_at)}</div>
      ${r.status==='open' ? `<button class="chip" data-admin="resolve-report" data-id="${r.id}">Mark done</button>` : ''}
      </div>`).join('') : '<p class="muted">No reports. All quiet.</p>'}</section>
    <section class="card"><h3>👩‍🍳 Cooks</h3>
    ${d.users.map(u => `<div style="border-bottom:1px solid #eee;padding:8px 0">
      <strong>${esc(u.name)}</strong> <span class="muted small">${esc(u.email)} · ${u.post_count} posts${u.is_banned?' · ⛔ turned off':''}</span>
      ${u.id !== me.id ? `<button class="chip" data-admin="${u.is_banned?'unban-user':'ban-user'}" data-id="${u.id}">${u.is_banned?'Turn back on':'Turn off account'}</button>` : ' <span class="badge budget">You, admin</span>'}
      </div>`).join('')}</section>
    <section class="card"><h3>📝 Recent posts</h3>
    ${d.posts.length ? d.posts.map(p => `<div style="border-bottom:1px solid #eee;padding:8px 0">
      <a href="#/post/${p.id}">${esc(p.title)}</a> <span class="muted small">by ${esc(p.author_name)}</span>
      <button class="chip" data-admin="delete-post" data-id="${p.id}">🗑️ Delete</button></div>`).join('')
      : '<p class="muted">No posts yet.</p>'}</section>
    <section class="card"><h3>🔴 Recent lives</h3>
    ${d.lives.length ? d.lives.map(l => `<div style="border-bottom:1px solid #eee;padding:8px 0">
      <a href="#/live/${l.id}">${esc(l.title)}</a> <span class="muted small">by ${esc(l.author_name)}${l.is_live?' · LIVE now':''}${l.replay_chunks?' · has replay':''}</span>
      <button class="chip" data-admin="delete-live" data-id="${l.id}">🗑️ Delete</button></div>`).join('')
      : '<p class="muted">No lives yet.</p>'}</section>
    </main>`;
    document.querySelectorAll('[data-admin]').forEach(b => b.onclick = async () => {
      if (b.dataset.admin.startsWith('delete') && !confirm('Delete this for good?')) return;
      if (b.dataset.admin === 'ban-user' && !confirm('Turn this account off? They will not be able to log in.')) return;
      try { await api('/api/admin/action', { body: { action: b.dataset.admin, id: Number(b.dataset.id) } });
        toast('Done.'); viewAdmin(); } catch (e) { toast(e.message); } });
  } catch (e) {
    $app.innerHTML = header('More') + `<main class="wrap"><div class="card">${esc(e.message)}</div></main>`;
  }
}
function viewMore() {
  $app.innerHTML = header('More') + `<main class="wrap"><h2>More</h2>
    <div class="card"><div class="actions" style="flex-direction:column;align-items:stretch">
      <a class="chip" href="#/profile">👤 Your profile</a>
      <a class="chip" href="#/notifications">🔔 Notifications</a>
      <a class="chip" href="#/messages">✉️ Messages</a>
      <a class="chip" href="#/challenges">🏆 Cooking challenges</a>
      <a class="chip" href="#/grocery">🛒 Grocery list</a>
      <a class="chip" href="#/planner">🗓️ Meal planner</a>
      <a class="chip" href="#/cooks">👩‍🍳 Find cooks</a>
      ${me && me.is_admin ? '<a class="chip" href="#/admin">🛡️ Admin page</a>' : ''}
    </div></div>${installBoxHtml()}</main>`;
  wireInstall();
}
async function viewCooks() {
  const { cooks } = await api('/api/cooks');
  $app.innerHTML = header('More') + `<main class="wrap"><h2>👩‍🍳 Cooks</h2>
    ${cooks.length ? cooks.map(c => `<a class="card author" href="#/cook/${c.id}">${avatarHtml(c)}
      <div><strong>${esc(c.name)}</strong><div class="muted small">${c.post_count} posts · ${c.followers} followers</div>
      <div>${esc(c.bio || '')}</div></div></a>`).join('') : '<div class="card muted">No cooks yet.</div>'}</main>`;
}
async function route() {
  clearInterval(liveTimer);
  const hash = location.hash || '#/';
  const [, page, arg] = hash.split('/');
  try {
    if (!page) return viewHome();
    if (page === 'login') return viewLogin('login');
    if (page === 'forgot-password') return viewForgotPassword();
    if (page === 'reset-password') return viewResetPassword(arg);
    if (page === 'post-edit') return viewPostEdit(arg);
    if (page === 'admin') return viewAdmin();
    if (page === 'register') return viewLogin('register');
    if (page === 'recipes') return viewKind('recipe', 'Recipes', '📖 Recipes');
    if (page === 'photos') return viewKind('photo', 'Photos', '📷 Food Photos');
    if (page === 'reels') return viewKind('reel', 'Reels', '🎬 Reels');
    if (page === 'post-new') return viewPostNew();
    if (page === 'post') return viewPost(arg);
    if (page === 'cook-mode') return viewCookMode(arg);
    if (page === 'cook') return viewCook(arg);
    if (page === 'cooks') return viewCooks();
    if (page === 'profile') return viewProfile();
    if (page === 'notifications') return viewNotifications();
    if (page === 'messages') return viewMessages(arg);
    if (page === 'story-new') return viewStoryNew();
    if (page === 'challenges') return viewChallenges();
    if (page === 'grocery') return viewGrocery();
    if (page === 'planner') return viewPlanner();
    if (page === 'live') return viewLive(arg);
    if (page === 'more') return viewMore();
    return viewHome();
  } catch (e) {
    $app.innerHTML = header('') + `<main class="wrap"><div class="card">${esc(e.message)}</div></main>`;
  }
}
window.addEventListener('hashchange', route);
(async () => {
  try { me = (await api('/api/me')).user; } catch {}
  route();
  if (me) maybeRecipeOfDay();
})();

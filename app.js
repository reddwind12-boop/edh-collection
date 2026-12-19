/* EDH Collection — a standalone collection and deck tracker.
   Data: data/cards.json (all cards, cheapest prices), data/p/XX.json (printings), built daily by the GitHub Action.
   Your collection lives in this browser (localStorage), with optional GitHub Gist sync between devices. */
{
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = v => v == null ? '—' : '$' + v.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const now = () => Date.now();
const TYPES = {C:'Creature',P:'Planeswalker',B:'Battle',I:'Instant',S:'Sorcery',A:'Artifact',E:'Enchantment',L:'Land','?':'Other'};
const ORDER = ['Commander','Creature','Planeswalker','Battle','Instant','Sorcery','Artifact','Enchantment','Land','Other'];
const BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest)$|^Wastes$/i;
const STORES = {tcg: 'TCGplayer', mp: 'Mana Pool'};
const h32 = s => { let x = 5381; for (const ch of s) for (let i = 0; i < ch.length; i++) x = ((Math.imul(x, 33) >>> 0) ^ ch.charCodeAt(i)) >>> 0; return x; };
const h16 = s => (h32(s) & 0xffff).toString(16).padStart(4, '0');
const slug = s => (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'deck').slice(0, 60) + '-' + h16(s);
const strip = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/* ---------------- state ---------------- */
const KEY = 'edh.collection.v1';
const DEF = {decks: {}, inv: {}, set: {src: 'tcg', store: 'tcg', thr: 20, cap: 3, matchPrint: false, theme: 'auto'}, sync: {token: '', gist: '', last: 0}, seeded: false};
let S;
try { S = Object.assign(structuredClone(DEF), JSON.parse(localStorage.getItem(KEY) || 'null') || {}); S.set = Object.assign({}, DEF.set, S.set); S.sync = Object.assign({}, DEF.sync, S.sync); }
catch { S = structuredClone(DEF); }
let saveT;
function save(syncSoon = true) {
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save on this device: storage is full'); } }, 120);
  if (syncSoon) scheduleSync();
}
const liveDecks = () => Object.entries(S.decks).filter(([, d]) => !d.del);

/* ---------------- card data ---------------- */
let CAT = {cards: {}, aliases: {}, sets: {}, asOf: {}, shards: 64}, lc = {}, names = [];
const SH = new Map(); // shard id -> {name: prints}
function resolve(n) { if (CAT.cards[n]) return n; return CAT.aliases[n] || lc[strip(n)] || lc[strip(n.split(' // ')[0])] || n; }
const info = n => CAT.cards[resolve(n)] || null;
const shardOf = n => (h32(n) % (CAT.shards || 64)).toString(16).padStart(2, '0');
async function loadShard(k) {
  if (SH.has(k)) return SH.get(k);
  const p = fetch(`data/p/${k}.json`).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  SH.set(k, p); const v = await p; SH.set(k, v); return v;
}
function printsNow(n) { const v = SH.get(shardOf(resolve(n))); return v && !(v instanceof Promise) ? v[resolve(n)] || [] : null; }
async function printsFor(n) { const d = await loadShard(shardOf(resolve(n))); return d[resolve(n)] || []; }
const uuid = id => id && id.length === 32 ? `${id.slice(0,8)}-${id.slice(8,12)}-${id.slice(12,16)}-${id.slice(16,20)}-${id.slice(20)}` : '';
const img = (id, size = 'small') => id ? `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${uuid(id)}.jpg` : '';
function chosenPrint(n) {
  const iv = S.inv[resolve(n)]; if (!iv || !iv.set) return null;
  const ps = printsNow(n); return ps ? ps.find(p => p[0] === iv.set && String(p[1]) === String(iv.num)) || null : undefined;
}
function cardImgId(n, deckS, deckC) {
  const cp = chosenPrint(n); if (cp) return cp[7];
  if (deckS) { const ps = printsNow(n); const p = ps && ps.find(p => p[0] === deckS && String(p[1]) === String(deckC)); if (p) return p[7]; }
  const i = info(n); return i ? i[4] : null;
}
// price index: print [set,num,flags,tcg,tcgFoil,mp,mpFoil,id]; card [type,ci,tcgMin,mpMin,img,mpPath]
function priceOf(n, src = S.set.src) {
  const iv = S.inv[resolve(n)], cp = chosenPrint(n);
  if (cp) {
    const a = src === 'mp' ? [cp[5], cp[6]] : [cp[3], cp[4]], b = src === 'mp' ? [cp[3], cp[4]] : [cp[5], cp[6]];
    const pick = x => iv.foil ? (x[1] ?? x[0]) : (x[0] ?? x[1]);
    const v = pick(a) ?? pick(b); if (v != null) return v / 100;
  }
  const i = info(n); if (!i) return null;
  const v = src === 'mp' ? (i[3] ?? i[2]) : (i[2] ?? i[3]); return v == null ? null : v / 100;
}

/* ---------------- model ---------------- */
let M = null;
function compute() {
  const cards = new Map();
  for (const [id, d] of liveDecks()) {
    const add = (e, cmd) => { const n = resolve(e.n); let c = cards.get(n); if (!c) { c = {n, decks: [], tot: 0}; cards.set(n, c); } c.decks.push({id, title: d.title, q: e.q || 1, s: e.s, c: e.c, cmd}); c.tot += e.q || 1; };
    (d.commander || []).forEach(e => add(e, true)); (d.cards || []).forEach(e => add(e, false));
  }
  for (const n in S.inv) if (!cards.has(n) && (S.inv[n].owned || 0) > 0) cards.set(n, {n, decks: [], tot: 0});
  let need = 0, cost = 0, have = 0, req = 0;
  for (const c of cards.values()) {
    const i = info(c.n); c.t = i ? TYPES[i[0]] : 'Other'; c.ci = i ? i[1] : ''; c.known = !!i;
    c.price = priceOf(c.n); c.owned = (S.inv[c.n]?.owned) | 0;
    c.shared = c.decks.length > 1 && c.price != null && c.price > S.set.thr;
    c.req = c.decks.length ? (c.shared ? 1 : Math.min(S.set.cap, c.tot)) : 0;
    c.short = Math.max(0, c.req - c.owned); c.done = c.req > 0 && !c.short;
    if (c.req) { req += c.req; have += Math.min(c.owned, c.req); if (c.short) { need += c.short; cost += c.short * (c.price || 0); } }
  }
  const ds = new Map(); let ready = 0;
  for (const [id, d] of liveDecks()) {
    let tot = 0, got = 0, left = 0, val = 0, valGot = 0, missing = 0;
    for (const e of deckRows(d)) { const c = cards.get(resolve(e.n)); const p = c.price || 0; tot += e.q; val += e.q * p; if (deckHave(c, e.q)) { got += e.q; valGot += e.q * p; } else { missing++; left += buyQty(c, e.q) * p; valGot += Math.min(c.owned, e.q) * p; } }
    const basics = Object.values(d.basics || {}).reduce((a, b) => a + b, 0);
    ds.set(id, {tot, got, left, val, valGot, missing, basics, pct: tot ? got / tot : 1}); if (!missing) ready++;
  }
  M = {cards, need, cost, have, req, ds, ready};
}
const deckRows = d => [...(d.commander || []).map(e => ({...e, q: e.q || 1, cmd: true})), ...(d.cards || []).map(e => ({...e, cmd: false}))];
const deckHave = (c, q) => c.shared ? c.owned >= 1 : c.owned >= q;
const buyQty = (c, q) => c.shared ? 1 : Math.max(1, q - c.owned);
function status(c, q) { // for a deck row
  if (deckHave(c, q)) return (!c.shared && c.owned < c.req) ? 'part' : 'ok';
  return 'miss';
}

/* ---------------- writes ---------------- */
function setInv(n, patch) {
  n = resolve(n);
  const cur = S.inv[n] || {owned: 0};
  const next = {...cur, ...patch, u: now()};
  next.owned = Math.max(0, Math.min(99, next.owned | 0));
  S.inv[n] = next; save(); render();
}
function setOwned(n, v) { setInv(n, {owned: v}); }

/* ---------------- UI helpers ---------------- */
let toastT;
let undoFn = null;
function toast(t, undo) { const e = $('toast'); e.textContent = t; undoFn = undo || null; if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.dataset.a = 'undo'; e.appendChild(b); } e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => { e.style.display = 'none'; undoFn = null; }, undo ? 5000 : 3000); }
const pips = ci => (ci || '').split('').map(k => `<i class="pip" style="background:var(--${k})" title="${k}"></i>`).join('') || '<i class="pip" style="background:var(--C)" title="Colourless"></i>';
function printLine(n, deckS, deckC) {
  const iv = S.inv[n]; let s = iv?.set, num = iv?.num, mine = !!s;
  if (!s && deckS) { s = deckS; num = deckC; }
  if (!s) return '';
  const ps = printsNow(n); const p = ps && ps.find(p => p[0] === s && String(p[1]) === String(num));
  const set = CAT.sets[s] || s.toUpperCase();
  let t = `${esc(set)} #${esc(num)}`; if (p && p[2]) t += ` · ${esc(p[2])}`; if (mine && iv.foil) t += ' · foil';
  if (!mine) t += ps && !p ? ' <span class="tag" title="xMage lists a digital-only printing; prices use the cheapest paper copy">digital printing</span>' : ' <span class="tag">from decklist</span>';
  return t;
}
const src = () => STORES[S.set.src];

/* ---------------- collection view ---------------- */
const ui = {view: 'cards', deck: null, q: '', type: '', fdeck: '', sort: 'price', lim: {need: 120, have: 120, extra: 120}};
function row(c, opts = {}) {
  const q = opts.q, cls = q ? (status(c, q) === 'ok' ? '' : status(c, q)) : (c.req ? (c.done ? '' : (c.owned ? 'part' : 'miss')) : '');
  const tick = q ? deckHave(c, q) : (c.done || (!c.req && c.owned > 0));
  const id = cardImgId(c.n, opts.s, opts.c);
  const other = priceOf(c.n, S.set.src === 'mp' ? 'tcg' : 'mp');
  return `<div class="row ${cls}">
    <input type="checkbox" class="chk" data-a="${q ? 'dtog' : 'tog'}" data-q="${q || ''}" data-n="${esc(c.n)}" ${tick ? 'checked' : ''} aria-label="Have ${esc(c.n)}">
    <button class="nm th" data-a="card" data-n="${esc(c.n)}" aria-label="Details for ${esc(c.n)}" style="padding:0;border:0;background:none">${id ? `<img class="thumb" loading="lazy" decoding="async" alt="" src="${img(id)}">` : '<span class="thumb"></span>'}</button>
    <div><button class="nm" data-a="card" data-n="${esc(c.n)}">${esc(c.n)}</button>
      <div class="sub">${pips(c.ci)}<span>${esc(opts.cmd ? 'Commander' : c.t)}</span>${q && q > 1 ? `<span>×${q} in deck</span>` : ''}${c.shared ? `<span class="tag sh" title="Over $${S.set.thr} and in several decks: one copy covers them all">1 copy covers ${c.decks.length} decks</span>` : (c.decks.length > 1 ? `<span>${c.decks.length} decks</span>` : '')}${!c.known ? '<span class="tag bad">not found</span>' : ''}</div>
      <div class="sub">${printLine(c.n, opts.s, opts.c)}</div></div>
    <div class="stepcell"><span class="step"><button data-a="dec" data-n="${esc(c.n)}" aria-label="One fewer">−</button><b title="Owned / needed">${c.owned}${c.req ? ' / ' + c.req : ''}</b><button data-a="inc" data-n="${esc(c.n)}" aria-label="One more">+</button></span></div>
    <div class="price">${money(c.price)}<small>${other != null ? (S.set.src === 'mp' ? 'TCG ' : 'MP ') + money(other) : ''}</small></div>
  </div>`;
}
function renderCards() {
  const q = strip(ui.q.trim());
  let list = [...M.cards.values()].filter(c => (!q || strip(c.n).includes(q)) && (!ui.type || c.t === ui.type) && (!ui.fdeck || c.decks.some(d => d.id === ui.fdeck)));
  const sorters = {name: (a, b) => a.n.localeCompare(b.n), decks: (a, b) => b.decks.length - a.decks.length || a.n.localeCompare(b.n), type: (a, b) => ORDER.indexOf(a.t) - ORDER.indexOf(b.t) || a.n.localeCompare(b.n), price: (a, b) => (b.price || 0) - (a.price || 0) || a.n.localeCompare(b.n)};
  list.sort(sorters[ui.sort]);
  const need = list.filter(c => c.req && !c.done), have = list.filter(c => c.done), extra = list.filter(c => !c.req && c.owned);
  document.querySelectorAll('#vCards > .tools, #fType').forEach(el => el.hidden = !M.cards.size);
  if (!M.cards.size) { $('cards').innerHTML = `<div class="empty welcome"><h2 style="font-size:26px;color:var(--ink);margin-bottom:8px">Welcome to EDH Collection</h2><p style="max-width:520px;margin:0 auto 16px">Add your Commander decklists and this app shows every card you still need, what it costs at TCGplayer and Mana Pool, and builds a buy list for each deck. Your collection is saved on this device only, until you turn on sync in Settings.</p><div class="links" style="justify-content:center"><a class="btn pri" href="#add">Add your decklists</a><button class="btn" data-a="starter">Load the starter decks</button></div><p class="note" style="margin-top:12px">Already use it on another device? Turn on sync in <a href="#settings">Settings</a>, or load a backup file there.</p></div>`; return; }
  const cost = need.reduce((a, c) => a + c.short * (c.price || 0), 0);
  const sec = (k, title, arr, extraHead = '') => {
    const lim = ui.lim[k];
    return `<div class="sec"><h2>${title}</h2><span class="note">${arr.length} card${arr.length === 1 ? '' : 's'}${extraHead}</span><span class="sp"></span>${k === 'need' && arr.length ? `<button class="btn pri sm" data-a="buy" data-scope="master">Buy or export…</button>` : ''}</div>` +
      (arr.length ? `<div class="list">${arr.slice(0, lim).map(c => row(c)).join('')}</div>${arr.length > lim ? `<button class="btn more" data-a="more" data-k="${k}">Show ${Math.min(300, arr.length - lim)} more of ${arr.length - lim}</button>` : ''}` : `<div class="empty">${k === 'need' ? (q || ui.type || ui.fdeck ? 'Nothing needed for these filters.' : 'Every deck is complete. Nicely done.') : 'Tick cards as you get them and they move here.'}</div>`);
  };
  let h = sec('need', 'Still needed', need, ` · ${money(cost)} at ${src()}`);
  h += sec('have', 'Collected', have);
  if (extra.length) h += sec('extra', 'Owned, not in a deck', extra);
  $('cards').innerHTML = h;
  needList = need.map(c => ({n: c.n, q: c.short, price: c.price}));
}
let needList = [];
function renderTypeChips() {
  const el = $('fType'); const types = ['', ...ORDER.filter(t => t !== 'Commander')];
  el.innerHTML = types.map(t => `<button class="chip" data-type="${t}" aria-pressed="${ui.type === t}">${t || 'All types'}</button>`).join('');
}
function fillDeckFilter() {
  const fd = $('fDeck'); const ds = liveDecks().sort((a, b) => a[1].title.localeCompare(b[1].title));
  const k = ds.map(d => d[0]).join();
  if (fd.dataset.k !== k) { fd.innerHTML = '<option value="">All decks</option>' + ds.map(([id, d]) => `<option value="${esc(id)}">${esc(d.title)}</option>`).join(''); fd.dataset.k = k; }
  fd.value = ui.fdeck;
}

/* ---------------- decks ---------------- */
let dq = '', dsort = 'title';
function renderDecks() {
  const ds = liveDecks().filter(([, d]) => !dq || strip(d.title + ' ' + (d.commander || []).map(c => c.n).join(' ')).includes(strip(dq)));
  const st = id => M.ds.get(id);
  ds.sort((a, b) => dsort === 'left' ? st(b[0]).left - st(a[0]).left : dsort === 'pct' ? st(b[0]).pct - st(a[0]).pct : a[1].title.localeCompare(b[1].title));
  const tile = ([id, d]) => {
    const s = st(id), cmd = d.commander?.[0], iid = cmd ? cardImgId(resolve(cmd.n), cmd.s, cmd.c) : null;
    const ci = [...new Set((d.commander || []).flatMap(c => (info(c.n)?.[1] || '').split('')))].join('');
    return `<a class="tile" href="#deck/${esc(id)}">
      <div class="art" style="${iid ? `background-image:url('${img(iid, 'art_crop')}')` : ''}"></div>
      <div class="tb"><div class="tt">${esc(d.title)}</div><div class="sub">${pips(ci)} ${esc((d.commander || []).map(c => c.n).join(' & ') || 'No commander set')}</div>
      <div class="bar"><i style="width:${(s.pct * 100).toFixed(1)}%;background:${s.missing ? 'var(--acc)' : 'var(--ok)'}"></i></div>
      <div class="tm"><span>${s.missing ? `<b>${s.missing}</b> missing` : '<b style="color:var(--ok)">Ready to build</b>'}</span><span>${s.missing ? money(s.left) + ' to finish' : money(s.val)}</span></div></div></a>`;
  };
  $('vDecks').innerHTML = `<style>
   .dgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px;margin-top:12px}
   .tile{display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--line);border-radius:var(--r);overflow:hidden;text-decoration:none;transition:transform .12s,box-shadow .12s}
   .tile:hover{transform:translateY(-2px);box-shadow:0 10px 26px #0003}
   .art{aspect-ratio:626/280;background:var(--panel2) center 25%/cover}
   .tb{padding:10px 12px 12px}.tt{font:700 18px/1.2 Cinzel,serif}
   .bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin:10px 0 6px}.bar i{display:block;height:100%}
   .tm{display:flex;justify-content:space-between;font-size:14px;color:var(--mute)}
  </style>
  <div class="tools"><input type="search" id="dq" placeholder="Search decks or commanders" value="${esc(dq)}" aria-label="Search decks"><select id="dsort" aria-label="Sort decks"><option value="title">A–Z</option><option value="pct">Closest to done</option><option value="left">Most to buy</option></select><a class="btn" href="#add">Add decks</a></div>
  ${ds.length ? `<div class="dgrid">${ds.map(tile).join('')}</div>` : `<div class="empty" style="margin-top:12px">${liveDecks().length ? 'No decks match.' : 'No decks yet.'}</div>`}`;
  $('dsort').value = dsort;
}
function renderDeck() {
  const d = S.decks[ui.deck]; const v = $('vDeck');
  if (!d || d.del) { v.innerHTML = `<p><a href="#decks">← All decks</a></p><div class="empty">That deck isn't in your collection.</div>`; return; }
  const s = M.ds.get(ui.deck);
  const rows = deckRows(d).map(e => ({e, c: M.cards.get(resolve(e.n))})).map(r => ({...r, t: r.e.cmd ? 'Commander' : r.c.t}));
  rows.sort((a, b) => ORDER.indexOf(a.t) - ORDER.indexOf(b.t) || a.e.n.localeCompare(b.e.n));
  let showMissing = ui.onlyMissing;
  let h = `<p style="margin:0 0 12px"><a href="#decks">← All decks</a></p>
   <div class="dh"><div><h2 style="font-size:clamp(26px,4.4vw,40px)">${esc(d.title)}</h2><div class="sub" style="font-size:15px;margin-top:6px">Commander: <b style="color:var(--ink)">${esc((d.commander || []).map(c => c.n).join(' & ') || 'none set')}</b></div></div>
   <div style="display:flex;gap:8px;flex-wrap:wrap">${s.missing ? `<button class="btn pri" data-a="buy" data-scope="deck">Buy ${s.missing} missing…</button>` : '<span class="tag ok" style="font-size:15px;line-height:28px;padding:4px 14px">Every card collected</span>'}<button class="btn" data-a="buy" data-scope="deckall">Export list…</button><button class="btn" data-a="edhexp">EDHREC…</button><button class="btn" data-a="deldeck">Delete</button></div></div>
   <div class="tools" style="margin-top:14px"><div class="seg" role="group" aria-label="Show"><button data-a="dshow" data-v="all" aria-pressed="${!showMissing}">All cards</button><button data-a="dshow" data-v="miss" aria-pressed="${!!showMissing}">Missing only</button></div><span class="note">Red: you don't own enough for this deck. Amber: covered here, but other decks also want copies.</span></div>`;
  let cur = '';
  for (const r of rows) {
    const stt = status(r.c, r.e.q);
    if (showMissing && stt === 'ok') continue;
    if (r.t !== cur) { if (cur) h += '</div>'; cur = r.t; const n = rows.filter(x => x.t === cur).reduce((a, x) => a + x.e.q, 0); h += `<div class="sec" style="margin-top:18px"><h2 style="font-size:19px">${esc(cur)}</h2><span class="note">${n}</span></div><div class="list">`; }
    h += row(r.c, {q: r.e.q, s: r.e.s, c: r.e.c, cmd: r.e.cmd});
  }
  if (cur) h += '</div>';
  const bas = Object.entries(d.basics || {});
  if (bas.length && !showMissing) h += `<div class="sec" style="margin-top:18px"><h2 style="font-size:19px">Basic lands</h2><span class="note">${s.basics}</span></div><p class="note">${esc(bas.map(([k, v]) => `${k} ×${v}`).join(' · '))} — not tracked or priced</p>`;
  if (showMissing && !s.missing) h += '<div class="empty">Nothing missing.</div>';
  h += `<div class="sec" style="margin-top:28px"><h2 style="font-size:19px">EDHREC suggestions</h2></div><div id="edh">${ui.edhOpen === ui.deck ? '' : '<button class="btn" data-a="edhshow">Show cards EDHREC players add to this commander</button>'}</div>`;
  v.innerHTML = `<style>.dh{display:flex;gap:14px;flex-wrap:wrap;justify-content:space-between;align-items:flex-end}.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:var(--r);overflow:hidden;margin:16px 0 8px}.kpis div{background:var(--panel);padding:10px 14px}.kpis b{display:block;font:700 24px/1.15 Cinzel,serif}.kpis span{font-size:13px;color:var(--mute)}@media(max-width:600px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}</style>` + h;
  const cmd = d.commander?.[0]; if (cmd) hero(cardImgId(resolve(cmd.n), cmd.s, cmd.c));
  if (ui.edhOpen === ui.deck) showEdhrec(d, ui.deck);
}
function hero(id) { $('top').style.setProperty('--hero', id ? `url('${img(id, 'art_crop')}')` : 'none'); }

/* ---------------- card sheet ---------------- */
function openSheet(title, html) { $('shT').textContent = title; $('shB').innerHTML = html; $('sheet').classList.add('open'); $('sheet').setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; }
function closeSheet() { $('sheet').classList.remove('open'); $('sheet').setAttribute('aria-hidden', 'true'); document.body.style.overflow = ''; sheetCard = null; }
let sheetCard = null;
async function showCard(n) {
  n = resolve(n); sheetCard = n;
  const draw = ps => {
    if (sheetCard !== n) return;
    compute(); const c = M.cards.get(n) || {n, decks: [], owned: (S.inv[n]?.owned) | 0, req: 0, t: info(n) ? TYPES[info(n)[0]] : 'Other', ci: info(n)?.[1] || ''};
    const iv = S.inv[n] || {}; const i = info(n);
    const id = cardImgId(n, c.decks[0]?.s, c.decks[0]?.c);
    const mpPath = (ps && iv.set ? null : null) || i?.[5];
    const cp = chosenPrint(n);
    const tcgP = priceOf(n, 'tcg'), mpP = priceOf(n, 'mp');
    const scry = cp ? `https://scryfall.com/card/${cp[0]}/${encodeURIComponent(cp[1])}` : `https://scryfall.com/search?q=${encodeURIComponent('!"' + n + '"')}&unique=prints`;
    const tcg = `https://www.tcgplayer.com/search/magic/product?q=${encodeURIComponent(n)}`;
    const mp = mpPath ? 'https://manapool.com' + mpPath : 'https://manapool.com/add-deck';
    let h = `<div class="cd"><img class="big" alt="${esc(n)}" src="${img(id, 'normal')}">
      <div><div class="sub" style="font-size:15px">${pips(c.ci)} ${esc(c.t)}</div>
      <dl class="kv"><dt>You own</dt><dd><span class="step"><button data-a="dec" data-n="${esc(n)}" aria-label="One fewer">−</button><b>${c.owned}${c.req ? ' / ' + c.req : ''}</b><button data-a="inc" data-n="${esc(n)}" aria-label="One more">+</button></span></dd>
      <dt>Needed</dt><dd>${c.req ? `${c.req} cop${c.req === 1 ? 'y' : 'ies'}${c.shared ? ` <span class="tag sh">over $${S.set.thr}, shared</span>` : ''}` : 'Not in any deck'}</dd>
      <dt>Your printing</dt><dd>${cp ? `${esc(CAT.sets[cp[0]] || cp[0].toUpperCase())} #${esc(cp[1])}${cp[2] ? ' · ' + esc(cp[2]) : ''}` : 'Not chosen (cheapest copy priced)'}</dd>
      <dt>TCGplayer</dt><dd><b>${money(tcgP)}</b></dd><dt>Mana Pool</dt><dd><b>${money(mpP)}</b> <span class="note">incl. buyer fee</span></dd></dl>
      <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" class="chk" data-a="foil" data-n="${esc(n)}" ${iv.foil ? 'checked' : ''}> My copy is foil</label>
      <div class="links"><a class="btn sm" href="${scry}" target="_blank" rel="noopener">Scryfall</a><a class="btn sm" href="${tcg}" target="_blank" rel="noopener">TCGplayer</a><a class="btn sm" href="${mp}" target="_blank" rel="noopener">Mana Pool</a></div>
      ${c.decks.length ? `<h3 style="font:700 15px 'Source Sans 3';margin:16px 0 4px;color:var(--mute)">In ${c.decks.length} deck${c.decks.length === 1 ? '' : 's'}</h3><div style="display:flex;flex-wrap:wrap;gap:6px">${c.decks.map(d => `<a class="tag" style="font-size:13px;line-height:24px;text-decoration:none" href="#deck/${esc(d.id)}">${esc(d.title)}${d.q > 1 ? ' ×' + d.q : ''}${d.cmd ? ' ★' : ''}</a>`).join('')}</div>` : ''}
      </div></div>`;
    h += `<div class="sec" style="margin-top:22px"><h2 style="font-size:19px">Choose your printing</h2><span class="sp"></span>${iv.set ? `<button class="btn sm" data-a="unprint" data-n="${esc(n)}">Clear choice</button>` : ''}</div>`;
    if (!ps) h += '<p class="note">Loading printings…</p>';
    else if (!ps.length) h += '<p class="note">No printings found for this card name.</p>';
    else h += `<p class="note">${ps.length} printing${ps.length === 1 ? '' : 's'}, cheapest first. Tap the one you own.</p><div class="prints">${ps.map(p => {
      const on = iv.set === p[0] && String(iv.num) === String(p[1]);
      const pr = (a, b) => a != null ? money(a / 100) : (b != null ? money(b / 100) + ' foil' : '—');
      return `<button class="pr" data-a="pick" data-n="${esc(n)}" data-s="${esc(p[0])}" data-c="${esc(p[1])}" aria-pressed="${on}"><img loading="lazy" alt="" src="${img(p[7])}"><b>${esc(CAT.sets[p[0]] || p[0].toUpperCase())}</b><span>#${esc(p[1])}${p[2] ? ' · ' + esc(p[2]) : ''}</span><span>TCG ${pr(p[3], p[4])}<br>MP ${pr(p[5], p[6])}</span></button>`;
    }).join('')}</div>`;
    const keep = $('shB').scrollTop;
    openSheet(n, h); $('shB').scrollTop = keep;
  };
  draw(printsNow(n)); draw(await printsFor(n));
}

/* ---------------- buy / export sheet ---------------- */
let buyCtx = null;
function buyItems() {
  const ctx = buyCtx; let items;
  if (ctx.scope === 'master') items = needList.map(x => ({...x}));
  else {
    const d = S.decks[ctx.id];
    items = deckRows(d).map(e => ({e, c: M.cards.get(resolve(e.n))})).filter(r => ctx.scope === 'deckall' || !deckHave(r.c, r.e.q)).map(r => ({n: r.c.n, q: ctx.scope === 'deckall' ? r.e.q : buyQty(r.c, r.e.q), price: r.c.price}));
  }
  return items;
}
function lineFor(it, store, match) {
  const iv = S.inv[it.n]; const p = match && iv?.set ? iv : null;
  if (store === 'tcg') return `${it.q} ${it.n}${p ? ` [${p.set.toUpperCase()}]` : ''}`;
  return `${it.q} ${it.n}${p ? ` [${p.set.toUpperCase()}] ${p.num}` : ''}${p && iv.foil ? ' *F*' : ''}`;
}
function tcgLinks(lines) { // TCGplayer takes the list in the link; split very long lists
  const parts = []; let cur = [];
  for (const l of lines) { cur.push(l); if (encodeURIComponent(cur.join('||')).length > 5500) { cur.pop(); parts.push(cur); cur = [l]; } }
  if (cur.length) parts.push(cur);
  return parts.map(p => 'https://www.tcgplayer.com/massentry?productline=Magic&c=' + encodeURIComponent(p.join('||')));
}
function openBuy(scope) {
  buyCtx = {scope, id: ui.deck, store: S.set.store || S.set.src};
  drawBuy();
}
function drawBuy() {
  const ctx = buyCtx, items = buyItems(), store = ctx.store, match = S.set.matchPrint;
  const lines = items.map(it => lineFor(it, store, match));
  const total = items.reduce((a, it) => a + it.q * (priceOf(it.n, store) || 0), 0);
  const title = ctx.scope === 'master' ? 'Everything still needed' : (S.decks[ctx.id]?.title || 'Deck') + (ctx.scope === 'deckall' ? ' — full list' : ' — missing cards');
  let act;
  if (store === 'tcg') {
    const links = tcgLinks(lines);
    act = links.length === 1 ? `<a class="btn pri" href="${esc(links[0])}" target="_blank" rel="noopener">Open in TCGplayer Mass Entry</a>`
      : `<p class="note">That's a long list, so TCGplayer gets it in ${links.length} parts. Add each part to your cart.</p><div class="links">${links.map((l, i) => `<a class="btn pri sm" href="${esc(l)}" target="_blank" rel="noopener">Part ${i + 1}</a>`).join('')}</div>`;
  } else act = `<a class="btn pri" href="https://manapool.com/add-deck" target="_blank" rel="noopener" data-a="mpgo">Copy list &amp; open Mana Pool</a><p class="note" style="margin:6px 0 0">Mana Pool's Mass Entry box opens. Paste (Ctrl+V, or long-press → Paste) and press Optimize Price.</p>`;
  openSheet(title, `
    <p style="margin:0 0 10px"><b>${items.reduce((a, i) => a + i.q, 0)} cards</b> · about <b>${money(total)}</b> at ${STORES[store]}</p>
    <div class="tools"><span class="note">Store</span><div class="seg" role="group" aria-label="Store">${Object.entries(STORES).map(([k, v]) => `<button data-a="store" data-v="${k}" aria-pressed="${store === k}">${v}</button>`).join('')}</div></div>
    <label style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" class="chk" data-a="match" ${match ? 'checked' : ''}> Ask for my chosen printings (otherwise the store finds the cheapest copy)</label>
    <div style="margin:14px 0">${act}</div>
    <div class="links"><button class="btn sm" data-a="copy">Copy list</button><button class="btn sm" data-a="dltxt">Download .txt</button><button class="btn sm" data-a="dlcsv">Download .csv</button></div>
    <textarea readonly rows="10" style="margin-top:12px;font:13px/1.45 ui-monospace,monospace" aria-label="List">${esc(lines.join('\n'))}</textarea>`);
  buyCtx.lines = lines; buyCtx.items = items;
}
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
const fileName = () => (buyCtx.scope === 'master' ? 'edh-buy-list' : (S.decks[buyCtx.id]?.title || 'deck').replace(/[^\w\- ]+/g, '').trim() + (buyCtx.scope === 'deckall' ? '' : ' - missing'));
const csvCell = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');


/* ---------------- EDHREC ---------------- */
const EDH = 'https://json.edhrec.com/pages/';
const edhSlug = n => strip(n.split(' // ')[0]).replace(/['",.!?:]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const cmdSlug = d => (d.commander || []).map(c => edhSlug(resolve(c.n))).sort().join('-');
const edhCache = new Map();
async function edhJson(path) {
  if (edhCache.has(path)) return edhCache.get(path);
  const p = fetch(EDH + path + '.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
  edhCache.set(path, p); p.catch(() => edhCache.delete(path)); return p;
}
const edhImg = id => id ? `https://cards.scryfall.io/small/front/${id[0]}/${id[1]}/${id}.jpg` : '';
let edhTab = 'synergy', edhLim = 24;
async function showEdhrec(d, id) {
  const el = $('edh'); if (!el) return;
  const slugv = cmdSlug(d);
  if (!slugv) { el.innerHTML = '<p class="note">Set a commander for this deck to see EDHREC suggestions.</p>'; return; }
  el.innerHTML = '<p class="note">Asking EDHREC…</p>';
  let j; try { j = await edhJson('commanders/' + slugv); } catch (e) { el.innerHTML = `<p class="note">EDHREC has no page for this commander${(d.commander || []).length > 1 ? ' pairing' : ''}, or it can't be reached right now.</p>`; return; }
  if (ui.deck !== id || !$('edh')) return;
  const inDeck = new Set(deckRows(d).map(e => resolve(e.n)));
  const seen = new Map();
  for (const l of j.container?.json_dict?.cardlists || []) for (const c of l.cardviews || []) {
    const n = resolve(c.name); if (inDeck.has(n) || BASIC.test(n) || seen.has(n)) continue;
    seen.set(n, {n, id: c.id, inc: c.potential_decks ? c.num_decks / c.potential_decks : 0, syn: c.synergy || 0, list: l.header});
  }
  let list = [...seen.values()];
  list.sort(edhTab === 'synergy' ? (a, b) => b.syn - a.syn : edhTab === 'owned' ? (a, b) => ((S.inv[b.n]?.owned | 0) > 0) - ((S.inv[a.n]?.owned | 0) > 0) || b.inc - a.inc : (a, b) => b.inc - a.inc);
  if (edhTab === 'owned') list = list.filter(x => (S.inv[x.n]?.owned | 0) > 0 || M.cards.get(x.n)?.decks.length);
  const decks = j.num_decks_avg || j.container?.json_dict?.card?.num_decks;
  el.innerHTML = `<p class="note" style="margin-top:0">Cards EDHREC players often run with ${esc((d.commander || []).map(c => c.n).join(' & '))} that aren't in this deck${decks ? `, from ${Number(decks).toLocaleString()} decks` : ''}.</p>
   <div class="seg" role="group" aria-label="Sort suggestions">${[['synergy', 'High synergy'], ['popular', 'Most played'], ['owned', 'Already in my collection']].map(([k, v]) => `<button data-a="edhtab" data-v="${k}" aria-pressed="${edhTab === k}">${v}</button>`).join('')}</div>
   ${list.length ? `<div class="prints" style="grid-template-columns:repeat(auto-fill,minmax(132px,1fr))">${list.slice(0, edhLim).map(x => { const c = M.cards.get(x.n); const own = (S.inv[x.n]?.owned | 0); return `<div class="pr"><button class="nm th" data-a="card" data-n="${esc(x.n)}" style="padding:0" aria-label="Details for ${esc(x.n)}"><img loading="lazy" alt="" src="${edhImg(x.id)}"></button><b>${esc(x.n)}</b><span>${Math.round(x.inc * 100)}% of decks${x.syn > 0.005 ? ` · +${Math.round(x.syn * 100)}% synergy` : ''}</span><span>${money(priceOf(x.n))}${own ? ` · <span class="tag ok">own ${own}</span>` : (c?.decks.length ? ' · <span class="tag">in other decks</span>' : '')}</span><button class="btn sm" data-a="edhadd" data-n="${esc(x.n)}">Add to deck</button></div>`; }).join('')}</div>${list.length > edhLim ? `<button class="btn more" data-a="edhmore">Show more</button>` : ''}` : '<p class="note">Nothing to show here.</p>'}`;
}
function openEdhExport() {
  const d = S.decks[ui.deck]; if (!d) return;
  const lines = deckRows(d).map(e => `${e.q} ${resolve(e.n)}`).concat(Object.entries(d.basics || {}).map(([k, v]) => `${v} ${k}`));
  buyCtx = null; sheetCard = null; edhLines = lines;
  const sl = cmdSlug(d);
  openSheet('EDHREC — ' + d.title, `
   <p style="margin-top:0">Send this deck to EDHREC to get recommendations for it, or look up its commander.</p>
   <div class="links" style="margin-top:0">
    <a class="btn pri" href="https://edhrec.com/recs" target="_blank" rel="noopener" data-a="edhgo">Copy decklist &amp; open EDHREC Recs</a>
    ${sl ? `<a class="btn" href="https://edhrec.com/commanders/${esc(sl)}" target="_blank" rel="noopener">Open ${esc((d.commander || []).map(c => c.n).join(' & '))} on EDHREC</a>` : ''}
   </div>
   <p class="note">On the Recs page, pick your commander, paste the list into the Decklist box (Ctrl+V, or long-press → Paste) and press Submit. Cards it suggests can be added back here from the deck page's EDHREC suggestions.</p>
   <textarea readonly rows="10" style="margin-top:8px;font:13px/1.45 ui-monospace,monospace" aria-label="Decklist">${esc(lines.join('\n'))}</textarea>`);
}
let edhLines = [];
async function importEdhrec() {
  const raw = $('edq').value.trim(), kind = $('edk').value;
  if (!raw) { toast('Type a commander name or paste an EDHREC link'); return; }
  const m = raw.match(/edhrec\.com\/(?:average-decks|commanders)\/([a-z0-9-]+)/i);
  const sl = m ? m[1].toLowerCase() : edhSlug(resolve(raw));
  const btn = $('edGo'); btn.disabled = true; btn.textContent = 'Asking EDHREC…';
  try {
    const j = await edhJson('average-decks/' + sl + (kind ? '/' + kind : ''));
    const dk = j.deck || {};
    const cmds = (dk.commander_v2 || (dk.commander || []).map(n => [n, 1])).map(([n]) => ({n: resolve(n), s: null, c: null, q: 1}));
    const out = {commander: cmds, cards: {}, basics: {}};
    for (const arr of Object.values(dk.cards || {})) for (const [n0, q] of arr) {
      const n = resolve(n0); if (cmds.some(c => c.n === n)) continue;
      if (BASIC.test(n)) { out.basics[n] = (out.basics[n] || 0) + q; continue; }
      if (out.cards[n]) out.cards[n].q += q; else out.cards[n] = {n, q, s: null, c: null};
    }
    out.cards = Object.values(out.cards); out.unknown = out.cards.filter(x => !info(x.n)).map(x => x.n);
    const label = {'': 'average', budget: 'budget', expensive: 'expensive'}[kind];
    out.title = `${cmds.map(c => c.n.split(',')[0].split(' // ')[0]).join(' & ') || sl} (EDHREC ${label})`;
    if (!out.cards.length) throw new Error('empty');
    staged.push(out); renderStaged(); toast(`Got ${out.cards.length + Object.values(out.basics).reduce((a, b) => a + b, 0) + cmds.length} cards from EDHREC — check it, then Save`);
    $('edq').value = '';
  } catch (e) { toast("EDHREC has no average deck for that commander, or it can't be reached"); }
  finally { btn.disabled = false; btn.textContent = 'Get deck from EDHREC'; }
}

/* ---------------- add decks ---------------- */
let staged = [];
function canon(n) { const r = resolve(n.trim()); return r; }
function parseList(text, title) {
  const out = {title, commander: [], cards: {}, basics: {}}; let sec = 'main';
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim(); if (!line) continue;
    if (/^(NAME|LAYOUT)\b.*:/.test(line)) continue;
    const hd = line.replace(/^\/\/\s*/, '').replace(/:$/, '').replace(/\s*\(\d+\)$/, '').trim().toLowerCase();
    if (/^commanders?$/.test(hd)) { sec = 'cmd'; continue; }
    if (/^(sideboard|maybeboard|considering|tokens?)$/.test(hd)) { sec = 'skip'; continue; }
    if (/^(deck|main|mainboard|companion|lands?|creatures?|spells?|instants?|sorcery|sorceries|artifacts?|enchantments?|planeswalkers?|battles?|other)$/.test(hd)) { sec = 'main'; continue; }
    if (line.startsWith('//')) continue;
    let m = line.match(/^(SB:\s*)?(\d+)\s+\[([^:\]]+):([^\]]+)\]\s+(.+)$/), q, n, s = null, c = null, isCmd = sec === 'cmd';
    if (m) { q = +m[2]; s = m[3].toLowerCase(); c = m[4]; n = m[5]; if (m[1]) isCmd = true; }
    else {
      m = line.match(/^(\d+)\s*x?\s+(.+)$/i); if (m) { q = +m[1]; n = m[2]; } else { q = 1; n = line; }
      n = n.replace(/\s+\*[A-Z]+\*\s*$/, '');
      const pm = n.match(/^(.*?)\s+[([]([A-Za-z0-9]{2,6})[)\]]\s*([^\s*]+)?\s*$/); if (pm) { n = pm[1]; s = pm[2].toLowerCase(); c = pm[3] || null; }
      n = n.replace(/\s+#.*$/, '').trim();
    }
    if (sec === 'skip' && !isCmd) continue;
    if (!n || !q) continue;
    n = canon(n);
    if (isCmd) { out.commander.push({n, s, c, q: 1}); continue; }
    if (BASIC.test(n)) { const k = n.replace(/\b\w/g, x => x.toUpperCase()); out.basics[k] = (out.basics[k] || 0) + q; continue; }
    if (out.cards[n]) out.cards[n].q += q; else out.cards[n] = {n, q, s, c};
  }
  out.cards = Object.values(out.cards);
  out.unknown = out.cards.filter(x => !info(x.n)).map(x => x.n);
  if (!out.commander.length) { // guess: a lone legendary creature at the top of a plain list is usually the commander
    const cand = out.cards.find(x => { const i = info(x.n); return i && (i[0] === 'C' || i[0] === 'P'); });
    out.guess = cand?.n || '';
  }
  return out;
}
function renderAdd() {
  $('vAdd').innerHTML = `<style>.drop{border:2px dashed var(--line);border-radius:var(--r);padding:28px 16px;text-align:center;background:var(--panel)}.drop.over{border-color:var(--acc);background:var(--miss)}.pv{border:1px solid var(--line);border-radius:var(--r);padding:12px;margin-top:10px;background:var(--panel)}.pvg{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.pvg label{font-size:14px;color:var(--mute)}</style>
   <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:18px">
   <div><h2 style="font-size:22px;margin-bottom:10px">Add decklists</h2>
    <div class="drop" id="drop"><p style="margin:0 0 12px">Drop .dck, .txt or .dec files here. Each file becomes a deck named after the file.</p><label class="btn pri">Choose files<input type="file" id="files" multiple accept=".dck,.txt,.dec,.csv,text/plain" hidden></label></div>
    <p class="note" style="margin:16px 0 6px">Or paste a list from Moxfield, Archidekt, EDHREC, xMage or anywhere else:</p>
    <input type="text" id="pTitle" placeholder="Deck name" style="margin-bottom:8px">
    <textarea id="paste" rows="8" placeholder="Commander&#10;1 Atraxa, Praetors' Voice&#10;&#10;Deck&#10;1 Sol Ring (CMM) 464&#10;1 Arcane Signet"></textarea>
    <button class="btn" id="pAdd" style="margin-top:8px">Read this list</button>
    <div id="pvs"></div>
    <div id="saveBar" style="display:none;margin-top:12px"><button class="btn pri" id="upSave">Save decks</button> <span class="note" id="upMsg"></span></div>
   </div>
   <div><h2 style="font-size:22px;margin-bottom:10px">Start from EDHREC</h2>
    <p class="note" style="margin-top:0">Get EDHREC's average deck for any commander, built from thousands of real decks. It's added below so you can rename it before saving.</p>
    <div class="ac" style="margin-bottom:8px"><input type="search" id="edq" placeholder="Commander name, or paste an EDHREC link" autocomplete="off" aria-label="Commander"><div class="acl" id="edl" hidden></div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><select id="edk" aria-label="Deck style" style="flex:1 1 160px;width:auto"><option value="">Average deck</option><option value="budget">Budget deck</option><option value="expensive">Expensive deck</option></select><button class="btn pri" id="edGo">Get deck from EDHREC</button></div>
    <h2 style="font-size:22px;margin:26px 0 10px">Add a single card</h2>
    <p class="note" style="margin-top:0">For cards you own that aren't in a deck, or to log a pickup fast.</p>
    <div class="ac"><input type="search" id="acq" placeholder="Start typing a card name" autocomplete="off" aria-label="Card name"><div class="acl" id="acl" hidden></div></div>
   </div></div>`;
  renderStaged();
}
function renderStaged() {
  const el = $('pvs'); if (!el) return;
  el.innerHTML = staged.map((d, i) => {
    const id = slug(d.title.trim() || 'deck'); const exists = S.decks[id] && !S.decks[id].del;
    const cnt = d.cards.reduce((a, x) => a + x.q, 0), bas = Object.values(d.basics).reduce((a, b) => a + b, 0);
    const newc = d.cards.filter(x => !M.cards.get(resolve(x.n))?.decks.length).length;
    const cmd = d.commander.length ? `<div><label>Commander</label><div style="font-weight:700;padding-top:8px">${esc(d.commander.map(c => c.n).join(' & '))}</div></div>`
      : `<div><label for="cmd${i}">Commander</label><select id="cmd${i}" data-st="cmd" data-i="${i}"><option value="">None</option>${d.cards.filter(x => { const t = info(x.n); return !t || t[0] === 'C' || t[0] === 'P'; }).map(x => `<option ${x.n === d.pick ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select></div>`;
    return `<div class="pv"><div class="pvg"><div><label for="t${i}">Deck name</label><input type="text" id="t${i}" data-st="title" data-i="${i}" value="${esc(d.title)}"></div>${cmd}</div>
     <p class="note" style="margin:10px 0 0">${cnt + d.commander.length} cards + ${bas} basic lands · ${newc} new to your collection${exists ? ' · <b style="color:var(--acc2)">replaces your deck with this name</b>' : ''}${d.unknown.length ? ` · <span style="color:var(--acc2)">not recognised: ${esc(d.unknown.slice(0, 5).join(', '))}${d.unknown.length > 5 ? '…' : ''}</span>` : ''} <button class="btn sm" data-st="rm" data-i="${i}" style="margin-left:6px">Remove</button></p></div>`;
  }).join('');
  $('saveBar').style.display = staged.length ? 'block' : 'none';
  $('upMsg').textContent = staged.length ? `${staged.length} deck${staged.length > 1 ? 's' : ''} ready` : '';
}
async function readFiles(fl) { for (const f of fl) staged.push(Object.assign(parseList(await f.text(), f.name.replace(/\.[^.]+$/, '')), {})); staged.forEach(d => { if (!d.commander.length && d.pick === undefined) d.pick = d.guess; }); renderStaged(); }
function saveStaged() {
  let n = 0;
  for (const d of staged) {
    const title = d.title.trim() || 'Untitled deck'; let commander = d.commander, cards = d.cards;
    if (!commander.length && d.pick) { const x = cards.find(c => c.n === d.pick); if (x) { commander = [{n: x.n, s: x.s, c: x.c, q: 1}]; cards = cards.filter(c => c !== x); } }
    S.decks[slug(title)] = {title, commander, cards, basics: d.basics, added: new Date().toLocaleDateString('en-CA'), u: now()}; n++;
  }
  staged = []; save(); toast(`Saved ${n} deck${n === 1 ? '' : 's'}`); location.hash = 'decks';
}

/* ---------------- settings, backup, sync ---------------- */
function renderSettings() {
  const a = CAT.asOf || {};
  $('vSettings').innerHTML = `<style>.set{max-width:760px}.set section{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:16px;margin-bottom:14px}.set h2{font-size:20px;margin-bottom:8px}.set .f{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}.set .f:first-of-type{border-top:0}.set input[type=number]{width:96px}</style>
  <div class="set">
   <section><h2>How cards are counted</h2>
    <div class="f"><div><b>Copies cap</b><div class="note">A card in several decks needs this many copies at most.</div></div><input type="number" min="1" max="10" id="cap" value="${S.set.cap}"></div>
    <div class="f"><div><b>Shared expensive cards</b><div class="note">A card in more than one deck that costs more than this needs only 1 copy, since you'll move it between decks.</div></div><input type="number" min="0" step="1" id="thr" value="${S.set.thr}"></div>
    <div class="f"><div><b>Prices shown</b><div class="note">Totals, the expensive-card rule and buy estimates use this store.</div></div><div class="seg" role="group">${Object.entries(STORES).map(([k, v]) => `<button data-a="srcset" data-v="${k}" aria-pressed="${S.set.src === k}">${v}</button>`).join('')}</div></div>
    <div class="f"><div><b>Theme</b></div><div class="seg" role="group">${Object.entries(THEMES).map(([k, v]) => `<button data-a="themeset" data-v="${k}" aria-pressed="${(S.set.theme || 'auto') === k}">${k === 'auto' ? 'Auto' : v[0]}</button>`).join('')}</div></div>
    <div class="f"><div><b>Default store for buy lists</b></div><div class="seg" role="group">${Object.entries(STORES).map(([k, v]) => `<button data-a="storeset" data-v="${k}" aria-pressed="${S.set.store === k}">${v}</button>`).join('')}</div></div>
   </section>
   <section><h2>Sync between devices</h2>
    <p class="note" style="margin-top:0">Keeps your phone and PC in step through a private GitHub Gist. Create a token at <a href="https://github.com/settings/tokens/new?scopes=gist&description=EDH%20Collection%20sync" target="_blank" rel="noopener">github.com/settings/tokens</a> with only the <b>gist</b> box ticked, then paste it here on each device. The token is stored only in this browser.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" id="tok" placeholder="ghp_… or github_pat_…" value="${S.sync.token ? '••••••••' + esc(S.sync.token.slice(-4)) : ''}" style="flex:1 1 260px;width:auto" autocomplete="off" spellcheck="false"><button class="btn pri" data-a="synctok">${S.sync.token ? 'Replace token' : 'Turn on sync'}</button>${S.sync.token ? '<button class="btn" data-a="syncnow">Sync now</button><button class="btn" data-a="syncoff">Turn off</button>' : ''}</div>
    <p class="note" id="syncMsg">${S.sync.token ? (S.sync.last ? 'Last synced ' + new Date(S.sync.last).toLocaleString() : 'Not synced yet') : 'Sync is off. Your collection is saved on this device only.'}</p>
   </section>
   <section><h2>Backup</h2>
    <p class="note" style="margin-top:0">Save everything to a file, or load a backup. Loading merges with what's here, keeping the newer edit of each card and deck.</p>
    <div class="links"><button class="btn" data-a="backup">Download backup</button><label class="btn">Load backup<input type="file" id="restore" accept=".json,application/json" hidden></label></div>
   </section>
   <section><h2>Card data</h2>
    <p class="note" style="margin-top:0">Scryfall (TCGplayer market prices): ${esc(a.scryfall || 'unknown')}<br>Mana Pool (lowest listing incl. 4.2% buyer fee): ${a.manapool ? esc(new Date(a.manapool).toLocaleString()) : 'not available'}<br>${Object.keys(CAT.cards).length.toLocaleString()} cards. Prices refresh every day by themselves.</p>
    <button class="btn" data-a="reset">Erase everything on this device</button>
   </section>
  </div>`;
}
function merge(local, remote) { // newest edit of each card and deck wins
  const out = {decks: {...local.decks}, inv: {...local.inv}};
  for (const k of ['decks', 'inv']) for (const [id, v] of Object.entries(remote[k] || {})) if (!out[k][id] || (v.u || 0) > (out[k][id].u || 0)) out[k][id] = v;
  return out;
}
const GH = 'https://api.github.com', GFILE = 'edh-collection.json', GDESC = 'EDH Collection sync';
let syncT, syncing = false;
function scheduleSync() { if (!S.sync.token) return; clearTimeout(syncT); syncT = setTimeout(sync, 4000); }
async function sync(manual) {
  if (!S.sync.token || syncing) return; syncing = true;
  const h = {Authorization: 'Bearer ' + S.sync.token, Accept: 'application/vnd.github+json'};
  try {
    let remote = null;
    if (!S.sync.gist) { // find this collection's gist on another device
      const r = await fetch(GH + '/gists?per_page=100', {headers: h}); if (r.status === 401) throw new Error('token');
      const g = (await r.json()).find(x => x.description === GDESC && x.files?.[GFILE]); if (g) S.sync.gist = g.id;
    }
    if (S.sync.gist) {
      const r = await fetch(`${GH}/gists/${S.sync.gist}`, {headers: h, cache: 'no-store'});
      if (r.status === 401) throw new Error('token');
      if (r.ok) { const j = await r.json(); const f = j.files?.[GFILE]; if (f) remote = JSON.parse(f.truncated ? await (await fetch(f.raw_url, {cache: 'no-store'})).text() : f.content); }
      else if (r.status === 404) S.sync.gist = '';
    }
    if (remote) { const m = merge(S, remote); S.decks = m.decks; S.inv = m.inv; }
    const body = JSON.stringify({files: {[GFILE]: {content: JSON.stringify({v: 1, decks: S.decks, inv: S.inv})}}, ...(S.sync.gist ? {} : {description: GDESC, public: false})});
    const w = await fetch(S.sync.gist ? `${GH}/gists/${S.sync.gist}` : GH + '/gists', {method: S.sync.gist ? 'PATCH' : 'POST', headers: {...h, 'Content-Type': 'application/json'}, body});
    if (!w.ok) throw new Error(w.status === 401 ? 'token' : 'write ' + w.status);
    if (!S.sync.gist) S.sync.gist = (await w.json()).id;
    S.sync.last = now(); save(false); render(); if (manual) toast('Synced');
  } catch (e) {
    const m = e.message === 'token' ? 'Sync stopped: GitHub refused the token. Check it in Settings.' : 'Sync failed — will retry. ' + (navigator.onLine ? '' : '(offline)');
    if (manual || e.message === 'token') toast(m); const el = $('syncMsg'); if (el) el.textContent = m;
  } finally { syncing = false; }
}

/* ---------------- routing & render ---------------- */
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h === 'decks') ui.view = 'decks'; else if (h === 'add') ui.view = 'add'; else if (h === 'settings') ui.view = 'settings';
  else if (h.startsWith('deck/')) { ui.view = 'deck'; ui.deck = h.slice(5); ui.onlyMissing = false; } else ui.view = 'cards';
  closeSheet(); render(true); scrollTo(0, 0);
}
let rq = 0;
function render(full) {
  cancelAnimationFrame(rq);
  rq = requestAnimationFrame(() => {
    if (document.activeElement?.matches?.('#vAdd input, #vAdd textarea, #vSettings input')) { if (!full) { renderStats(); return; } }
    compute(); renderStats();
    for (const [k, id] of [['cards', 'vCards'], ['decks', 'vDecks'], ['deck', 'vDeck'], ['add', 'vAdd'], ['settings', 'vSettings']]) $(id).hidden = ui.view !== k;
    const cur = ui.view === 'deck' ? 'decks' : ui.view;
    document.querySelectorAll('a[data-v]').forEach(l => l.dataset.v === cur ? l.setAttribute('aria-current', 'page') : l.removeAttribute('aria-current'));
    document.querySelectorAll('[data-src]').forEach(b => b.setAttribute('aria-pressed', b.dataset.src === S.set.src));
    if (ui.view === 'cards') { fillDeckFilter(); renderTypeChips(); renderCards(); const top = [...M.cards.values()].filter(c => c.req && !c.done).sort((a, b) => (b.price || 0) - (a.price || 0))[0]; hero(top ? cardImgId(top.n) : null); }
    else if (ui.view === 'decks') { renderDecks(); hero(null); }
    else if (ui.view === 'deck') renderDeck();
    else if (ui.view === 'add') { if (full || !$('drop')) renderAdd(); else renderStaged(); hero(null); }
    else if (ui.view === 'settings') { if (full || !document.activeElement?.closest?.('#vSettings')) renderSettings(); hero(null); }
    if (sheetCard && $('sheet').classList.contains('open')) showCard(sheetCard);
    else if (buyCtx && $('sheet').classList.contains('open')) drawBuy();
  });
}
function renderStats() {
  const d = ui.view === 'deck' && S.decks[ui.deck] && !S.decks[ui.deck].del ? S.decks[ui.deck] : null;
  const set = (id, html, lid, label) => { $(id).innerHTML = html; $(lid).textContent = label; };
  if (d) {
    const s = M.ds.get(ui.deck);
    $('scope').textContent = d.title + ' · ' + ((d.commander || []).map(c => c.n).join(' & ') || 'no commander');
    set('sNeed', s.missing.toLocaleString(), 'lNeed', s.missing === 1 ? 'card missing from this deck' : 'cards missing from this deck');
    set('sCost', money(s.left), 'lCost', 'to finish this deck at ' + src());
    set('sPct', `${s.got}<small> / ${s.tot}</small>`, 'lPct', `cards collected${s.basics ? ` (plus ${s.basics} basic lands)` : ''}`);
    set('sDecks', `${money(s.valGot)}<small> / ${money(s.val)}</small>`, 'lDecks', 'deck value you own');
  } else {
    $('scope').textContent = `All ${liveDecks().length} decks`;
    set('sNeed', M.need.toLocaleString(), 'lNeed', 'cards still needed');
    set('sCost', money(M.cost), 'lCost', 'to finish every deck');
    set('sPct', M.req ? Math.floor(M.have / M.req * 100) + '%' : '–', 'lPct', 'of required copies owned');
    set('sDecks', `${M.ready}<small> / ${liveDecks().length}</small>`, 'lDecks', 'decks ready to build');
  }
}
const THEMES = {auto: ['Auto (follows your system)', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg>'], light: ['Light', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'], dark: ['Dark', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>']};
function applyTheme() {
  const t = S.set.theme || 'auto';
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  const b = $('themeB'); if (b) { b.innerHTML = THEMES[t][1]; b.title = 'Theme: ' + THEMES[t][0]; b.setAttribute('aria-label', 'Theme: ' + THEMES[t][0] + '. Tap to change'); }
}

/* ---------------- events ---------------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a],[data-src],[data-type],[data-close],[data-st]'); if (!b) return;
  if (b.dataset.close !== undefined) { closeSheet(); buyCtx = null; return; }
  if (b.dataset.src) { S.set.src = b.dataset.src; save(false); render(); return; }
  if (b.dataset.type !== undefined) { ui.type = b.dataset.type; ui.lim = {need: 120, have: 120, extra: 120}; render(); return; }
  if (b.dataset.st === 'rm') { staged.splice(+b.dataset.i, 1); renderStaged(); return; }
  const a = b.dataset.a, n = b.dataset.n; const c = n && M.cards.get(resolve(n));
  switch (a) {
    case 'tog': { const want = b.checked, prev = c?.owned || 0; setOwned(n, want ? Math.max(c?.req || 1, prev) : 0); toast(want ? `Got ${n}` : `Marked ${n} as not owned`, () => setOwned(n, prev)); break; }
    case 'undo': { const f = undoFn; undoFn = null; $('toast').style.display = 'none'; f && f(); break; }
    case 'dtog': { const q = +b.dataset.q, prev = c.owned; setOwned(n, b.checked ? Math.max(prev, c.shared ? 1 : q) : 0); toast(b.checked ? `Got ${n}` : `Marked ${n} as not owned`, () => setOwned(n, prev)); break; }
    case 'inc': setOwned(n, ((S.inv[resolve(n)]?.owned) | 0) + 1); break;
    case 'dec': setOwned(n, ((S.inv[resolve(n)]?.owned) | 0) - 1); break;
    case 'card': buyCtx = null; showCard(n); break;
    case 'pick': setInv(n, {set: b.dataset.s, num: b.dataset.c}); toast('Printing saved'); break;
    case 'unprint': setInv(n, {set: null, num: null}); break;
    case 'foil': setInv(n, {foil: b.checked}); break;
    case 'more': ui.lim[b.dataset.k] += 300; render(); break;
    case 'buy': sheetCard = null; openBuy(b.dataset.scope); break;
    case 'store': buyCtx.store = b.dataset.v; S.set.store = b.dataset.v; save(false); drawBuy(); break;
    case 'match': S.set.matchPrint = b.checked; save(false); drawBuy(); break;
    case 'copy': navigator.clipboard.writeText(buyCtx.lines.join('\n')).then(() => toast(`Copied ${buyCtx.lines.length} lines`), () => toast('Copy was blocked — select the list and copy it')); break;
    case 'mpgo': navigator.clipboard.writeText(buyCtx.lines.join('\n')).then(() => toast('List copied — paste it into Mana Pool'), () => toast('Copy was blocked — use Copy list first')); break;
    case 'dltxt': download(fileName() + '.txt', buyCtx.lines.join('\r\n'), 'text/plain'); break;
    case 'dlcsv': { const st = buyCtx.store; const rows = [['Quantity', 'Name', 'Set', 'Collector number', 'Foil', `Price each (${STORES[st]})`], ...buyCtx.items.map(it => { const iv = S.inv[it.n] || {}; const p = priceOf(it.n, st); return [it.q, it.n, iv.set ? iv.set.toUpperCase() : '', iv.num || '', iv.foil ? 'yes' : '', p == null ? '' : p.toFixed(2)]; })]; download(fileName() + '.csv', rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv'); break; }
    case 'dshow': ui.onlyMissing = b.dataset.v === 'miss'; render(); break;
    case 'deldeck': { const d = S.decks[ui.deck]; if (!d) break; if (b.dataset.sure) { S.decks[ui.deck] = {del: true, u: now()}; save(); toast(`Deleted ${d.title}`); location.hash = 'decks'; } else { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; b.classList.add('pri'); setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'Delete'; b.classList.remove('pri'); } }, 3500); } break; }
    case 'theme': { const order = ['auto', 'light', 'dark']; S.set.theme = order[(order.indexOf(S.set.theme || 'auto') + 1) % 3]; save(false); applyTheme(); toast('Theme: ' + THEMES[S.set.theme][0]); break; }
    case 'themeset': S.set.theme = b.dataset.v; save(false); applyTheme(); render(true); break;
    case 'srcset': S.set.src = b.dataset.v; save(false); render(true); break;
    case 'storeset': S.set.store = b.dataset.v; save(false); render(true); break;
    case 'synctok': { const v = $('tok').value.trim(); if (!v || v.startsWith('••')) { toast('Paste your GitHub token first'); break; } S.sync.token = v; S.sync.gist = ''; save(false); renderSettings(); sync(true); break; }
    case 'syncnow': sync(true); break;
    case 'syncoff': S.sync = {token: '', gist: '', last: 0}; save(false); renderSettings(); toast('Sync turned off on this device'); break;
    case 'backup': download(`edh-collection-${new Date().toLocaleDateString('en-CA')}.json`, JSON.stringify({app: 'edh-collection', v: 1, decks: S.decks, inv: S.inv, set: S.set}), 'application/json'); break;
    case 'reset': if (b.dataset.sure) { localStorage.removeItem(KEY); location.reload(); } else { b.dataset.sure = '1'; b.textContent = 'Tap again to erase this device'; b.classList.add('pri'); } break;
    case 'starter': { b.disabled = true; fetch('data/decks-seed.json').then(r => r.json()).then(seed => { for (const [id, d] of Object.entries(seed)) if (!S.decks[id]) S.decks[id] = {...d, u: now()}; save(); render(true); toast(`Loaded ${Object.keys(seed).length} starter decks`); }).catch(() => { b.disabled = false; toast('Could not load the starter decks'); }); break; }
    case 'edpick': $('edq').value = n; $('edl').hidden = true; break;
    case 'edhshow': ui.edhOpen = ui.deck; edhLim = 24; showEdhrec(S.decks[ui.deck], ui.deck); break;
    case 'edhtab': edhTab = b.dataset.v; edhLim = 24; showEdhrec(S.decks[ui.deck], ui.deck); break;
    case 'edhmore': edhLim += 24; showEdhrec(S.decks[ui.deck], ui.deck); break;
    case 'edhadd': { const d = S.decks[ui.deck]; if (!d || d.cards.some(x => resolve(x.n) === n)) break; const nd = {...d, cards: [...d.cards, {n, q: 1, s: null, c: null}], u: now()}; const old = d; S.decks[ui.deck] = nd; save(); render(); toast(`Added ${n} to ${d.title}`, () => { S.decks[ui.deck] = {...old, u: now()}; save(); render(); }); break; }
    case 'edhexp': openEdhExport(); break;
    case 'edhgo': navigator.clipboard.writeText(edhLines.join('\n')).then(() => toast('Decklist copied — paste it into EDHREC Recs'), () => toast('Copy was blocked — select the list and copy it')); break;
    case 'acpick': { setOwned(n, ((S.inv[resolve(n)]?.owned) | 0) + 1); $('acq').value = ''; $('acl').hidden = true; toast(`Added ${n}`); break; }
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('sheet').classList.contains('open')) closeSheet(); if (e.key === 'Enter' && e.target.id === 'edq') { $('edl').hidden = true; importEdhrec(); } });
const deb = (f, ms = 140) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
$('q').addEventListener('input', deb(e => { ui.q = e.target.value; ui.lim = {need: 120, have: 120, extra: 120}; render(); }));
$('fDeck').addEventListener('change', e => { ui.fdeck = e.target.value; render(); });
$('fSort').addEventListener('change', e => { ui.sort = e.target.value; render(); });
document.addEventListener('input', deb(e => {
  const t = e.target;
  if (t.id === 'dq') { dq = t.value; const p = t.selectionStart; renderDecks(); const n = $('dq'); n.focus(); n.setSelectionRange(p, p); }
  if (t.dataset.st === 'title') { staged[+t.dataset.i].title = t.value; }
  if (t.id === 'edq') {
    const q = strip(t.value.trim()); const el = $('edl'); if (q.length < 2 || /edhrec\.com/.test(q)) { el.hidden = true; return; }
    const hits = []; for (const n of names) { const i = CAT.cards[n]; if ((i[0] === 'C' || i[0] === 'P') && strip(n).includes(q)) { hits.push(n); if (hits.length >= 8) break; } }
    el.innerHTML = hits.map(n => `<button data-a="edpick" data-n="${esc(n)}"><img class="thumb" style="width:30px" loading="lazy" alt="" src="${img(info(n)?.[4])}"><span>${esc(n)}</span></button>`).join(''); el.hidden = !hits.length;
  }
  if (t.id === 'acq') {
    const q = strip(t.value.trim()); const el = $('acl');
    if (q.length < 2) { el.hidden = true; return; }
    const hits = []; for (const n of names) { const s = strip(n); if (s.startsWith(q)) hits.push(n); if (hits.length >= 8) break; }
    if (hits.length < 8) for (const n of names) { if (hits.length >= 8) break; if (!hits.includes(n) && strip(n).includes(q)) hits.push(n); }
    el.innerHTML = hits.map(n => `<button data-a="acpick" data-n="${esc(n)}"><img class="thumb" style="width:30px" loading="lazy" alt="" src="${img(info(n)?.[4])}"><span>${esc(n)}</span><span class="note" style="margin-left:auto">${money(priceOf(n))}</span></button>`).join('') || '<p class="note" style="padding:10px 12px;margin:0">No card by that name.</p>';
    el.hidden = false;
  }
}, 90));
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'dsort') { dsort = t.value; renderDecks(); }
  if (t.dataset.st === 'cmd') staged[+t.dataset.i].pick = t.value;
  if (t.dataset.st === 'title') renderStaged();
  if (t.id === 'files') { await readFiles(t.files); t.value = ''; }
  if (t.id === 'cap') { S.set.cap = Math.max(1, +t.value || 3); save(false); render(); }
  if (t.id === 'thr') { S.set.thr = Math.max(0, +t.value || 0); save(false); render(); }
  if (t.id === 'restore' && t.files[0]) {
    try { const j = JSON.parse(await t.files[0].text()); if (!j.decks && !j.inv) throw 0; const m = merge(S, j); S.decks = m.decks; S.inv = m.inv; save(); render(true); toast('Backup loaded'); }
    catch { toast("That file isn't an EDH Collection backup"); } t.value = '';
  }
});
document.addEventListener('dragover', e => { const d = e.target.closest?.('#drop'); if (d) { e.preventDefault(); d.classList.add('over'); } });
document.addEventListener('dragleave', e => { const d = e.target.closest?.('#drop'); if (d) d.classList.remove('over'); });
document.addEventListener('drop', e => { const d = e.target.closest?.('#drop'); if (d) { e.preventDefault(); d.classList.remove('over'); readFiles(e.dataTransfer.files); } });
document.addEventListener('click', e => {
  if (e.target.id === 'pAdd') { const t = $('paste').value; if (!t.trim()) { toast('Paste a list first'); return; } const d = parseList(t, $('pTitle').value.trim() || 'Untitled deck'); if (!d.commander.length) d.pick = d.guess; staged.push(d); $('paste').value = ''; $('pTitle').value = ''; renderStaged(); }
  if (e.target.id === 'upSave') saveStaged();
  if (e.target.id === 'edGo') importEdhrec();
  if (!e.target.closest('.ac')) { for (const id of ['acl', 'edl']) { const el = $(id); if (el) el.hidden = true; } }
});
addEventListener('hashchange', route);
addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
addEventListener('storage', e => { if (e.key === KEY && e.newValue) { try { const n = JSON.parse(e.newValue); S.decks = n.decks; S.inv = n.inv; render(); } catch {} } });

/* ---------------- boot ---------------- */
async function boot() {
  applyTheme();
  const bar = $('load'); bar.style.transform = 'scaleX(.15)';
  route();
  try {
    const r = await fetch('data/cards.json');
    const total = +r.headers.get('content-length') || 0; let got = 0; const chunks = []; const rd = r.body.getReader();
    for (;;) { const {done, value} = await rd.read(); if (done) break; chunks.push(value); got += value.length; bar.style.transform = `scaleX(${total ? .15 + .8 * got / total : Math.min(.9, .15 + got / 6e6)})`; }
    CAT = Object.assign(CAT, JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer())));
    lc = {}; for (const k in CAT.cards) lc[strip(k)] = k; for (const k in CAT.aliases) lc[strip(k)] = CAT.aliases[k];
    names = Object.keys(CAT.cards).sort();
  } catch (e) { toast('Card data could not load — showing your saved collection without prices'); }
  // printings for cards whose copy you've chosen, so their exact prices and art show
  const want = new Set(Object.entries(S.inv).filter(([, v]) => v.set).map(([n]) => shardOf(n)));
  for (const [, d] of liveDecks()) for (const c of d.commander || []) want.add(shardOf(resolve(c.n)));
  bar.style.transform = 'scaleX(1)'; render(true);
  await Promise.all([...want].map(loadShard)); render();
  setTimeout(() => { bar.style.opacity = 0; }, 300);
  sync();
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
}

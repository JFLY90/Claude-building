import { parseMeal, totals } from './parser.js';
import { SUGGESTIONS } from './foods.js';
import { estimateWithClaude, estimateFromPhoto, DEFAULT_MODEL } from './ai.js';
import * as wt from './weight.js';
import { coach, mealSlot, summarize, insights } from './coach.js';
import * as store from './store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
// Accepts both 12.5 and 12,5 (Dutch keyboards type a comma).
const num = (s) => { const v = parseFloat(String(s ?? '').trim().replace(',', '.')); return Number.isFinite(v) ? v : 0; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Shown in Settings so you can check which version the phone is running.
const APP_VERSION = '1.5.1';

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const ICON = {
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  star: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8l2.5 5.1 5.6.8-4 3.9 1 5.6-5.1-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.8z"/></svg>',
  spark: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>',
  camera: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

const ui = { tab: 'today', day: store.today(), range: 7, weightRange: 90, draftText: '', meal: null };

// Keep the idea list's numbers consistent with the estimator.
for (const s of SUGGESTIONS) {
  const t = totals(parseMeal(s.text).items);
  s.kcal = t.kcal; s.p = Math.round(t.protein); s.fb = Math.round(t.fiber);
}

// ---------- Helpers ----------
function dayTotals(day) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  for (const e of store.entriesFor(day)) {
    const et = totals(e.items);
    for (const k in t) t[k] += et[k];
  }
  return t;
}

function prettyDay(key) {
  const today = store.today();
  if (key === today) return 'Today';
  if (key === store.addDays(today, -1)) return 'Yesterday';
  return store.parseKey(key).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

function nowTime() { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }

function meter({ label, color, value, target, unit, decimals = 0 }) {
  const pct = target ? value / target : 0;
  const shown = Math.min(pct, 1) * 100;
  const left = target - value;
  const status = left >= 0 ? `${decimals ? fmt1(left) : fmt(left)} ${unit} left` : `${decimals ? fmt1(-left) : fmt(-left)} ${unit} over`;
  return `
    <div class="meter">
      <div class="meter-head">
        <span class="meter-label"><span class="dot" style="background:${color}"></span>${label}</span>
        <span class="meter-value num"><b>${decimals ? fmt1(value) : fmt(value)}</b> / ${fmt(target)} ${unit}</span>
      </div>
      <div class="bar" role="progressbar" aria-label="${label}" aria-valuenow="${Math.round(pct * 100)}" aria-valuemin="0" aria-valuemax="100">
        <span style="width:${shown}%;background:${color}"></span>
        ${pct > 1 ? `<span class="over" style="width:100%"></span>` : ''}
      </div>
      <div class="meter-foot"><span class="status">${pct >= 1 && label !== 'Calories' ? '✓ Target reached' : status}</span><span class="num">${Math.round(pct * 100)}%</span></div>
    </div>`;
}

// Short label for a logged meal: its first foods, e.g. "Greek yoghurt, Banana +1".
function shortLabel(e) {
  const names = (e.items || []).map((i) => i.name);
  if (!names.length) return e.text.split(/\s+/).slice(0, 3).join(' ');
  const head = names.slice(0, 2).join(', ');
  return names.length > 2 ? `${head} +${names.length - 2}` : head;
}

const RINGS = [
  { key: 'kcal', label: 'Calories', unit: 'kcal', color: 'var(--kcal)', r: 58 },
  { key: 'protein', label: 'Protein', unit: 'g', color: 'var(--protein)', r: 45 },
  { key: 'fiber', label: 'Fibre', unit: 'g', color: 'var(--fiber)', r: 32 },
];

function summaryCard(t, target) {
  const ring = (g) => {
    const pct = target[g.key] ? t[g.key] / target[g.key] : 0;
    const C = 2 * Math.PI * g.r;
    return `<circle cx="70" cy="70" r="${g.r}" class="ring-track" style="stroke:color-mix(in srgb, ${g.color} 16%, var(--track))"/>
      <circle cx="70" cy="70" r="${g.r}" class="ring-fill" style="stroke:${g.color}" stroke-dasharray="${(Math.min(pct, 1) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 70 70)"/>`;
  };
  const row = (g) => {
    const v = t[g.key], goal = target[g.key], left = goal - v;
    const foot = left >= 0 ? (g.key !== 'kcal' && left < 0.5 ? '<span class="ok">✓ Target reached</span>' : `${fmt(left)} ${g.unit} left`)
      : g.key === 'kcal' ? `<span class="over">${fmt(-left)} kcal over</span>` : '<span class="ok">✓ Target reached</span>';
    return `<div class="ring-row">
      <div class="ring-row-head"><span><i style="background:${g.color}"></i>${g.label}</span><span class="ring-row-foot num">${foot}</span></div>
      <div class="ring-row-val num"><b>${fmt(v)}</b> / ${fmt(goal)} ${g.unit}</div>
    </div>`;
  };
  const label = RINGS.map((g) => `${g.label} ${fmt(t[g.key])} of ${fmt(target[g.key])} ${g.unit}`).join(', ');
  return `
    <section class="card summary">
      <svg class="rings" viewBox="0 0 140 140" role="img" aria-label="${label}">${RINGS.map(ring).join('')}</svg>
      <div class="summary-side">${RINGS.map(row).join('')}</div>
      <div class="summary-foot num"><span>Carbs <b>${fmt(t.carbs)}</b> g</span><span>Fat <b>${fmt(t.fat)}</b> g</span></div>
    </section>`;
}

// ---------- Today ----------
function renderToday() {
  const day = ui.day;
  const isToday = day === store.today();
  const target = store.targetFor(day);
  const t = dayTotals(day);
  const entries = store.entriesFor(day);
  const c = coach({ totals: t, target, isToday, entryCount: entries.length });
  const meal = ui.meal || (isToday ? mealSlot() : 'lunch');
  const st = store.getState();
  const aiOn = st.settings.useAI && st.settings.apiKey;

  // Recent unique descriptions for quick re-logging.
  const recent = [];
  const seen = new Set();
  const dayKeys = Object.keys(st.days).sort().reverse();
  for (const k of dayKeys) {
    for (const e of [...st.days[k]].reverse()) {
      const key = e.text.trim().toLowerCase();
      if (!seen.has(key)) { seen.add(key); recent.push(e); }
      if (recent.length >= 10) break;
    }
    if (recent.length >= 10) break;
  }

  const groups = MEALS.map((m) => {
    const list = entries.filter((e) => e.meal === m);
    if (!list.length) return '';
    const gt = totals(list.flatMap((e) => e.items));
    return `
      <div class="meal-group">
        <div class="meal-title"><span>${MEAL_LABEL[m]}</span><span class="num">${fmt(gt.kcal)} kcal</span></div>
        ${list.map((e) => {
          const et = totals(e.items);
          return `<button class="entry" data-entry="${e.id}">
            <div class="txt"><span>${esc(e.text)}</span>
              <small class="num">${esc(e.time)}${e.viaPhoto ? ' · 📷' : e.source === 'ai' ? ' · AI' : ''} · ${fmt(et.protein)} g protein · ${fmt(et.fiber)} g fibre</small></div>
            <div class="nums num"><b>${fmt(et.kcal)}</b> <span>kcal</span></div>
          </button>`;
        }).join('')}
      </div>`;
  }).join('');

  $('#view').innerHTML = `
    <header class="topbar">
      <div>
        <h1>${esc(prettyDay(day))}</h1>
        <div class="sub">${isToday ? store.parseKey(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Viewing a past day'}</div>
      </div>
      <div class="daynav">
        <button class="iconbtn" data-nav="-1" aria-label="Previous day">${ICON.left}</button>
        <button class="iconbtn" data-nav="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>${ICON.right}</button>
      </div>
    </header>

    ${summaryCard(t, target)}

    <section class="card log">
      <h2>Log food</h2>
      <textarea id="food-text" rows="3" placeholder="e.g. small bowl of greek yoghurt with 1 banana and a teaspoon of peanut butter" enterkeyhint="done">${esc(ui.draftText)}</textarea>
      <div class="seg block" role="radiogroup" aria-label="Meal">
        ${MEALS.map((m) => `<button class="${m === meal ? 'on' : ''}" data-meal="${m}" role="radio" aria-checked="${m === meal}">${MEAL_LABEL[m].replace('Snacks', 'Snack')}</button>`).join('')}
      </div>
      <div class="actions3">
        <button class="btn" id="estimate" aria-label="${aiOn ? 'Estimate with AI' : 'Estimate nutrition'}">${ICON.spark}<span>Estimate</span></button>
        <button class="btn" id="photo" aria-label="Estimate from a photo">${ICON.camera}<span>Photo</span></button>
        <button class="btn" id="saved-open">${ICON.star}<span>Saved</span></button>
      </div>
      <input type="file" id="photo-input" accept="image/*" hidden>
      ${recent.length ? `<div class="recent-label">Recent</div><div class="chips scroll" aria-label="Recent">${recent.map((e) => `<button class="chip recent" data-recent="${esc(e.text)}" title="${esc(e.text)}">${esc(shortLabel(e))}</button>`).join('')}</div>` : ''}
    </section>

    <section class="card coach">
      <h2>${isToday ? 'Coach' : 'Summary'}</h2>
      <p class="headline">${esc(c.headline)}</p>
      ${c.tips.length ? `<ul>${c.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${c.ideas.length ? `
        <div class="ideas-label">Ideas that fit what's left</div>
        <div class="ideas">
          ${c.ideas.map((s) => `
            <div class="idea">
              <div><b>${esc(s.name)}</b><small class="num">${fmt(s.kcal)} kcal · ${fmt(s.p)} g protein · ${fmt(s.fb)} g fibre</small></div>
              <button class="addbtn" data-idea="${esc(s.text)}" aria-label="Log ${esc(s.name)}">+</button>
            </div>`).join('')}
        </div>` : ''}
    </section>

    <section class="card">
      <h2>Food log</h2>
      ${groups || '<div class="empty">Nothing logged yet. Describe your first meal above.</div>'}
    </section>`;

  const ta = $('#food-text');
  ta.addEventListener('input', () => { ui.draftText = ta.value; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#estimate').click(); } });
  $$('[data-nav]').forEach((b) => b.onclick = () => { ui.day = store.addDays(ui.day, +b.dataset.nav); ui.meal = null; render(); });
  $$('[data-meal]').forEach((b) => b.onclick = () => { ui.meal = b.dataset.meal; $$('[data-meal]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); });
  $$('[data-recent]').forEach((b) => b.onclick = () => { ui.draftText = b.dataset.recent; ta.value = ui.draftText; ta.focus(); });
  $$('[data-idea]').forEach((b) => b.onclick = () => startReview(b.dataset.idea, c.slot || meal, false));
  $$('[data-entry]').forEach((b) => b.onclick = () => openEntry(b.dataset.entry));
  $('#saved-open').onclick = () => openSaved(ui.meal || meal);
  $('#photo').onclick = () => {
    if (!st.settings.apiKey) { photoNeedsKey(); return; }
    $('#photo-input').click();
  };
  $('#photo-input').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const img = await preparePhoto(file);
      openPhotoSheet(img, ui.meal || meal, ta.value.trim());
    } catch { toast("Couldn't read that photo. Try another one."); }
  };
  $('#estimate').onclick = () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); toast('Describe what you ate first.'); return; }
    startReview(text, ui.meal || meal, !!aiOn);
  };
}

// ---------- Saved foods: one tap to log ----------
function savedList() {
  const st = store.getState();
  const favs = (st.saved || []).map((f) => ({ kind: 'fav', id: f.id, name: f.name, t: totals(f.items), sub: f.items.length > 1 ? f.items.map((i) => i.name).join(', ') : f.items[0]?.portion || '' }));
  const customs = st.customFoods.map((f) => ({ kind: 'custom', id: f.name, name: f.name, t: { kcal: f.kcal, protein: f.protein, fiber: f.fiber || 0 }, sub: f.portion }));
  return [...favs, ...customs];
}

function itemsForSaved(s) {
  const st = store.getState();
  if (s.kind === 'fav') {
    const f = (st.saved || []).find((x) => x.id === s.id);
    return { text: f.name, items: structuredClone(f.items).map((i) => ({ ...i, id: uid() })) };
  }
  return { text: s.name, items: parseMeal(s.name, st.customFoods).items };
}

function openSaved(meal) {
  let m = meal;
  const list = savedList();
  openSheet(`
    <h2>Saved foods</h2>
    <p class="note">Tap + to log it straight away. Tap the name to check or change it first.</p>
    <div class="seg block" role="radiogroup" aria-label="Meal">
      ${MEALS.map((x) => `<button class="${x === m ? 'on' : ''}" data-smeal="${x}" role="radio" aria-checked="${x === m}">${MEAL_LABEL[x].replace('Snacks', 'Snack')}</button>`).join('')}
    </div>
    ${list.length ? `<div class="saved-list">${list.map((s, i) => `
      <div class="saved-row">
        <button class="saved-name" data-sopen="${i}"><b>${esc(s.name)}</b><small class="num">${fmt(s.t.kcal)} kcal · ${fmt(s.t.protein)} g protein · ${fmt(s.t.fiber)} g fibre${s.sub ? ` · ${esc(s.sub)}` : ''}</small></button>
        <button class="addbtn" data-sadd="${i}" aria-label="Log ${esc(s.name)}">+</button>
      </div>`).join('')}</div>`
    : `<div class="empty">Nothing saved yet.<br><small>When you check a meal before saving it, tap the star. Your coffee, usual breakfast or protein shake is then one tap away.</small></div>`}
    <div class="actions"><button class="btn ghost" data-close>Close</button></div>`);
  const body = $('#sheet-body');
  $$('[data-smeal]', body).forEach((b) => b.onclick = () => {
    m = b.dataset.smeal;
    $$('[data-smeal]', body).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
  });
  $$('[data-sadd]', body).forEach((b) => b.onclick = () => {
    const s = list[+b.dataset.sadd];
    const { text, items } = itemsForSaved(s);
    store.addEntry(ui.day, { id: uid(), time: ui.day === store.today() ? nowTime() : '12:00', meal: m, text, items, source: 'saved' });
    const t2 = totals(items);
    closeSheet(); render();
    toast(`Added ${s.name} to ${MEAL_LABEL[m].toLowerCase()} · ${fmt(t2.kcal)} kcal`);
  });
  $$('[data-sopen]', body).forEach((b) => b.onclick = () => {
    const s = list[+b.dataset.sopen];
    const { text, items } = itemsForSaved(s);
    draft = { text, meal: m, items, unknown: [], source: 'saved', fromSaved: true, editing: null };
    renderReview();
  });
}

// ---------- Review / edit sheet ----------
let draft = null;

const NUTRI_FIELDS = [
  { key: 'kcal', label: 'kcal', decimals: false },
  { key: 'protein', label: 'Protein g', decimals: true },
  { key: 'fiber', label: 'Fibre g', decimals: true },
];

const reviewTotal = (t) => `
  <div class="rv-kcal"><b>${fmt(t.kcal)}</b> kcal</div>
  <div class="rv-macros">
    <span><i style="background:var(--protein)"></i><b>${fmt(t.protein)} g</b> protein</span>
    <span><i style="background:var(--fiber)"></i><b>${fmt(t.fiber)} g</b> fibre</span>
  </div>`;

async function startReview(text, meal, useAI) {
  const st = store.getState();
  if (useAI) {
    const btn = $('#estimate');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span><span>Estimating…</span>'; }
    try {
      const items = await estimateWithClaude(text, st.settings.apiKey, st.settings.model || DEFAULT_MODEL);
      draft = { text, meal, items, unknown: [], source: 'ai', editing: null };
    } catch (err) {
      toast(`AI estimate failed: ${err.message.replace(/[.!]?$/, '.')} Using the built-in estimator.`, 4500);
      const r = parseMeal(text, st.customFoods);
      draft = { text, meal, items: r.items, unknown: r.unknown, source: 'local', editing: null };
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = `${ICON.spark}<span>Estimate</span>`; }
    }
  } else {
    const r = parseMeal(text, st.customFoods);
    draft = { text, meal, items: r.items, unknown: r.unknown, source: 'local', editing: null };
  }
  renderReview();
}

function openEntry(id) {
  const e = store.entriesFor(ui.day).find((x) => x.id === id);
  if (!e) return;
  draft = { text: e.text, meal: e.meal, items: structuredClone(e.items), unknown: [], source: e.source, editing: { day: ui.day, id } };
  renderReview();
}

// ---------- Photo estimate ----------
function photoNeedsKey() {
  openSheet(`
    <h2>Estimate from a photo</h2>
    <p class="note">Take a picture of your plate and Claude estimates what's on it, with calories, protein and fibre per food. You can correct anything before saving.</p>
    <p class="note">This uses AI, so it needs your own Anthropic API key (about 1–2 cents per photo). Add it under <b>Settings → AI estimates</b>.</p>
    <div class="actions">
      <button class="btn ghost" data-close>Not now</button>
      <button class="btn" id="go-settings">Go to Settings</button>
    </div>`);
  $('#go-settings').onclick = () => { closeSheet(); switchTab('settings'); setTimeout(() => $('#api-key')?.scrollIntoView({ block: 'center' }), 50); };
}

// Shrink the photo before sending: faster, cheaper, and plenty of detail for food.
async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const draw = (max, q) => {
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', q);
    };
    const full = draw(1280, 0.85);
    return { b64: full.split(',')[1], thumb: draw(480, 0.8) };
  } finally { URL.revokeObjectURL(url); }
}

function openPhotoSheet(img, meal, note) {
  let m = meal;
  openSheet(`
    <h2>Estimate from photo</h2>
    <img class="photo" src="${img.thumb}" alt="Your food photo">
    <label class="field"><span>Anything the photo doesn't show? (optional)</span>
      <textarea class="input" id="photo-note" rows="2" placeholder="e.g. large plate, cooked in butter, oat milk in the coffee">${esc(note)}</textarea></label>
    <div class="chips" role="radiogroup" aria-label="Meal">
      ${MEALS.map((x) => `<button class="chip ${x === m ? 'on' : ''}" data-pmeal="${x}">${MEAL_LABEL[x].replace('Snacks', 'Snack')}</button>`).join('')}
    </div>
    <div class="actions">
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn" id="photo-go">Estimate</button>
    </div>
    <p class="hint">Tip: shoot from a bit above with the whole plate in view. A fork or hand in the picture helps judge size.</p>`);
  $$('[data-pmeal]').forEach((b) => b.onclick = () => { m = b.dataset.pmeal; $$('[data-pmeal]').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#photo-go').onclick = async () => {
    const btn = $('#photo-go');
    const noteText = $('#photo-note').value.trim();
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Looking…';
    const st = store.getState();
    try {
      const r = await estimateFromPhoto(img.b64, noteText, st.settings.apiKey, st.settings.model || DEFAULT_MODEL);
      if (!r.items.length) { toast("Couldn't spot any food in that photo."); btn.disabled = false; btn.textContent = 'Estimate'; return; }
      draft = { text: r.title || 'Photo meal', meal: m, items: r.items, unknown: [], source: 'ai', viaPhoto: true, photo: img.thumb, editing: null };
      renderReview();
    } catch (err) {
      toast(`Photo estimate failed: ${err.message}`, 4500);
      if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Try again'; }
    }
  };
}

// One food: portion buttons up front. Several foods: a plain list, tap one to adjust it.
function renderReview() {
  const d = draft;
  const st = store.getState();
  const canAI = !!st.settings.apiKey && d.source !== 'ai';
  const single = d.items.length === 1;
  // Photos keep the dish name the AI gave them (e.g. "Chicken curry with rice").
  const title = d.viaPhoto && d.items.length && d.text ? d.text : single ? d.items[0].name : d.items.length ? shortLabel(d) : 'No foods found';
  const sub = single ? d.items[0].portion : d.items.length ? `${d.items.length} foods` : `“${d.text}”`;

  const stepper = (it) => `
    <div class="rv-step">
      <span>Portion</span>
      <button data-step="-1" aria-label="Smaller portion">−</button>
      <b class="num">${it.mult ?? 1}×</b>
      <button data-step="1" aria-label="Bigger portion">+</button>
    </div>`;
  const fields = (it) => `
    <div class="nutri">
      ${NUTRI_FIELDS.map((nf) => `
        <label><span>${nf.label}</span>
          <input class="input num" type="text" inputmode="decimal" autocomplete="off" data-field="${nf.key}"
            value="${nf.decimals ? fmt1(it[nf.key] * (it.mult ?? 1)).replace(/,/g, '') : Math.round(it[nf.key] * (it.mult ?? 1))}" aria-label="${nf.label} for ${esc(it.name)}">
        </label>`).join('')}
    </div>`;

  const foods = single ? `
    <div class="rv-one" data-item="${d.items[0].id}">
      ${stepper(d.items[0])}
      ${d.openItem === d.items[0].id ? fields(d.items[0]) : ''}
    </div>` : d.items.length ? `
    <div class="rv-list">${d.items.map((it) => {
      const open = d.openItem === it.id;
      return `
      <div class="rv-food ${open ? 'open' : ''}" data-item="${it.id}">
        <button class="rv-row" data-toggle aria-expanded="${open}">
          <span class="rv-name"><b>${esc(it.name)}</b><small>${esc(it.portion)}${(it.mult ?? 1) === 1 ? '' : ` · ${it.mult}×`}</small></span>
          <span class="num"><span data-rowkcal>${fmt(it.kcal * (it.mult ?? 1))}</span> <small>kcal</small></span>
          ${ICON.right}
        </button>
        ${open ? `<div class="rv-edit">${stepper(it)}${fields(it)}<button class="rv-link danger" data-remove>Remove</button></div>` : ''}
      </div>`;
    }).join('')}</div>` : '';

  openSheet(`
    <div class="rv-head">
      <div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div>
      ${d.items.length && !d.fromSaved ? `<button class="iconbtn ${d.fav ? 'on' : ''}" id="fav" aria-pressed="${!!d.fav}" aria-label="Save to my foods">${ICON.star}</button>` : ''}
      <button class="iconbtn" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    ${d.photo ? `<img class="photo" src="${d.photo}" alt="">` : ''}

    ${d.items.length ? `<div class="rv-total num" id="review-total">${reviewTotal(totals(d.items))}</div>` : ''}

    ${d.unknown.length ? `
      <div class="warnbox">
        <b>Not recognised:</b> ${d.unknown.map((u) => `“${esc(u)}”`).join(', ')}
        <div class="chips">${d.unknown.map((u) => `<button class="chip" data-custom="${esc(u)}">+ Add “${esc(u)}” as my food</button>`).join('')}</div>
        <div class="hint" style="margin:0">Or add it below in other words${canAI ? ', or ask the AI' : ''}.</div>
      </div>` : ''}

    ${foods}

    <div class="rv-links">
      ${single ? `<button class="rv-link" id="edit-one">${d.openItem === d.items[0].id ? 'Hide numbers' : 'Edit numbers'}</button>` : ''}
      ${d.adding || !d.items.length ? '' : '<button class="rv-link" id="more-open">Add food</button>'}
      ${canAI ? '<button class="rv-link" id="ask-ai">Ask the AI</button>' : ''}
    </div>
    ${d.adding || !d.items.length ? `
      <div class="rv-add">
        <input class="input" id="more" placeholder="e.g. a banana" aria-label="Add another food" enterkeyhint="done">
        <button class="btn ghost" id="more-add">Add</button>
      </div>` : ''}

    <div class="seg block" role="radiogroup" aria-label="Meal">
      ${MEALS.map((m) => `<button class="${m === d.meal ? 'on' : ''}" data-rmeal="${m}" role="radio" aria-checked="${m === d.meal}">${MEAL_LABEL[m].replace('Snacks', 'Snack')}</button>`).join('')}
    </div>

    <button class="btn block" id="save" ${d.items.length ? '' : 'disabled'}>${d.editing ? 'Save changes' : 'Save'}</button>
    ${d.editing ? '<button class="rv-link danger rv-del" id="del">Delete entry</button>' : ''}
  `);

  const body = $('#sheet-body');
  $$('[data-item]', body).forEach((row) => {
    const it = d.items.find((x) => x.id === row.dataset.item);
    $$('[data-step]', row).forEach((b) => b.onclick = () => {
      const steps = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
      const cur = steps.findIndex((s) => s >= (it.mult ?? 1));
      it.mult = steps[Math.min(steps.length - 1, Math.max(0, (cur < 0 ? 3 : cur) + +b.dataset.step))];
      renderReview();
    });
    const toggle = $('[data-toggle]', row);
    if (toggle) toggle.onclick = () => { d.openItem = d.openItem === it.id ? null : it.id; renderReview(); };
    const rm = $('[data-remove]', row);
    if (rm) rm.onclick = () => { d.items = d.items.filter((x) => x !== it); d.openItem = null; d.fav = null; renderReview(); };
    $$('[data-field]', row).forEach((inp) => inp.addEventListener('input', () => {
      const v = parseFloat(inp.value.replace(',', '.'));
      if (!Number.isFinite(v) || v < 0) return;
      // Store per 1× portion so the +/− buttons keep scaling the corrected value.
      it[inp.dataset.field] = v / (it.mult ?? 1);
      it.edited = true;
      $('#review-total').innerHTML = reviewTotal(totals(d.items));
      const k = $('[data-rowkcal]', row);
      if (k) k.textContent = fmt(it.kcal * (it.mult ?? 1));
    }));
  });
  const editOne = $('#edit-one', body);
  if (editOne) editOne.onclick = () => { d.openItem = d.openItem ? null : d.items[0].id; renderReview(); };
  const moreOpen = $('#more-open', body);
  if (moreOpen) moreOpen.onclick = () => { d.adding = true; renderReview(); $('#more').focus(); };
  $$('[data-rmeal]', body).forEach((b) => b.onclick = () => { d.meal = b.dataset.rmeal; renderReview(); });
  $$('[data-custom]', body).forEach((b) => b.onclick = () => openCustomFoodForm(b.dataset.custom, () => {
    const r = parseMeal(d.text, store.getState().customFoods);
    d.items = r.items; d.unknown = r.unknown; d.source = 'local';
    renderReview();
  }));
  const more = $('#more', body);
  const addMore = () => {
    const txt = more.value.trim();
    if (!txt) return;
    const r = parseMeal(txt, store.getState().customFoods);
    if (!r.items.length) { toast(`Couldn't find a food in “${txt}”.`); return; }
    d.items.push(...r.items);
    d.text = `${d.text}, ${txt}`;
    d.unknown = [...d.unknown, ...r.unknown];
    d.adding = false; d.openItem = null; d.fav = null;
    renderReview();
  };
  if (more) $('#more-add', body).onclick = addMore;
  more?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addMore(); } });
  const ask = $('#ask-ai', body);
  if (ask) ask.onclick = async () => {
    ask.disabled = true; ask.innerHTML = '<span class="spinner"></span> Asking…';
    try {
      d.items = await estimateWithClaude(d.text, st.settings.apiKey, st.settings.model || DEFAULT_MODEL);
      d.unknown = []; d.source = 'ai';
      renderReview();
    } catch (err) {
      toast(`AI estimate failed: ${err.message}`, 4500);
      ask.disabled = false; ask.textContent = 'Ask the AI';
    }
  };
  // Star: keep this food for one-tap logging. Tapping again undoes it.
  const favBtn = $('#fav', body);
  if (favBtn) favBtn.onclick = () => {
    if (d.fav) {
      store.deleteFavourite(d.fav.id);
      if (d.fav.replaced) store.saveFavourite(d.fav.replaced);
      d.fav = null;
      toast('Removed from saved foods');
    } else {
      let name = d.viaPhoto && d.text ? d.text : shortLabel(d);
      if (d.items.length > 1) {
        name = (prompt('Name for this meal', name) || '').trim();
        if (!name) return;
      }
      const replaced = (store.getState().saved || []).find((f) => f.name.toLowerCase() === name.toLowerCase());
      d.fav = { id: uid(), name, replaced };
      store.saveFavourite({ id: d.fav.id, name, text: d.text, items: structuredClone(d.items) });
      toast(`Saved “${name}”. Find it under Saved on Today.`);
    }
    renderReview();
  };
  $('#save', body).onclick = () => {
    const items = d.items;
    // Numbers corrected after starring: update the saved food too.
    if (d.fav) store.saveFavourite({ id: d.fav.id, name: d.fav.name, text: d.text, items: structuredClone(items) });
    if (d.editing) {
      store.updateEntry(d.editing.day, d.editing.id, { items, meal: d.meal, text: d.text, source: d.source });
      toast('Entry updated');
    } else {
      store.addEntry(ui.day, {
        id: uid(), time: ui.day === store.today() ? nowTime() : '12:00', meal: d.meal, text: d.text, items, source: d.source,
        ...(d.viaPhoto ? { viaPhoto: true } : {}),
      });
      ui.draftText = '';
      ui.meal = null;
      const t2 = totals(items);
      toast(`Logged ${fmt(t2.kcal)} kcal · ${fmt(t2.protein)} g protein · ${fmt(t2.fiber)} g fibre`);
    }
    closeSheet();
    render();
  };
  const del = $('#del', body);
  if (del) del.onclick = () => {
    if (!confirm('Delete this entry?')) return;
    store.deleteEntry(d.editing.day, d.editing.id);
    closeSheet(); render(); toast('Entry deleted');
  };
}

function openCustomFoodForm(name = '', onSaved) {
  openSheet(`
    <h2>My food</h2>
    <p class="note">Save a food you eat often with its nutrition per portion (check the label, or estimate). Next time you type its name, Bite will use these numbers.</p>
    <form id="cf">
      <label class="field"><span>Name (what you'll type)</span><input class="input" name="name" required value="${esc(name)}" autocapitalize="off"></label>
      <label class="field"><span>One portion is…</span><input class="input" name="portion" placeholder="e.g. 1 bar, 1 bowl, 1 sandwich" value="1 portion"></label>
      <div class="grid2">
        <label class="field"><span>Calories (kcal)</span><input class="input" name="kcal" type="text" inputmode="decimal" autocomplete="off" min="0" step="any" required></label>
        <label class="field"><span>Protein (g)</span><input class="input" name="protein" type="text" inputmode="decimal" autocomplete="off" min="0" step="any" required></label>
        <label class="field"><span>Carbs (g)</span><input class="input" name="carbs" type="text" inputmode="decimal" autocomplete="off" min="0" step="any"></label>
        <label class="field"><span>Fat (g)</span><input class="input" name="fat" type="text" inputmode="decimal" autocomplete="off" min="0" step="any"></label>
        <label class="field"><span>Fibre (g)</span><input class="input" name="fiber" type="text" inputmode="decimal" autocomplete="off" min="0" step="any"></label>
      </div>
      <div class="actions">
        <button type="button" class="btn ghost" id="cf-cancel">Cancel</button>
        <button class="btn">Save food</button>
      </div>
    </form>`);
  const f = $('#cf');
  $('#cf-cancel').onclick = () => (onSaved ? renderReview() : closeSheet());
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    store.saveCustomFood({
      name: v.name.trim(), portion: v.portion.trim() || '1 portion',
      kcal: num(v.kcal), protein: num(v.protein), carbs: num(v.carbs), fat: num(v.fat), fiber: num(v.fiber),
    });
    toast(`Saved “${v.name.trim()}”`);
    if (onSaved) onSaved(); else { closeSheet(); render(); }
  };
}

// ---------- Sheet ----------
let lastFocus = null;
function openSheet(html) {
  const sheet = $('#sheet');
  if (sheet.hidden) lastFocus = document.activeElement;
  const panel = $('.sheet-panel', sheet);
  const keepScroll = !sheet.hidden ? panel.scrollTop : 0;
  $('#sheet-body').innerHTML = html;
  sheet.hidden = false;
  panel.scrollTop = keepScroll;
  document.body.style.overflow = 'hidden';
  $$('[data-close]', sheet).forEach((el) => el.onclick = closeSheet);
}
function closeSheet() {
  $('#sheet').hidden = true;
  document.body.style.overflow = '';
  draft = null;
  lastFocus?.focus?.();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

// ---------- History ----------
function historyData(n) {
  const out = [];
  const today = store.today();
  for (let i = n - 1; i >= 0; i--) {
    const key = store.addDays(today, -i);
    const t = dayTotals(key);
    out.push({ key, kcal: t.kcal, protein: t.protein, fiber: t.fiber, count: store.entriesFor(key).length, target: store.targetFor(key) });
  }
  return out;
}

function barChart({ id, data, value, target, color, unit }) {
  const W = 340, H = 170, L = 34, R = 6, T = 10, B = 22;
  const iw = W - L - R, ih = H - T - B;
  const max = Math.max(1, ...data.map((d) => Math.max(value(d), target(d)))) * 1.1;
  const nice = (() => { const p = 10 ** Math.floor(Math.log10(max / 3)); const s = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => max / x <= 4); return s || p * 10; })();
  const ticks = []; for (let v = 0; v <= max; v += nice) ticks.push(v);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + nice);
  const top = ticks[ticks.length - 1];
  const y = (v) => T + ih - (v / top) * ih;
  const bw = iw / data.length;
  const gap = data.length > 40 ? 1 : 2;
  const barW = Math.max(1, Math.min(28, bw - gap * 2));
  const x = (i) => L + i * bw + (bw - barW) / 2;
  const r = Math.min(4, barW / 2);

  const bars = data.map((d, i) => {
    const v = value(d);
    if (!d.count || v <= 0) return '';
    const yy = Math.min(y(v), T + ih - 1);
    const rr = Math.min(r, T + ih - yy);
    // Rounded top, square bottom anchored on the baseline.
    return `<path data-i="${i}" fill="${color}" d="M${x(i)},${T + ih} V${yy + rr} Q${x(i)},${yy} ${x(i) + rr},${yy} H${x(i) + barW - rr} Q${x(i) + barW},${yy} ${x(i) + barW},${yy + rr} V${T + ih} Z"/>`;
  }).join('');

  let tpath = '';
  data.forEach((d, i) => {
    const ty = y(target(d));
    tpath += `${i === 0 ? 'M' : 'L'}${L + i * bw},${ty} H${L + (i + 1) * bw} `;
  });

  const labelEvery = data.length <= 7 ? 1 : data.length <= 31 ? 7 : 15;
  const xl = data.map((d, i) => {
    if ((data.length - 1 - i) % labelEvery) return '';
    const dt = store.parseKey(d.key);
    const txt = data.length <= 7 ? dt.toLocaleDateString('en-GB', { weekday: 'short' }) : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return `<text x="${L + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${txt}</text>`;
  }).join('');

  const hits = data.map((d, i) => `<rect data-i="${i}" x="${L + i * bw}" y="${T}" width="${bw}" height="${ih}"/>`).join('');

  return `
    <div class="chart" id="${id}">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${unit} per day versus target">
        <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}</g>
        <g class="axis">${ticks.map((v) => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? (v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : v}</text>`).join('')}${xl}</g>
        <g class="bars">${bars}</g>
        <path class="target" d="${tpath}"/>
        <g class="hit">${hits}</g>
      </svg>
    </div>`;
}

function wireChart(id, data, value, unit, targetOf) {
  const el = document.getElementById(id);
  if (!el) return;
  const svg = $('svg', el);
  let tip = null;
  const show = (i) => {
    const d = data[i];
    const t = targetOf(d);
    const rect = $(`.hit rect[data-i="${i}"]`, svg);
    const box = svg.getBoundingClientRect();
    const rb = rect.getBoundingClientRect();
    tip ||= Object.assign(document.createElement('div'), { className: 'tip' });
    if (!tip.isConnected) el.appendChild(tip);
    const label = store.parseKey(d.key).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    tip.textContent = d.count ? `${label}: ${fmt(value(d))} / ${fmt(t)} ${unit}` : `${label}: not logged`;
    const cx = rb.left - box.left + rb.width / 2;
    const half = tip.offsetWidth / 2 + 2;
    tip.style.left = `${Math.min(Math.max(cx, half), box.width - half)}px`;
    const bar = $(`.bars path[data-i="${i}"]`, svg);
    const top = bar ? bar.getBoundingClientRect().top : rb.bottom - 20;
    tip.style.top = `${Math.max(24, top - box.top)}px`;
    $$('.bars path', svg).forEach((p) => p.classList.toggle('bar-sel', p.dataset.i === String(i)));
  };
  const hide = () => { tip?.remove(); $$('.bars path', svg).forEach((p) => p.classList.remove('bar-sel')); };
  $$('.hit rect', svg).forEach((r) => {
    r.addEventListener('pointerenter', () => show(+r.dataset.i));
    r.addEventListener('click', () => show(+r.dataset.i));
  });
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
}

function renderHistory() {
  const n = ui.range;
  const data = historyData(n);
  const s = summarize(data);
  const streak = (() => { let c = 0; for (let i = data.length - 1; i >= 0; i--) { if (data[i].count) c++; else if (i === data.length - 1) continue; else break; } return c; })();
  const logged = data.filter((d) => d.count).reverse();

  $('#view').innerHTML = `
    <header class="topbar">
      <div><h1>Progress</h1><div class="sub">How you're doing over time</div></div>
      <div class="seg" role="tablist">
        ${[7, 30, 90].map((r) => `<button class="${r === n ? 'on' : ''}" data-range="${r}">${r}d</button>`).join('')}
      </div>
    </header>

    <div class="tiles num">
      <div class="tile"><small>Avg calories</small><b>${s.logged ? fmt(s.avgKcal) : '–'}</b><span>target ${fmt(s.avgKcalTarget || store.targetFor(store.today()).kcal)}</span></div>
      <div class="tile"><small>Avg protein</small><b>${s.logged ? fmt(s.avgProtein) + ' g' : '–'}</b><span>target ${fmt(s.avgProteinTarget || store.targetFor(store.today()).protein)} g</span></div>
      <div class="tile"><small>Avg fibre</small><b>${s.logged ? fmt(s.avgFiber) + ' g' : '–'}</b><span>target ${fmt(s.avgFiberTarget || store.targetFor(store.today()).fiber)} g</span></div>
      <div class="tile"><small>Calories within ±10%</small><b>${s.kcalOnTarget}/${s.logged}</b><span>logged days</span></div>
      <div class="tile"><small>Protein target hit</small><b>${s.proteinHits}/${s.logged}</b><span>logged days</span></div>
      <div class="tile"><small>Fibre target hit</small><b>${s.fiberHits}/${s.logged}</b><span>logged days</span></div>
    </div>
    <p class="hint" style="margin:-6px 0 14px">Logging streak: ${streak} day${streak === 1 ? '' : 's'}</p>

    <section class="card coach">
      <h2>Insights</h2>
      <ul>${insights(s, n).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    </section>

    <section class="card">
      <h2>Calories per day</h2>
      <div class="legend"><span><span class="dot" style="background:var(--kcal)"></span> Calories</span><span><i></i>Target</span></div>
      ${barChart({ id: 'ch-kcal', data, value: (d) => d.kcal, target: (d) => d.target.kcal, color: 'var(--kcal)', unit: 'kcal' })}
    </section>

    <section class="card">
      <h2>Protein per day</h2>
      <div class="legend"><span><span class="dot" style="background:var(--protein)"></span> Protein</span><span><i></i>Target</span></div>
      ${barChart({ id: 'ch-protein', data, value: (d) => d.protein, target: (d) => d.target.protein, color: 'var(--protein)', unit: 'g' })}
    </section>

    <section class="card">
      <h2>Fibre per day</h2>
      <div class="legend"><span><span class="dot" style="background:var(--fiber)"></span> Fibre</span><span><i></i>Target</span></div>
      ${barChart({ id: 'ch-fiber', data, value: (d) => d.fiber, target: (d) => d.target.fiber, color: 'var(--fiber)', unit: 'g' })}
    </section>

    <section class="card">
      <h2>Days</h2>
      ${logged.length ? logged.map((d) => {
        const pOk = d.protein >= d.target.protein * 0.95;
        const fOk = d.fiber >= d.target.fiber * 0.95;
        const kOk = Math.abs(d.kcal - d.target.kcal) <= d.target.kcal * 0.1;
        return `<button class="dayrow" data-day="${d.key}">
          <div class="d">${esc(prettyDay(d.key))}<small>${d.count} entr${d.count === 1 ? 'y' : 'ies'}</small></div>
          <div class="v num">${fmt(d.kcal)} kcal <span class="badge ${kOk ? 'ok' : 'no'}">${kOk ? '✓' : d.kcal > d.target.kcal ? '↑' : '↓'}</span><br>
          ${fmt(d.protein)} g protein <span class="badge ${pOk ? 'ok' : 'no'}">${pOk ? '✓' : '↓'}</span><br>
          ${fmt(d.fiber)} g fibre <span class="badge ${fOk ? 'ok' : 'no'}">${fOk ? '✓' : '↓'}</span></div>
        </button>`;
      }).join('') : '<div class="empty">No days logged in this period.</div>'}
      <p class="hint">✓ = on target (calories within ±10%, protein and fibre at least 95%). Tap a day to see or edit it.</p>
    </section>`;

  $$('[data-range]').forEach((b) => b.onclick = () => { ui.range = +b.dataset.range; render(); });
  $$('[data-day]').forEach((b) => b.onclick = () => { ui.day = b.dataset.day; switchTab('today'); });
  wireChart('ch-kcal', data, (d) => d.kcal, 'kcal', (d) => d.target.kcal);
  wireChart('ch-protein', data, (d) => d.protein, 'g', (d) => d.target.protein);
  wireChart('ch-fiber', data, (d) => d.fiber, 'g', (d) => d.target.fiber);
}

// ---------- Weight ----------
const fmtKg = (kg) => (Math.round(kg * 10) / 10).toFixed(1);
const signed = (x, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x).toFixed(d)}`;
const longDate = (k) => store.parseKey(k).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function weightChart({ id, weights, goal, from, today }) {
  const W = 340, H = 180, L = 34, R = 8, T = 12, B = 22;
  const iw = W - L - R, ih = H - T - B;
  const pts = weights.filter((w) => w.date >= from);
  const x0 = store.parseKey(from).getTime(), x1 = Math.max(store.parseKey(today).getTime(), x0 + 86400000);
  const x = (k) => L + ((store.parseKey(k).getTime() - x0) / (x1 - x0)) * iw;
  const vals = pts.map((p) => p.kg).concat(goal?.kg ? [goal.kg] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(0.5, (hi - lo) * 0.15);
  lo = Math.floor(lo - pad); hi = Math.ceil(hi + pad);
  const step = [0.5, 1, 2, 5, 10, 20].find((s) => (hi - lo) / s <= 5) || 20;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const y = (v) => T + ih - ((v - lo) / (hi - lo)) * ih;
  const ticks = []; for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(1));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ');
  const span = (x1 - x0) / 86400000;
  const labels = [0, 0.5, 1].map((f) => {
    const d = new Date(x0 + f * (x1 - x0));
    return `<text x="${L + f * iw}" y="${H - 6}" text-anchor="${f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}">${d.toLocaleDateString('en-GB', span > 300 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })}</text>`;
  }).join('');
  return `
    <div class="chart" id="${id}">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight over time${goal?.kg ? ` with goal ${goal.kg} kg` : ''}">
        <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}</g>
        <g class="axis">${ticks.map((v) => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}${labels}</g>
        ${goal?.kg ? `<line class="target" x1="${L}" x2="${W - R}" y1="${y(goal.kg)}" y2="${y(goal.kg)}"/>` : ''}
        <path d="${line}" fill="none" stroke="var(--weight)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <g>${pts.map((p, i) => `<circle data-i="${i}" cx="${x(p.date)}" cy="${y(p.kg)}" r="${pts.length > 40 ? 2.5 : 4}" fill="var(--weight)" stroke="var(--card)" stroke-width="2"/>`).join('')}</g>
        <rect class="wt-hit" x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent"/>
      </svg>
    </div>`;
}

function wireWeightChart(id, weights, from) {
  const el = document.getElementById(id);
  if (!el) return;
  const svg = $('svg', el);
  const pts = weights.filter((w) => w.date >= from);
  const circles = $$('circle', svg);
  let tip = null;
  const show = (clientX) => {
    if (!pts.length) return;
    const box = svg.getBoundingClientRect();
    let best = 0, bestD = Infinity;
    circles.forEach((c, i) => { const d = Math.abs(c.getBoundingClientRect().left + c.getBoundingClientRect().width / 2 - clientX); if (d < bestD) { bestD = d; best = i; } });
    const c = circles[best].getBoundingClientRect();
    tip ||= Object.assign(document.createElement('div'), { className: 'tip' });
    if (!tip.isConnected) el.appendChild(tip);
    tip.textContent = `${store.parseKey(pts[best].date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}: ${fmtKg(pts[best].kg)} kg`;
    const half = tip.offsetWidth / 2 + 2;
    tip.style.left = `${Math.min(Math.max(c.left - box.left + c.width / 2, half), box.width - half)}px`;
    tip.style.top = `${Math.max(24, c.top - box.top)}px`;
    circles.forEach((x, i) => x.setAttribute('r', i === best ? 6 : (pts.length > 40 ? 2.5 : 4)));
  };
  const hit = $('.wt-hit', svg);
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('click', (e) => show(e.clientX));
}

function renderWeight() {
  const st = store.getState();
  const today = store.today();
  const weights = wt.sortedWeights(st.weights);
  const last = weights[weights.length - 1];
  const p = wt.plan({ profile: st.profile, goal: st.goal, weights, today });
  const curTarget = store.targetFor(today);
  const observed = wt.observedMaintenance({ weights, days: historyData(28), today });
  const goal = st.goal;
  const range = ui.weightRange;
  // Start the chart at the first weigh-in when that's later than the range start.
  const rangeStart = range ? store.addDays(today, -range) : (weights[0]?.date || today);
  const from = weights[0] && weights[0].date > rangeStart ? weights[0].date : rangeStart;

  let goalCard = '';
  if (p.needs === 'weight' || p.needs === 'profile' || p.needs === 'goal') {
    goalCard = `
      <section class="card">
        <h2>Goal</h2>
        <p class="note">Set a goal weight and a date. Bite works out how many calories a day get you there, and you can use that as your calorie target.</p>
        <button class="btn block" id="goal-edit">Set goal</button>
      </section>`;
  } else {
    const start = goal.startKg ?? p.kg;
    const total = goal.kg - start;
    const done = total ? Math.min(1, Math.max(0, (p.kg - start) / total)) : 1;
    const trendLine = p.trendPerWeek == null
      ? 'Weigh in a few times a week. After about a week, Bite shows your real trend here.'
      : p.reached ? ''
      : p.wrongWay ? `Your trend is ${signed(p.trendPerWeek, 2)} kg/week, away from your goal.`
      : p.projected ? `Your trend: ${signed(p.trendPerWeek, 2)} kg/week. At this pace you reach ${fmtKg(goal.kg)} kg around ${p.projected}${p.onTrack ? ', on track ✓' : ', later than planned'}.`
      : `Your trend: ${signed(p.trendPerWeek, 2)} kg/week (about stable).`;
    const diff = p.kcal - curTarget.kcal;
    goalCard = `
      <section class="card">
        <h2>Goal</h2>
        <div class="meter-head"><span class="meter-label">${fmtKg(goal.kg)} kg by ${longDate(goal.date)}</span></div>
        <div class="bar"><span style="width:${done * 100}%;background:var(--weight)"></span></div>
        <div class="meter-foot"><span class="status">${p.reached ? '✓ Goal reached!' : `${fmtKg(Math.abs(p.toGo))} kg to ${p.toGo < 0 ? 'lose' : 'gain'} · ${Math.max(0, Math.round(p.weeksLeft))} weeks left`}</span><span class="num">${Math.round(done * 100)}%</span></div>
        ${p.reached ? '' : `<p class="hint">Needed pace: ${signed(p.ratePerWeek, 2)} kg/week.</p>`}

        <div class="kcalbox">
          <small>${p.reached ? 'To stay at this weight, eat about' : 'To get there on time, eat about'}</small>
          <b class="num">${fmt(p.kcal)} kcal</b><small>a day</small>
          <p class="hint" style="margin-top:6px">Maintenance ≈ ${fmt(p.tdee)} kcal${p.reached ? '' : ` ${p.adjust < 0 ? '−' : '+'} ${fmt(Math.abs(p.kcal - p.tdee))} kcal ${p.adjust < 0 ? 'deficit' : 'surplus'}`}. Based on your weight, height, age and activity.</p>
        </div>
        ${p.warnings.map((w) => `<div class="warnbox">${esc(w)}</div>`).join('')}
        ${Math.abs(diff) >= 50
          ? `<button class="btn block" id="use-kcal">Use ${fmt(p.kcal)} kcal as my calorie target</button><p class="hint">Your current target is ${fmt(curTarget.kcal)} kcal. Protein and fibre targets stay the same.</p>`
          : '<p class="hint">✓ Your daily calorie target matches this plan.</p>'}
        ${trendLine ? `<p class="note" style="margin:12px 0 0">${esc(trendLine)}</p>` : ''}
        ${observed ? `<p class="hint">From your food log and weight trend, your real maintenance looks closer to ${fmt(observed)} kcal. That's only reliable if you log everything you eat.</p>` : ''}
        <p class="hint">Protein to keep muscle${p.toGo < 0 ? ' while losing weight' : ''}: about ${Math.round(p.kg * 1.6)}–${Math.round(p.kg * 2.2)} g a day. Your target: ${curTarget.protein} g.</p>
        <button class="btn ghost block" id="goal-edit" style="margin-top:10px">Edit goal & details</button>
      </section>`;
  }

  const recent = [...weights].reverse().slice(0, 12);
  $('#view').innerHTML = `
    <header class="topbar"><div><h1>Weight</h1><div class="sub">Weigh-ins, goal and calories</div></div></header>

    <section class="card">
      <h2>Weigh in</h2>
      ${last ? `<div class="hero num"><b>${fmtKg(p.kg)}</b> kg <small>${weights.length > 1 ? '7-day average' : ''}</small></div>
        <p class="hint" style="margin:0 0 12px">Last: ${fmtKg(last.kg)} kg ${last.date === today ? 'today' : `on ${longDate(last.date)}`}${goal?.startKg != null ? ` · ${signed(p.kg - goal.startKg)} kg since you set your goal` : ''}</p>` : ''}
      <form id="weigh" class="weigh">
        <input class="input num" name="kg" type="text" inputmode="decimal" autocomplete="off" step="0.1" min="25" max="350" placeholder="${last ? fmtKg(last.kg) : 'kg'}" required aria-label="Weight in kg">
        <input class="input" name="date" type="date" value="${today}" max="${today}" aria-label="Date">
        <button class="btn">Save</button>
      </form>
      <p class="hint">For consistent numbers, weigh yourself in the morning before eating. Daily ups and downs of 0.5–1 kg are normal water, not fat.</p>
    </section>

    ${goalCard}

    ${weights.length ? `
    <section class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:8px">
        <h2 style="margin:0">Weight over time</h2>
        <div class="seg">${[[30, '30d'], [90, '90d'], [365, '1y'], [0, 'All']].map(([r, l]) => `<button class="${r === range ? 'on' : ''}" data-wrange="${r}">${l}</button>`).join('')}</div>
      </div>
      ${goal?.kg ? '<div class="legend"><span><span class="dot" style="background:var(--weight)"></span> Weight</span><span><i></i>Goal</span></div>' : ''}
      ${weights.some((w) => w.date >= from) ? weightChart({ id: 'ch-weight', weights, goal, from, today }) : '<div class="empty">No weigh-ins in this period.</div>'}
    </section>

    <section class="card">
      <h2>Weigh-ins</h2>
      ${recent.map((w, i) => {
        const prev = recent[i + 1];
        return `<button class="dayrow" data-wdate="${w.date}">
          <div class="d">${esc(prettyDay(w.date))}</div>
          <div class="v num"><b>${fmtKg(w.kg)} kg</b>${prev ? `<br><small>${signed(w.kg - prev.kg)} kg</small>` : ''}</div>
        </button>`;
      }).join('')}
      <p class="hint">Tap a weigh-in to change or delete it.</p>
    </section>` : ''}`;

  $('#weigh').onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const kg = parseFloat(String(v.kg).replace(',', '.'));
    if (!(kg > 25 && kg < 350)) { toast('Enter your weight in kg.'); return; }
    store.addWeight(v.date || today, Math.round(kg * 10) / 10);
    if (!store.getState().goal) toast('Saved. Now set a goal to get a calorie plan.');
    else toast(`Saved ${fmtKg(kg)} kg`);
    render();
  };
  $$('#goal-edit').forEach((b) => b.onclick = openGoalSheet);
  const use = $('#use-kcal');
  if (use) use.onclick = () => { store.setCalorieTarget(p.kcal); toast(`Calorie target set to ${fmt(p.kcal)} kcal`); render(); };
  $$('[data-wrange]').forEach((b) => b.onclick = () => { ui.weightRange = +b.dataset.wrange; render(); });
  $$('[data-wdate]').forEach((b) => b.onclick = () => openWeighIn(b.dataset.wdate));
  wireWeightChart('ch-weight', weights, from);
}

function openWeighIn(date) {
  const w = store.getState().weights.find((x) => x.date === date);
  if (!w) return;
  openSheet(`
    <h2>${esc(prettyDay(date))}</h2>
    <form id="wedit">
      <label class="field"><span>Weight (kg)</span><input class="input num" name="kg" type="text" inputmode="decimal" autocomplete="off" step="0.1" min="25" max="350" value="${fmtKg(w.kg)}" required></label>
      <div class="actions">
        <button type="button" class="btn danger" id="wdel">Delete</button>
        <button class="btn">Save</button>
      </div>
    </form>`);
  $('#wedit').onsubmit = (e) => {
    e.preventDefault();
    const kg = parseFloat(String(new FormData(e.target).get('kg')).replace(',', '.'));
    if (!(kg > 25 && kg < 350)) return;
    store.addWeight(date, Math.round(kg * 10) / 10);
    closeSheet(); render();
  };
  $('#wdel').onclick = () => { if (confirm('Delete this weigh-in?')) { store.deleteWeight(date); closeSheet(); render(); } };
}

function openGoalSheet() {
  const st = store.getState();
  const pr = st.profile || {};
  const g = st.goal || {};
  const cur = wt.currentWeight(st.weights);
  const today = store.today();
  const defDate = store.addDays(today, 84);
  openSheet(`
    <h2>Goal & details</h2>
    <p class="note">Your details are used only on this phone, to estimate how many calories you burn.</p>
    <form id="goalf">
      ${cur == null ? `<label class="field"><span>Current weight (kg)</span><input class="input num" name="now" type="text" inputmode="decimal" autocomplete="off" step="0.1" min="25" max="350" required></label>` : ''}
      <div class="grid2">
        <label class="field"><span>Goal weight (kg)</span><input class="input num" name="kg" type="text" inputmode="decimal" autocomplete="off" step="0.1" min="25" max="350" value="${g.kg ?? ''}" required></label>
        <label class="field"><span>Reach it by</span><input class="input" name="date" type="date" min="${store.addDays(today, 7)}" value="${g.date || defDate}" required></label>
      </div>
      <div class="grid3">
        <label class="field"><span>Sex</span><select class="input" name="sex" required>
          <option value="" ${!pr.sex ? 'selected' : ''} disabled>Choose</option>
          <option value="female" ${pr.sex === 'female' ? 'selected' : ''}>Female</option>
          <option value="male" ${pr.sex === 'male' ? 'selected' : ''}>Male</option></select></label>
        <label class="field"><span>Year of birth</span><input class="input num" name="birthYear" type="number" inputmode="numeric" min="1920" max="${Number(today.slice(0, 4)) - 14}" value="${pr.birthYear ?? ''}" required></label>
        <label class="field"><span>Height (cm)</span><input class="input num" name="heightCm" type="number" inputmode="numeric" min="120" max="230" value="${pr.heightCm ?? ''}" required></label>
      </div>
      <label class="field"><span>How active are you?</span><select class="input" name="activity">
        ${wt.ACTIVITY.map((a) => `<option value="${a.value}" ${(pr.activity ?? 1.375) === a.value ? 'selected' : ''}>${a.label} (${a.hint})</option>`).join('')}
      </select></label>
      <div class="actions">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button class="btn">Save goal</button>
      </div>
    </form>`);
  $('#goalf').onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    if (v.now) store.addWeight(today, Math.round(num(v.now) * 10) / 10);
    store.setProfile({ sex: v.sex, birthYear: Math.round(num(v.birthYear)), heightCm: Math.round(num(v.heightCm)), activity: num(v.activity) });
    const kg = Math.round(num(v.kg) * 10) / 10;
    const now = wt.currentWeight(store.getState().weights);
    // Progress is measured from where you were when the goal weight was set.
    const keepStart = g.kg === kg && g.startKg != null;
    store.setGoal({ kg, date: v.date, startKg: keepStart ? g.startKg : Math.round(now * 10) / 10, startDate: keepStart ? g.startDate : today });
    closeSheet();
    toast('Goal saved');
    render();
  };
}

// ---------- Settings ----------
function renderSettings() {
  const st = store.getState();
  const tg = store.targetFor(store.today());
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  $('#view').innerHTML = `
    <header class="topbar"><div><h1>Settings</h1><div class="sub">Targets, AI, your foods and data</div></div></header>

    <section class="card">
      <h2>Daily targets</h2>
      <form id="targets">
        <div class="grid3">
          <label class="field"><span>Calories (kcal)</span><input class="input num" name="kcal" type="number" inputmode="numeric" min="800" max="6000" value="${tg.kcal}" required></label>
          <label class="field"><span>Protein (g)</span><input class="input num" name="protein" type="number" inputmode="numeric" min="20" max="400" value="${tg.protein}" required></label>
          <label class="field"><span>Fibre (g)</span><input class="input num" name="fiber" type="number" inputmode="numeric" min="5" max="100" value="${tg.fiber}" required></label>
        </div>
        <button class="btn block">Save targets</button>
        <p class="hint">Changes apply from today. Past days keep the targets they had, so your history stays fair. Most guidelines recommend about 30 g fibre a day for adults.</p>
      </form>
      <details style="margin-top:10px">
        <summary style="cursor:pointer;color:var(--text-2);font-size:14px">Not sure? Quick protein guide</summary>
        <label class="field" style="margin-top:10px"><span>Your weight (kg)</span><input class="input num" id="weight" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 75"></label>
        <p class="note" id="guide">A common range for active adults is 1.6–2.2 g protein per kg of body weight.</p>
      </details>
    </section>

    <section class="card">
      <h2>AI estimates (optional)</h2>
      <p class="note">The built-in estimator works offline and knows ~150 common foods and dishes. With your own Anthropic API key, Claude can also estimate typed meals and <b>photos of your food</b> (the 📷 Photo button on Today). Your key is stored only on this phone and sent only to Anthropic. A typed estimate costs a fraction of a cent, a photo about 1–2 cents.</p>
      <div class="switch"><span>Use AI for typed meals too</span><input type="checkbox" id="use-ai" ${st.settings.useAI ? 'checked' : ''} aria-label="Use AI for estimates"></div>
      <label class="field"><span>Anthropic API key</span><input class="input" id="api-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(st.settings.apiKey)}"></label>
      <p class="hint">Get a key at console.anthropic.com → API keys.</p>
    </section>

    <section class="card">
      <h2>My foods</h2>
      ${(st.saved || []).map((f) => `
        <div class="list-row">
          <div><b>${esc(f.name)}</b><small class="num">Saved meal · ${fmt(totals(f.items).kcal)} kcal · ${fmt(totals(f.items).protein)} g protein · ${fmt(totals(f.items).fiber)} g fibre</small></div>
          <button class="btn small danger" data-delfav="${f.id}">Delete</button>
        </div>`).join('')}
      ${st.customFoods.length ? st.customFoods.map((f) => `
        <div class="list-row">
          <div><b>${esc(f.name)}</b><small class="num">${esc(f.portion)} · ${fmt(f.kcal)} kcal · ${fmt1(f.protein)} g protein · ${fmt1(f.fiber || 0)} g fibre</small></div>
          <button class="btn small danger" data-delfood="${esc(f.name)}">Delete</button>
        </div>`).join('') : ((st.saved || []).length ? '' : '<p class="note">Foods you save show up here and under <b>Saved</b> on Today, e.g. your coffee or favourite protein bar.</p>')}
      <button class="btn ghost block" id="add-food" style="margin-top:8px">+ Add a food</button>
    </section>

    <section class="card">
      <h2>Your data</h2>
      <p class="note">Everything is saved on this device. Make a backup now and then, especially before changing phones.</p>
      <div class="grid2">
        <button class="btn ghost" id="export">Export backup</button>
        <button class="btn ghost" id="import">Import backup</button>
      </div>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
      <button class="btn danger block" id="reset" style="margin-top:8px">Erase all data</button>
    </section>

    ${standalone ? '' : `
    <section class="card">
      <h2>Install on your iPhone</h2>
      <ol class="steps">
        <li>Open this page in <b>Safari</b>.</li>
        <li>Tap the <b>Share</b> button (square with arrow).</li>
        <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      </ol>
      <p class="hint">Bite then opens full-screen like a normal app and works offline.</p>
    </section>`}

    <p class="hint" style="text-align:center">Estimates are approximate: portions are guessed from your description. Good for trends, not lab precision.</p>
    <p class="hint" style="text-align:center">Version ${APP_VERSION}</p>`;

  $('#targets').onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    store.setTargets(Math.round(+v.kcal), Math.round(+v.protein), Math.round(+v.fiber));
    toast('Targets saved');
  };
  $('#weight').oninput = (e) => {
    const w = +e.target.value;
    $('#guide').textContent = w > 20
      ? `At ${w} kg: about ${Math.round(w * 1.6)}–${Math.round(w * 2.2)} g protein a day (1.6–2.2 g/kg). The lower end is plenty for most people.`
      : 'A common range for active adults is 1.6–2.2 g protein per kg of body weight.';
  };
  $('#use-ai').onchange = (e) => {
    if (e.target.checked && !$('#api-key').value.trim()) { toast('Add your API key first.'); e.target.checked = false; return; }
    store.setSettings({ useAI: e.target.checked });
  };
  $('#api-key').onchange = (e) => {
    const key = e.target.value.trim();
    store.setSettings({ apiKey: key, useAI: !!key });
    $('#use-ai').checked = store.getState().settings.useAI;
    toast(key ? 'API key saved on this device' : 'API key removed');
  };
  $$('[data-delfood]').forEach((b) => b.onclick = () => { if (confirm(`Delete “${b.dataset.delfood}”?`)) { store.deleteCustomFood(b.dataset.delfood); render(); } });
  $$('[data-delfav]').forEach((b) => b.onclick = () => { if (confirm('Delete this saved food?')) { store.deleteFavourite(b.dataset.delfav); render(); } });
  $('#add-food').onclick = () => openCustomFoodForm('');
  $('#export').onclick = exportBackup;
  $('#import').onclick = () => $('#import-file').click();
  $('#import-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      store.importData(await file.text());
      toast('Backup restored');
      render();
    } catch (err) { toast(err.message || 'Could not read that file.'); }
  };
  $('#reset').onclick = () => {
    if (confirm('Erase all your logs, targets and foods? This cannot be undone.') && confirm('Are you sure?')) {
      store.resetAll(); ui.day = store.today(); render(); welcome();
    }
  };
}

async function exportBackup() {
  const name = `bite-backup-${store.today()}.json`;
  const blob = new Blob([store.exportData()], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Bite backup' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Welcome ----------
function welcome() {
  openSheet(`
    <h2>Welcome to Bite</h2>
    <p class="note">Just describe what you eat, like <i>“small bowl of greek yoghurt with 1 banana and a teaspoon of peanut butter”</i>. Bite estimates the calories, protein and fibre, tracks them against your targets, and suggests what to eat next.</p>
    <form id="wf">
      <div class="grid3">
        <label class="field"><span>Daily calories (kcal)</span><input class="input num" name="kcal" type="number" inputmode="numeric" min="800" max="6000" value="2000" required></label>
        <label class="field"><span>Daily protein (g)</span><input class="input num" name="protein" type="number" inputmode="numeric" min="20" max="400" value="120" required></label>
        <label class="field"><span>Daily fibre (g)</span><input class="input num" name="fiber" type="number" inputmode="numeric" min="5" max="100" value="30" required></label>
      </div>
      <p class="hint" style="margin:-4px 0 14px">You can change these any time in Settings.</p>
      <button class="btn block">Let's go</button>
    </form>`);
  $('#wf').onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    store.setTargets(Math.round(+v.kcal), Math.round(+v.protein), Math.round(+v.fiber));
    closeSheet(); render();
  };
}

// ---------- Routing ----------
function switchTab(tab) {
  ui.tab = tab;
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab !== 'today') ui.meal = null;
  render();
  window.scrollTo(0, 0);
}
function render() {
  if (ui.tab === 'today') renderToday();
  else if (ui.tab === 'weight') renderWeight();
  else if (ui.tab === 'history') renderHistory();
  else renderSettings();
}
$$('.tabbar button').forEach((b) => b.onclick = () => {
  if (b.dataset.tab === 'today' && ui.tab === 'today') ui.day = store.today();
  switchTab(b.dataset.tab);
});

// Roll over to the new day if the app stays open past midnight.
let lastToday = store.today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && store.today() !== lastToday) {
    if (ui.day === lastToday) ui.day = store.today();
    lastToday = store.today();
    render();
  }
});

render();
if (!store.getState().onboarded) welcome();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // When an update installs while the app is open, reload once to show it.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      // iPhone home-screen apps often resume instead of restarting, so check on resume too.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    })
    .catch(() => {});
}
navigator.storage?.persist?.().catch(() => {});

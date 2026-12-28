import { parseMeal, totals } from './parser.js';
import { SUGGESTIONS } from './foods.js';
import { estimateWithClaude, DEFAULT_MODEL } from './ai.js';
import { coach, mealSlot, summarize, insights } from './coach.js';
import * as store from './store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Shown in Settings so you can check which version the phone is running.
const APP_VERSION = '1.1 (fibre)';

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const ICON = {
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
};

const ui = { tab: 'today', day: store.today(), range: 7, draftText: '', meal: null };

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
        <div class="meal-title"><span>${MEAL_LABEL[m]}</span><span class="num" style="text-transform:none;letter-spacing:0">${fmt(gt.kcal)} kcal · ${fmt(gt.protein)} g protein · ${fmt(gt.fiber)} g fibre</span></div>
        ${list.map((e) => {
          const et = totals(e.items);
          return `<button class="entry" data-entry="${e.id}">
            <div class="txt"><span>${esc(e.text)}</span><small>${esc(e.time)}${e.source === 'ai' ? ' · AI estimate' : ''}</small></div>
            <div class="nums num"><b>${fmt(et.kcal)}</b> kcal<br>${fmt(et.protein)} g protein<br>${fmt(et.fiber)} g fibre</div>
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

    <section class="card">
      ${meter({ label: 'Calories', color: 'var(--kcal)', value: t.kcal, target: target.kcal, unit: 'kcal' })}
      ${meter({ label: 'Protein', color: 'var(--protein)', value: t.protein, target: target.protein, unit: 'g' })}
      ${meter({ label: 'Fibre', color: 'var(--fiber)', value: t.fiber, target: target.fiber, unit: 'g' })}
      <div class="macros two num">
        <div class="macro"><small>Carbs</small><b>${fmt(t.carbs)}</b> g</div>
        <div class="macro"><small>Fat</small><b>${fmt(t.fat)}</b> g</div>
      </div>
    </section>

    <section class="card log">
      <h2>What did you eat?</h2>
      <textarea id="food-text" rows="3" placeholder="e.g. small bowl of greek yoghurt with 1 banana and a teaspoon of peanut butter" enterkeyhint="done">${esc(ui.draftText)}</textarea>
      <div class="chips" role="radiogroup" aria-label="Meal">
        ${MEALS.map((m) => `<button class="chip ${m === meal ? 'on' : ''}" data-meal="${m}" role="radio" aria-checked="${m === meal}">${MEAL_LABEL[m].replace('Snacks', 'Snack')}</button>`).join('')}
      </div>
      <button class="btn block" id="estimate">${aiOn ? 'Estimate with AI' : 'Estimate nutrition'}</button>
      ${recent.length ? `<div class="chips scroll" aria-label="Recent">${recent.map((e) => `<button class="chip" data-recent="${esc(e.text)}">↻ ${esc(e.text)}</button>`).join('')}</div>` : ''}
    </section>

    <section class="card coach">
      <h2>${isToday ? 'Coach' : 'Summary'}</h2>
      <p class="headline">${esc(c.headline)}</p>
      ${c.tips.length ? `<ul>${c.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${c.ideas.length ? `
        <div class="ideas">
          ${c.ideas.map((s) => `
            <div class="idea">
              <div><b>${esc(s.name)}</b><small class="num">${fmt(s.kcal)} kcal · ${fmt(s.p)} g protein · ${fmt(s.fb)} g fibre</small></div>
              <button class="btn small ghost" data-idea="${esc(s.text)}" aria-label="Log ${esc(s.name)}">+ Log</button>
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
  $('#estimate').onclick = () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); toast('Describe what you ate first.'); return; }
    startReview(text, ui.meal || meal, !!aiOn);
  };
}

// ---------- Review / edit sheet ----------
let draft = null;

const NUTRI_FIELDS = [
  { key: 'kcal', label: 'kcal', decimals: false },
  { key: 'protein', label: 'Protein g', decimals: true },
  { key: 'fiber', label: 'Fibre g', decimals: true },
];

const totalBar = (t) => `<span>Total</span><span><b>${fmt(t.kcal)}</b> kcal · <b>${fmt(t.protein)}</b> g protein · <b>${fmt(t.fiber)}</b> g fibre</span>`;

async function startReview(text, meal, useAI) {
  const st = store.getState();
  if (useAI) {
    const btn = $('#estimate');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Estimating…'; }
    try {
      const items = await estimateWithClaude(text, st.settings.apiKey, st.settings.model || DEFAULT_MODEL);
      draft = { text, meal, items, unknown: [], source: 'ai', editing: null };
    } catch (err) {
      toast(`AI estimate failed: ${err.message} Using the built-in estimator.`, 4500);
      const r = parseMeal(text, st.customFoods);
      draft = { text, meal, items: r.items, unknown: r.unknown, source: 'local', editing: null };
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Estimate with AI'; }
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

function renderReview() {
  const d = draft;
  const t = totals(d.items);
  const st = store.getState();
  const canAI = !!st.settings.apiKey && d.source !== 'ai';
  openSheet(`
    <h2>${d.editing ? 'Edit entry' : 'Check & save'}</h2>
    <p class="said">“${esc(d.text)}”</p>

    ${d.unknown.length ? `
      <div class="warnbox">
        <b>Not recognised:</b> ${d.unknown.map((u) => `“${esc(u)}”`).join(', ')}
        <div class="chips">${d.unknown.map((u) => `<button class="chip" data-custom="${esc(u)}">+ Add “${esc(u)}” as my food</button>`).join('')}</div>
        <div class="hint" style="margin:0">Or add it below in other words${canAI ? ', or ask the AI' : ''}.</div>
      </div>` : ''}

    <div id="items">
      ${d.items.length ? d.items.map((it) => {
        const m = it.mult ?? 1;
        return `
        <div class="item" data-item="${it.id}">
          <div class="item-top">
            <div><b>${esc(it.name)}</b>${it.source === 'ai' ? '<span class="tag">AI</span>' : it.source === 'custom' ? '<span class="tag">My food</span>' : ''}${it.edited ? '<span class="tag">Edited</span>' : ''}
              <div class="portion">${esc(it.portion)}</div></div>
          </div>
          <div class="nutri">
            ${NUTRI_FIELDS.map((nf) => `
              <label><span>${nf.label}</span>
                <input class="input num" type="number" inputmode="decimal" min="0" step="any" data-field="${nf.key}"
                  value="${nf.decimals ? fmt1(it[nf.key] * m).replace(/,/g, '') : Math.round(it[nf.key] * m)}" aria-label="${nf.label} for ${esc(it.name)}">
              </label>`).join('')}
          </div>
          <div class="stepper">
            <button data-step="-1" aria-label="Smaller portion">−</button>
            <span class="mult num">${m === 1 ? 'as said' : '×' + m}</span>
            <button data-step="1" aria-label="Bigger portion">+</button>
            <button class="rm" data-remove aria-label="Remove ${esc(it.name)}">Remove</button>
          </div>
        </div>`;
      }).join('') : '<div class="empty">No foods found yet.</div>'}
    </div>

    <div class="row" style="flex-wrap:nowrap">
      <input class="input" id="more" placeholder="Add something else…" enterkeyhint="done">
      <button class="btn small ghost" id="more-add" style="min-height:44px">Add</button>
    </div>

    <div class="totalbar num" id="review-total">${totalBar(t)}</div>
    <div class="hint" style="margin:-4px 0 12px">Tap a number above to correct it. Carbs and fat follow the estimate.</div>

    <div class="chips" role="radiogroup" aria-label="Meal">
      ${MEALS.map((m) => `<button class="chip ${m === d.meal ? 'on' : ''}" data-rmeal="${m}">${MEAL_LABEL[m].replace('Snacks', 'Snack')}</button>`).join('')}
    </div>

    ${canAI ? '<button class="btn ghost block" id="ask-ai" style="margin-bottom:8px">Ask the AI to estimate instead</button>' : ''}
    <div class="actions">
      ${d.editing ? '<button class="btn danger" id="del">Delete</button>' : '<button class="btn ghost" data-close>Cancel</button>'}
      <button class="btn" id="save" ${d.items.length ? '' : 'disabled'}>${d.editing ? 'Save changes' : 'Save'}</button>
    </div>
  `);

  const body = $('#sheet-body');
  $$('[data-item]', body).forEach((row) => {
    const it = d.items.find((x) => x.id === row.dataset.item);
    $$('[data-step]', row).forEach((b) => b.onclick = () => {
      const steps = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
      const cur = steps.findIndex((s) => s >= (it.mult ?? 1));
      const next = steps[Math.min(steps.length - 1, Math.max(0, (cur < 0 ? 3 : cur) + +b.dataset.step))];
      it.mult = next;
      renderReview();
    });
    $('[data-remove]', row).onclick = () => { d.items = d.items.filter((x) => x !== it); renderReview(); };
    $$('[data-field]', row).forEach((inp) => inp.addEventListener('input', () => {
      const v = parseFloat(inp.value.replace(',', '.'));
      if (!Number.isFinite(v) || v < 0) return;
      // Store per "as said" portion so the +/− buttons keep scaling the corrected value.
      it[inp.dataset.field] = v / (it.mult ?? 1);
      it.edited = true;
      $('#review-total').innerHTML = totalBar(totals(d.items));
    }));
  });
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
    renderReview();
  };
  $('#more-add', body).onclick = addMore;
  more.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addMore(); } });
  const ask = $('#ask-ai', body);
  if (ask) ask.onclick = async () => {
    ask.disabled = true; ask.innerHTML = '<span class="spinner"></span> Asking…';
    try {
      d.items = await estimateWithClaude(d.text, st.settings.apiKey, st.settings.model || DEFAULT_MODEL);
      d.unknown = []; d.source = 'ai';
      renderReview();
    } catch (err) {
      toast(`AI estimate failed: ${err.message}`, 4500);
      ask.disabled = false; ask.textContent = 'Ask the AI to estimate instead';
    }
  };
  $('#save', body).onclick = () => {
    const items = d.items;
    if (d.editing) {
      store.updateEntry(d.editing.day, d.editing.id, { items, meal: d.meal, text: d.text, source: d.source });
      toast('Entry updated');
    } else {
      store.addEntry(ui.day, {
        id: uid(), time: ui.day === store.today() ? nowTime() : '12:00', meal: d.meal, text: d.text, items, source: d.source,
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
        <label class="field"><span>Calories (kcal)</span><input class="input" name="kcal" type="number" inputmode="decimal" min="0" step="any" required></label>
        <label class="field"><span>Protein (g)</span><input class="input" name="protein" type="number" inputmode="decimal" min="0" step="any" required></label>
        <label class="field"><span>Carbs (g)</span><input class="input" name="carbs" type="number" inputmode="decimal" min="0" step="any"></label>
        <label class="field"><span>Fat (g)</span><input class="input" name="fat" type="number" inputmode="decimal" min="0" step="any"></label>
        <label class="field"><span>Fibre (g)</span><input class="input" name="fiber" type="number" inputmode="decimal" min="0" step="any"></label>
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
      kcal: +v.kcal || 0, protein: +v.protein || 0, carbs: +v.carbs || 0, fat: +v.fat || 0, fiber: +v.fiber || 0,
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
        <label class="field" style="margin-top:10px"><span>Your weight (kg)</span><input class="input num" id="weight" type="number" inputmode="decimal" placeholder="e.g. 75"></label>
        <p class="note" id="guide">A common range for active adults is 1.6–2.2 g protein per kg of body weight.</p>
      </details>
    </section>

    <section class="card">
      <h2>AI estimates (optional)</h2>
      <p class="note">The built-in estimator works offline and knows ~150 common foods and dishes. For unusual meals, you can let Claude estimate instead, using your own Anthropic API key. Your key is stored only on this phone and sent only to Anthropic. Each estimate costs a fraction of a cent.</p>
      <div class="switch"><span>Use AI for estimates</span><input type="checkbox" id="use-ai" ${st.settings.useAI ? 'checked' : ''} aria-label="Use AI for estimates"></div>
      <label class="field"><span>Anthropic API key</span><input class="input" id="api-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(st.settings.apiKey)}"></label>
      <p class="hint">Get a key at console.anthropic.com → API keys.</p>
    </section>

    <section class="card">
      <h2>My foods</h2>
      ${st.customFoods.length ? st.customFoods.map((f) => `
        <div class="list-row">
          <div><b>${esc(f.name)}</b><small class="num">${esc(f.portion)} · ${fmt(f.kcal)} kcal · ${fmt1(f.protein)} g protein · ${fmt1(f.fiber || 0)} g fibre</small></div>
          <button class="btn small danger" data-delfood="${esc(f.name)}">Delete</button>
        </div>`).join('') : '<p class="note">Foods you add yourself show up here, e.g. your favourite protein bar.</p>'}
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

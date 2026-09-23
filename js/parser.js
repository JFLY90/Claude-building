// Turns free text like "small bowl of greek yoghurt with 1 banana and a teaspoon of
// peanut butter" into a list of foods with estimated portions and nutrition.
import { FOODS, UNIT_WORDS, GENERIC_UNITS, METRIC, SIZE_WORDS, NUMBER_WORDS } from './foods.js';

const SEPARATORS = new Set(['and', 'with', 'plus', 'on', 'in', 'en', 'met', 'op', 'then', 'also', 'topped', 'over', 'alongside', '&', '+', ',', ';', '.', 'of', 'or', 'w']);
const FILLER = new Set([
  'i', 'had', 'have', 'ate', 'eaten', 'eat', 'drank', 'drink', 'drunk', 'just', 'my', 'me', 'for', 'the', 'this', 'that',
  'morning', 'afternoon', 'evening', 'tonight', 'today', 'breakfast', 'lunch', 'dinner', 'supper', 'snack', 'snacks', 'brunch', 'dessert',
  'some', 'bit', 'about', 'around', 'approx', 'roughly', 'maybe', 'like', 'ish', 'fresh', 'homemade', 'home', 'made', 'plain', 'natural',
  'cooked', 'raw', 'grilled', 'baked', 'roasted', 'steamed', 'boiled', 'fried', 'pan', 'sauteed', 'stir', 'mixed', 'chopped', 'sliced', 'diced', 'cut',
  'frozen', 'hot', 'cold', 'warm', 'iced', 'organic', 'leftover', 'leftovers', 'store', 'bought', 'bit', 'lot', 'lots', 'a', 'an', 'x', 'to', 'at', 'from',
  'was', 'were', 'is', 'it', 'its', 'we', 'our', 'got', 'also', 'too', 'as', 'well', 'into', 'up', 'out', 'more', 'extra', 'slightly', 'very', 'quite', 'pretty',
  'ik', 'heb', 'gegeten', 'gedronken', 'een', 'de', 'het', 'wat', 'beetje', 'van', 'voor', 'ontbijt', 'middag', 'avondeten', 'tussendoor', 'toppings', 'topping',
  'thing', 'things', 'stuff', 'salt', 'pepper', 'unsweetened', 'sweetened', 'salted', 'unsalted', 'lightly', 'toasted', 'crispy', 'spicy', 'mild', 'mini', 'no', 'without', 'sugar free', 'diet',
]);

// Words that are aliases only inside longer phrases ("salt and pepper", "hot dog").
const NOT_FOOD_ALONE = new Set(['pepper', 'salt', 'hot', 'jus']);

const normalize = (s) => s
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/½/g, ' 1/2 ').replace(/¼/g, ' 1/4 ').replace(/¾/g, ' 3/4 ').replace(/⅓/g, ' 1/3 ')
  .replace(/[’'`]/g, '')
  .replace(/(\d)\s*x\b/g, '$1 x ').replace(/\bx\s*(\d)/g, 'x $1')
  .replace(/(\d)([a-z])/g, '$1 $2')
  .replace(/([,;&+()])/g, ' $1 ')
  .replace(/[-–—_/](?!\d)/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const singular = (w) => {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ches|shes|sses|xes|oes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
};

function tokenize(text) {
  const out = [];
  const re = /\d+(?:[.,]\d+)?(?:\/\d+)?%?|[a-z0-9%]+|[,;&+().]/g;
  let m;
  while ((m = re.exec(text))) out.push(m[0]);
  return out;
}

let index = null;
let customKey = '';
function buildIndex(customFoods) {
  const key = JSON.stringify(customFoods || []);
  if (index && key === customKey) return index;
  const map = new Map();
  let maxLen = 1;
  const add = (alias, food) => {
    const toks = tokenize(normalize(alias));
    if (!toks.length) return;
    const k = toks.join(' ');
    const ks = [...toks.slice(0, -1), singular(toks[toks.length - 1])].join(' ');
    if (!map.has(k) || food.custom) map.set(k, food);
    if (!map.has(ks) || food.custom) map.set(ks, food);
    maxLen = Math.max(maxLen, toks.length);
  };
  for (const food of FOODS) {
    add(food.name, food);
    for (const a of food.aliases) add(a, food);
  }
  for (const c of customFoods || []) {
    const food = customToFood(c);
    add(c.name, food);
  }
  index = { map, maxLen };
  customKey = key;
  return index;
}

// Custom foods are stored per portion; model them as "100 g = one portion".
export function customToFood(c) {
  return {
    name: c.name, custom: true, portion: c.portion,
    n: [c.kcal, c.protein, c.carbs || 0, c.fat || 0, c.fiber || 0],
    u: { piece: 100, serving: 100, portion: 100 }, d: 'piece',
  };
}

function parseNumber(tok) {
  if (/^\d+\/\d+$/.test(tok)) { const [a, b] = tok.split('/').map(Number); return b ? a / b : null; }
  if (/^\d+(?:[.,]\d+)?$/.test(tok)) return parseFloat(tok.replace(',', '.'));
  return null;
}

function lookup(tokens, i, idx) {
  for (let len = Math.min(idx.maxLen, tokens.length - i); len >= 1; len--) {
    const slice = tokens.slice(i, i + len);
    const exact = slice.join(' ');
    let food = idx.map.get(exact);
    if (!food) food = idx.map.get([...slice.slice(0, -1), singular(slice[len - 1])].join(' '));
    if (food && !(len === 1 && NOT_FOOD_ALONE.has(exact))) return { food, len, last: singular(slice[len - 1]) };
  }
  return null;
}

// Read quantity/unit/size words that sit in front of a food.
function readPortion(words) {
  let start = 0;
  for (let i = words.length - 1; i >= 0; i--) {
    if (SEPARATORS.has(words[i]) && words[i] !== 'of') { start = i + 1; break; }
  }
  const ws = words.slice(start);
  let qty = null, unit = null, unitRaw = null, size = 1, sizeWord = null;
  const used = new Set();
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const num = parseNumber(w);
    if (num !== null) {
      const next = parseNumber(ws[i + 1] || '');
      if (next !== null && /\//.test(ws[i + 1])) { qty = (qty ?? 1) * (num + next); i++; }
      else if (next !== null && next > num) { qty = (num + next) / 2; i++; } // "2-3" → 2.5
      else if ((ws[i + 1] === 'to' || ws[i + 1] === 'or') && parseNumber(ws[i + 2] || '') !== null) { qty = (num + parseNumber(ws[i + 2])) / 2; i += 2; }
      else qty = (qty ?? 1) * num;
      used.add(w);
      continue;
    }
    if (w === 'extra' && ws[i + 1] === 'large') { size *= SIZE_WORDS['extra large']; sizeWord = 'extra large'; i++; continue; }
    if (w in NUMBER_WORDS) { qty = (qty ?? 1) * NUMBER_WORDS[w]; continue; }
    if (w in UNIT_WORDS && !METRIC[UNIT_WORDS[w]]) { unit = UNIT_WORDS[w]; unitRaw = w; continue; }
    if (w in SIZE_WORDS) { size *= SIZE_WORDS[w]; sizeWord = w; continue; }
  }
  return { qty, unit, unitRaw, size, sizeWord };
}

function gramsFor(food, unit, unitRaw) {
  if (unitRaw && food.u[unitRaw]) return food.u[unitRaw];
  if (food.u[unit]) return food.u[unit];
  // Sensible cross-unit fallbacks.
  if (unit === 'mug' && food.u.cup) return food.u.cup * 1.25;
  if (unit === 'bowl' && food.u.serving) return Math.max(food.u.serving, GENERIC_UNITS.bowl * 0.8);
  if ((unit === 'plate' || unit === 'serving') && food.u[food.d]) return food.u[food.d] * (unit === 'plate' ? 1.5 : 1);
  return GENERIC_UNITS[unit] ?? food.u[food.d] ?? 100;
}

const round = (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; };

export function nutritionFor(food, grams) {
  const [k, p, c, f, fb] = food.n;
  const r = grams / 100;
  return { kcal: round(k * r), protein: round(p * r, 1), carbs: round(c * r, 1), fat: round(f * r, 1), fiber: round(fb * r, 1) };
}

function unitLabel(unit, qty) {
  const plural = { tsp: 'tsp', tbsp: 'tbsp', glass: 'glasses', box: 'boxes', dash: 'dashes', squeeze: 'squeezes', pinch: 'pinches', bunch: 'bunches', serving: 'servings' };
  const names = { tsp: 'tsp', tbsp: 'tbsp', piece: 'piece', serving: 'serving' };
  const n = names[unit] || unit;
  return qty > 1 ? (plural[unit] || n + 's') : n;
}

function describe({ qty, unit, size, sizeWord, sizeIsUnit, grams, food, metric, viaAlias }) {
  const q = qty ?? 1;
  const qs = q === 0.5 ? '½' : q === 0.25 ? '¼' : q === 1.5 ? '1½' : String(round(q, 2));
  if (food.custom && !metric) return `${qs} × ${food.portion || 'portion'}`;
  if (metric) return `${round(grams)} ${metric === 'ml' || metric === 'l' || metric === 'cl' || metric === 'dl' ? 'ml' : 'g'}`;
  const sz = sizeWord && (size !== 1 || sizeIsUnit) ? sizeWord + ' ' : '';
  const u = viaAlias || unit || food.d;
  const unitText = u === 'piece' && !sz ? '' : ' ' + unitLabel(u, q);
  const approx = food.custom ? '' : ` (≈${round(grams)} ${food.cat === 'drink' ? 'ml' : 'g'})`;
  return `${qs} ${sz}${unitText.trim()}`.replace(/\s+/g, ' ').trim() + approx;
}

export function parseMeal(text, customFoods = []) {
  const idx = buildIndex(customFoods);
  const tokens = tokenize(normalize(text));
  const consumed = new Array(tokens.length).fill(false);
  const items = [];
  let prevEnd = 0;

  for (let i = 0; i < tokens.length; i++) {
    const hit = lookup(tokens, i, idx);
    if (!hit) continue;
    const { food, len, last } = hit;
    const prefix = tokens.slice(prevEnd, i);
    let { qty, unit, unitRaw, size, sizeWord } = readPortion(prefix);
    let end = i + len;
    let metric = null;

    // Metric amount right before the food: "200 g chicken", "150ml milk".
    for (let j = i - 1; j >= Math.max(prevEnd, i - 3); j--) {
      if (METRIC[UNIT_WORDS[tokens[j]]] && parseNumber(tokens[j - 1] || '') !== null) {
        metric = UNIT_WORDS[tokens[j]]; qty = parseNumber(tokens[j - 1]); break;
      }
    }
    // Trailing amounts: "chicken 200g", "eggs x2", "coffee (2)".
    const t1 = tokens[end], t2 = tokens[end + 1], t3 = tokens[end + 2];
    if (!metric && parseNumber(t1 || '') !== null && METRIC[UNIT_WORDS[t2]]) { metric = UNIT_WORDS[t2]; qty = parseNumber(t1); end += 2; }
    else if (!metric && t1 === '(' && parseNumber(t2 || '') !== null && METRIC[UNIT_WORDS[t3]]) { metric = UNIT_WORDS[t3]; qty = parseNumber(t2); end += 3; if (tokens[end] === ')') end++; }
    else if (t1 === 'x' && parseNumber(t2 || '') !== null) { qty = parseNumber(t2); end += 2; }
    else if (t1 === '(' && parseNumber(t2 || '') !== null && t3 === ')') { qty = parseNumber(t2); end += 3; }

    let grams, viaAlias = null, sizeIsUnit = false;
    if (metric) {
      grams = qty * METRIC[metric];
    } else {
      let base;
      if (unit) base = gramsFor(food, unit, unitRaw);
      else if (food.u[last] && last !== food.d) { base = food.u[last]; viaAlias = last; } // "a stroopwafel", "a pint"
      else if (sizeWord && food.u[sizeWord]) { base = food.u[sizeWord]; size = 1; sizeIsUnit = true; } // "large egg"
      else base = food.u[food.d] ?? 100;
      grams = (qty ?? 1) * base * size;
    }

    for (let j = prevEnd; j < end; j++) consumed[j] = true;
    items.push({
      id: Math.random().toString(36).slice(2, 9),
      name: food.name,
      portion: describe({ qty, unit, size, sizeWord, sizeIsUnit, grams, food, metric, viaAlias }),
      grams: round(grams),
      mult: 1,
      source: food.custom ? 'custom' : 'db',
      ...nutritionFor(food, grams),
    });
    prevEnd = end;
    i = end - 1;
  }

  // Report words we couldn't place so the user can fix or add them.
  const unknown = [];
  let cur = [];
  const flush = () => { if (cur.length) unknown.push(cur.join(' ')); cur = []; };
  tokens.forEach((t, i) => {
    const ignorable = consumed[i] || SEPARATORS.has(t) || FILLER.has(t) || t in NUMBER_WORDS || t in UNIT_WORDS
      || t in SIZE_WORDS || parseNumber(t) !== null || /^[()]$/.test(t) || t.length < 2;
    if (ignorable) flush(); else cur.push(t);
  });
  flush();

  return { items, unknown };
}

export function totals(items) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  for (const it of items) {
    const m = it.mult ?? 1;
    t.kcal += it.kcal * m; t.protein += it.protein * m; t.carbs += it.carbs * m; t.fat += it.fat * m; t.fiber += it.fiber * m;
  }
  return { kcal: round(t.kcal), protein: round(t.protein, 1), carbs: round(t.carbs, 1), fat: round(t.fat, 1), fiber: round(t.fiber, 1) };
}

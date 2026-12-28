// All data lives on the device in localStorage.
const KEY = 'bite-log.v1';

const today = () => dateKey(new Date());
export function dateKey(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }

const blank = () => ({
  // Target history: each change applies from its date onward, so old days keep the target they had.
  targets: [],
  days: {}, // { 'YYYY-MM-DD': [entry] }
  customFoods: [],
  saved: [], // favourite meals: [{ id, name, text, items }]
  weights: [], // [{ date: 'YYYY-MM-DD', kg }]
  profile: null, // { sex, birthYear, heightCm, activity }
  goal: null, // { kg, date, startKg, startDate }
  settings: { apiKey: '', useAI: false, model: '' },
  onboarded: false,
});

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...blank(), ...JSON.parse(raw) };
  } catch {}
  return blank();
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('Save failed', e); }
}

export const getState = () => state;

export const DEFAULT_FIBER = 30;

export function targetFor(day) {
  const list = state.targets.filter((t) => t.from <= day).sort((a, b) => a.from.localeCompare(b.from));
  const t = list[list.length - 1] || state.targets.slice().sort((a, b) => a.from.localeCompare(b.from))[0] || { kcal: 2000, protein: 120 };
  // Targets saved before fibre tracking existed get the default fibre goal.
  return { ...t, fiber: t.fiber ?? DEFAULT_FIBER };
}

export function setTargets(kcal, protein, fiber) {
  const from = today();
  state.targets = state.targets.filter((t) => t.from !== from);
  state.targets.push({ from, kcal, protein, fiber });
  state.onboarded = true;
  save();
}

// Keep protein and fibre targets, change only calories (used by the weight goal).
export function setCalorieTarget(kcal) {
  const cur = targetFor(today());
  setTargets(kcal, cur.protein, cur.fiber);
}

export function addWeight(date, kg) {
  state.weights = state.weights.filter((w) => w.date !== date);
  state.weights.push({ date, kg });
  state.weights.sort((a, b) => a.date.localeCompare(b.date));
  save();
}
export function deleteWeight(date) { state.weights = state.weights.filter((w) => w.date !== date); save(); }
export function setProfile(profile) { state.profile = profile; save(); }
export function setGoal(goal) { state.goal = goal; save(); }

export const entriesFor = (day) => state.days[day] || [];

export function addEntry(day, entry) {
  (state.days[day] ||= []).push(entry);
  state.days[day].sort((a, b) => a.time.localeCompare(b.time));
  save();
}

export function updateEntry(day, id, patch) {
  const e = entriesFor(day).find((x) => x.id === id);
  if (e) Object.assign(e, patch);
  save();
}

export function deleteEntry(day, id) {
  state.days[day] = entriesFor(day).filter((x) => x.id !== id);
  if (!state.days[day].length) delete state.days[day];
  save();
}

export function saveCustomFood(food) {
  state.customFoods = state.customFoods.filter((f) => f.name.toLowerCase() !== food.name.toLowerCase());
  state.customFoods.push(food);
  save();
}
export function saveFavourite(fav) {
  state.saved = [fav, ...(state.saved || []).filter((f) => f.name.toLowerCase() !== fav.name.toLowerCase())];
  save();
}
export function deleteFavourite(id) { state.saved = (state.saved || []).filter((f) => f.id !== id); save(); }

export function deleteCustomFood(name) {
  state.customFoods = state.customFoods.filter((f) => f.name !== name);
  save();
}

export function setSettings(patch) { Object.assign(state.settings, patch); save(); }

// Backups never contain the API key: it's a secret and the file may be shared or synced.
export function exportData() {
  return JSON.stringify({ ...state, settings: { ...state.settings, apiKey: '', useAI: false } }, null, 2);
}
export function importData(json) {
  const data = JSON.parse(json);
  if (!data || typeof data !== 'object' || !data.days) throw new Error('This is not a Bite backup file.');
  // Keep the key already on this phone; backups don't carry one.
  const { apiKey, useAI } = state.settings;
  state = { ...blank(), ...data };
  state.settings = { ...blank().settings, ...data.settings, apiKey: apiKey || data.settings?.apiKey || '', useAI: apiKey ? useAI : !!data.settings?.useAI };
  save();
}
export function resetAll() { state = blank(); save(); }

export { today };

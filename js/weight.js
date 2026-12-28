// Weight goal maths: maintenance calories, the daily intake that reaches a goal by a date,
// and the actual trend from weigh-ins.

export const KCAL_PER_KG = 7700; // energy in ~1 kg of body fat

export const ACTIVITY = [
  { value: 1.2, label: 'Mostly sitting', hint: 'desk job, little exercise' },
  { value: 1.375, label: 'Lightly active', hint: 'walking, exercise 1–3×/week' },
  { value: 1.55, label: 'Active', hint: 'exercise 3–5×/week' },
  { value: 1.725, label: 'Very active', hint: 'hard exercise 6–7×/week' },
  { value: 1.9, label: 'Athlete', hint: 'physical job plus training' },
];

const DAY = 86400000;
const toDate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);

export function sortedWeights(weights) {
  return [...weights].sort((a, b) => a.date.localeCompare(b.date));
}

// Average of the weigh-ins in the last 7 days before the latest one: smooths out water swings.
export function currentWeight(weights) {
  const w = sortedWeights(weights);
  if (!w.length) return null;
  const last = w[w.length - 1];
  const recent = w.filter((x) => daysBetween(x.date, last.date) <= 6);
  return recent.reduce((s, x) => s + x.kg, 0) / recent.length;
}

export function maintenance(profile, kg, today) {
  if (!profile?.heightCm || !profile?.birthYear || !profile?.sex || !kg) return null;
  const age = Number(today.slice(0, 4)) - profile.birthYear;
  // Mifflin–St Jeor resting energy, times activity level.
  const bmr = 10 * kg + 6.25 * profile.heightCm - 5 * age + (profile.sex === 'male' ? 5 : -161);
  return { bmr, tdee: bmr * (profile.activity || 1.375) };
}

// Linear trend over the last `days` days. Returns kg per week, or null without enough data.
export function trend(weights, today, days = 28) {
  const w = sortedWeights(weights).filter((x) => daysBetween(x.date, today) <= days && daysBetween(x.date, today) >= 0);
  if (w.length < 3) return null;
  const span = daysBetween(w[0].date, w[w.length - 1].date);
  if (span < 7) return null;
  const xs = w.map((x) => daysBetween(w[0].date, x.date));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = w.reduce((a, b) => a + b.kg, 0) / w.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (w[i].kg - my); den += (x - mx) ** 2; });
  return den ? (num / den) * 7 : null;
}

const round10 = (x) => Math.round(x / 10) * 10;
const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const addDaysKey = (k, n) => { const d = toDate(k); d.setDate(d.getDate() + n); return d; };

// Everything the Weight screen needs to say about the goal.
export function plan({ profile, goal, weights, today }) {
  const kg = currentWeight(weights);
  if (kg == null) return { needs: 'weight' };
  const m = maintenance(profile, kg, today);
  if (!m) return { needs: 'profile', kg };
  const out = { kg, bmr: Math.round(m.bmr), tdee: round10(m.tdee), warnings: [] };

  const t = trend(weights, today);
  out.trendPerWeek = t;

  if (!goal?.kg || !goal?.date) return { ...out, needs: 'goal' };
  const days = Math.max(1, daysBetween(today, goal.date));
  const change = goal.kg - kg; // negative = lose
  out.toGo = change;
  out.daysLeft = days;
  out.weeksLeft = days / 7;
  out.ratePerWeek = (change / days) * 7;

  if (Math.abs(change) < 0.3) {
    out.reached = true;
    out.kcal = out.tdee;
    return out;
  }

  const floor = profile.sex === 'male' ? 1500 : 1200;
  const daily = (change * KCAL_PER_KG) / days; // negative = deficit
  out.adjust = Math.round(daily);
  out.kcal = round10(m.tdee + daily);

  if (change < 0) {
    const maxRate = kg * 0.01; // 1% of body weight per week is a common upper limit
    const lossPerWeek = -out.ratePerWeek;
    if (out.kcal < floor || lossPerWeek > maxRate) {
      out.aggressive = true;
      // Steady pace: about 0.75% of body weight a week, without eating below the floor.
      const steady = Math.min(kg * 0.0075, ((m.tdee - floor) * 7) / KCAL_PER_KG);
      out.kcal = Math.max(floor, round10(m.tdee - (steady * KCAL_PER_KG) / 7));
      out.suggestedDate = fmtDate(addDaysKey(today, Math.ceil((-change / Math.max(steady, 0.1)) * 7)));
      const why = lossPerWeek > maxRate
        ? `Losing ${lossPerWeek.toFixed(1)} kg a week is faster than is usually sustainable (about ${maxRate.toFixed(1)} kg/week at most for you).`
        : `Reaching it by then would mean eating below ${floor.toLocaleString('en-US')} kcal a day, which is too little to get enough nutrients.`;
      out.warnings.push(`${why} The advice is set to a steadier ${out.kcal.toLocaleString('en-US')} kcal, which gets you there around ${out.suggestedDate}. Consider moving your goal date.`);
    }
  } else if (out.ratePerWeek > 0.5) {
    out.warnings.push(`Gaining ${out.ratePerWeek.toFixed(1)} kg a week will add a fair amount of fat. Around 0.25–0.5 kg a week is a common lean-gain pace.`);
  }

  // Where the current trend leads.
  if (t != null && Math.abs(t) >= 0.05) {
    const towards = Math.sign(t) === Math.sign(change);
    if (towards) {
      const weeks = Math.abs(change / t);
      out.projected = fmtDate(addDaysKey(today, Math.ceil(weeks * 7)));
      out.onTrack = weeks * 7 <= days + 7;
    } else {
      out.wrongWay = true;
    }
  }
  return out;
}

// Estimate real maintenance from logged food and the weight trend (needs ~2 weeks of data).
export function observedMaintenance({ weights, days, today }) {
  const t = trend(weights, today, 21);
  if (t == null) return null;
  const logged = days.filter((d) => d.count > 0 && daysBetween(d.key, today) <= 21 && daysBetween(d.key, today) >= 1);
  if (logged.length < 10) return null;
  const avgIntake = logged.reduce((s, d) => s + d.kcal, 0) / logged.length;
  return round10(avgIntake - (t / 7) * KCAL_PER_KG);
}

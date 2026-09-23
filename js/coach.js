// Tips and "what to eat next" ideas based on what's left of today's targets.
import { SUGGESTIONS } from './foods.js';

export function mealSlot(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h < 10.5) return 'breakfast';
  if (h < 14.5) return 'lunch';
  if (h < 17) return 'snack';
  if (h < 21) return 'dinner';
  return 'snack';
}

const MEALS_LEFT = { breakfast: 3, lunch: 2, snack: 1.5, dinner: 1 };

export function coach({ totals: t, target, isToday, now = new Date(), entryCount }) {
  const remK = Math.round(target.kcal - t.kcal);
  const remP = Math.round(target.protein - t.protein);
  const tips = [];
  let ideas = [];
  let headline;

  if (!isToday) {
    const pk = t.kcal / target.kcal, pp = t.protein / target.protein;
    headline = entryCount === 0 ? 'Nothing logged this day.'
      : `${pp >= 0.95 ? 'Protein target hit' : `Protein ${Math.round(pp * 100)}% of target`} · calories ${Math.round(pk * 100)}% of target.`;
    return { headline, tips, ideas };
  }

  const slot = mealSlot(now);
  const hour = now.getHours() + now.getMinutes() / 60;
  // Share of the eating day (07:00–21:00) that has passed.
  const dayFrac = Math.min(1, Math.max(0, (hour - 7) / 14));

  if (entryCount === 0) {
    headline = `You have ${target.kcal} kcal and ${target.protein} g protein to work with today.`;
    tips.push(`Starting with ~${Math.round(target.protein / 4)} g protein at ${slot === 'breakfast' ? 'breakfast' : 'your next meal'} makes the protein target much easier.`);
  } else if (remK <= 0 && remP <= 0) {
    headline = remK < -target.kcal * 0.1
      ? `Protein done, and you're ${-remK} kcal over. No stress — tomorrow is a new day.`
      : 'Both targets reached today. Nice work!';
    if (remK < 0) tips.push('If you get hungry: water, tea, cucumber, or a few berries fill you up for very few calories.');
  } else if (remK <= 0) {
    headline = `Calories reached, but still ${remP} g protein short.`;
    tips.push('Pick something almost pure protein: a protein shake with water, skyr, egg whites, or a can of tuna.');
  } else if (remP <= 0) {
    headline = `Protein target hit! ${remK.toLocaleString('en-US')} kcal left.`;
    tips.push('Use the rest for vegetables, fruit and wholegrains to get your fiber in.');
  } else {
    headline = `${remK.toLocaleString('en-US')} kcal and ${remP} g protein left.`;
  }

  // Pace checks.
  if (entryCount > 0 && remP > 0 && hour >= 12 && t.protein < target.protein * dayFrac * 0.65) {
    const meals = MEALS_LEFT[slot] || 1;
    tips.push(`Protein is behind pace. Aim for about ${Math.round(remP / meals)} g at each remaining meal.`);
  }
  if (remK > 0 && hour < 17 && t.kcal > target.kcal * Math.max(dayFrac, 0.3) * 1.35) {
    tips.push('You have used a big share of your calories early. Plan a lighter, protein-rich dinner with lots of vegetables.');
  }
  if (hour >= 15 && t.fiber < 12 && entryCount > 0) {
    tips.push(`Only ${Math.round(t.fiber)} g fiber so far. Vegetables, fruit, beans or wholegrain bread will help (aim for 25–30 g a day).`);
  }
  if (entryCount > 0 && t.kcal > 0 && (t.protein * 4) / t.kcal < 0.15 && remP > 20) {
    tips.push('Your meals are low in protein for their calories. Swap part of the carbs for lean meat, fish, eggs, tofu or dairy.');
  }

  // Ideas that fit what's left.
  if (remP > 0 || remK > 150) {
    const budget = Math.max(remK, 0);
    const needRatio = remK > 0 ? Math.max(remP, 0) / remK : 1; // g protein per kcal still needed
    const pool = SUGGESTIONS.filter((s) => (remK <= 0 ? s.p / s.kcal >= 0.12 && s.kcal <= 200 : s.kcal <= budget + 60));
    const inSlot = pool.filter((s) => s.when.includes(slot));
    ideas = (inSlot.length >= 2 ? inSlot : pool)
      .map((s) => {
        const ratioGap = Math.abs(s.p / s.kcal - Math.min(needRatio, 0.2));
        // Prefer ideas that use a sensible share of the remaining budget.
        const share = budget ? s.kcal / budget : 0;
        const fit = slot === 'dinner' ? Math.abs(share - 0.8) : slot === 'snack' ? Math.abs(share - 0.25) : Math.abs(share - 0.45);
        return { ...s, score: ratioGap * 10 + fit };
      })
      .sort((a, b) => a.score - b.score)
      .slice(0, 3);
  }

  return { headline, tips: tips.slice(0, 3), ideas, slot };
}

// Numbers for the History view.
export function summarize(days) {
  const logged = days.filter((d) => d.count > 0);
  const avg = (f) => (logged.length ? logged.reduce((s, d) => s + f(d), 0) / logged.length : 0);
  const proteinHits = logged.filter((d) => d.protein >= d.target.protein * 0.95).length;
  const kcalOnTarget = logged.filter((d) => Math.abs(d.kcal - d.target.kcal) <= d.target.kcal * 0.1).length;
  return {
    logged: logged.length,
    avgKcal: Math.round(avg((d) => d.kcal)),
    avgProtein: Math.round(avg((d) => d.protein)),
    avgKcalTarget: Math.round(avg((d) => d.target.kcal)),
    avgProteinTarget: Math.round(avg((d) => d.target.protein)),
    proteinHits,
    kcalOnTarget,
  };
}

export function insights(s, total) {
  const out = [];
  if (!s.logged) return ['Log a few days to see your trends here.'];
  if (s.logged < total * 0.6) out.push(`You logged ${s.logged} of ${total} days. The more you log, the more useful these numbers get.`);
  const pr = s.avgProtein / s.avgProteinTarget;
  if (pr < 0.85) out.push(`On average you're about ${s.avgProteinTarget - s.avgProtein} g short on protein a day. One extra high-protein snack (skyr, quark, shake) would close most of that gap.`);
  else if (pr >= 0.95) out.push('Your protein is consistently on target. Keep going!');
  const kr = s.avgKcal / s.avgKcalTarget;
  if (kr > 1.1) out.push(`You average ${s.avgKcal - s.avgKcalTarget} kcal above your target. Watch the calorie-dense extras: oils, sauces, snacks and drinks.`);
  else if (kr < 0.85) out.push(`You average ${s.avgKcalTarget - s.avgKcal} kcal under your target. If that's not on purpose, add a snack.`);
  else out.push('Your average calories are close to target.');
  return out;
}

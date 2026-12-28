# Bite — food & protein tracker

Describe what you eat in plain words ("small bowl of greek yoghurt with 1 banana and a
teaspoon of peanut butter"). Bite estimates calories, protein, fibre, carbs and fat, tracks
them against your daily targets, suggests what to eat next, and shows your progress over time.

- **No weighing.** Portions like *small bowl*, *handful*, *2 slices*, *a teaspoon*, *200 g* are understood.
- **Targets** for calories, protein and fibre; change them any time (past days keep the target they had).
- **Correct the numbers**: after an estimate you can edit the calories, protein and fibre of each food before saving.
- **Weight**: log weigh-ins, set a goal weight and date, and get the daily calories that reach it (with a safety cap for too-fast goals). Shows your real trend and when you'll get there at this pace; one tap makes it your calorie target.
- **Photo estimates**: snap your plate and Claude estimates each food (needs your own Anthropic API key, about 1–2 cents a photo).
- **Coach** with tips and meal ideas that fit what's left of today.
- **Progress** view: 7/30/90-day charts vs. target, averages, hit rate, logging streak.
- **My foods** for things you eat often (e.g. your protein bar).
- **Optional AI estimates** with Claude using your own Anthropic API key.
- Works **offline**; all data stays on your phone (export/import backups in Settings).

It's a Progressive Web App: plain HTML/CSS/JS, no build step.

## Put it on your iPhone

1. Host the files with GitHub Pages: repository **Settings → Pages → Build and deployment →
   Source: Deploy from a branch**, pick the branch and `/ (root)`, then **Save**.
   After a minute the app is live at `https://<user>.github.io/<repo>/`.
2. Open that link in **Safari** on your iPhone.
3. Tap **Share → Add to Home Screen → Add**.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Files

| File | What it does |
|---|---|
| `js/foods.js` | Food database (~150 foods and dishes, per-100 g nutrition, portion sizes) and meal ideas |
| `js/parser.js` | Turns a description into foods + portions + nutrition |
| `js/coach.js` | Tips, "what to eat next" ideas, progress insights |
| `js/ai.js` | Optional Claude estimates from text or a photo (browser → Anthropic API with the user's key) |
| `js/weight.js` | Weight goal maths: maintenance calories (Mifflin–St Jeor × activity), goal intake, trend |
| `js/store.js` | Local storage: targets history, logs, custom foods, settings |
| `js/app.js` | UI: Today, Progress, Settings |
| `sw.js`, `manifest.webmanifest` | Offline support and home-screen install |

Nutrition values are rounded averages from common food tables. Estimates from descriptions are
approximate; they're meant for everyday tracking and trends.

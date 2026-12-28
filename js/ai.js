// Optional: estimate nutrition with Claude using the user's own Anthropic API key.
// The key is stored only on this device and sent only to api.anthropic.com.

export const DEFAULT_MODEL = 'claude-opus-5';

const ITEM = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'portion', 'grams', 'kcal', 'protein', 'carbs', 'fat', 'fiber'],
  properties: {
    name: { type: 'string', description: 'Short food name, e.g. "Greek yoghurt"' },
    portion: { type: 'string', description: 'The portion as understood, e.g. "small bowl (≈150 g)"' },
    grams: { type: 'number', description: 'Estimated weight in grams (or ml for drinks)' },
    kcal: { type: 'number' },
    protein: { type: 'number', description: 'grams' },
    carbs: { type: 'number', description: 'grams' },
    fat: { type: 'number', description: 'grams' },
    fiber: { type: 'number', description: 'grams' },
  },
};

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'items'],
  properties: {
    title: { type: 'string', description: 'Short description of the whole meal for the food log, e.g. "Chicken curry with rice and naan"' },
    items: { type: 'array', items: ITEM },
  },
};

const SYSTEM = `You are a nutrition estimator inside a food diary app. The user describes what they ate in everyday words, without weighing anything (e.g. "small bowl of greek yoghurt with 1 banana and a teaspoon of peanut butter"). The description may be in English or Dutch.

Split the description into separate foods and estimate each one's typical portion weight and its nutrition (kcal, protein, carbs, fat, fiber in grams), using standard nutrition tables and realistic home/restaurant portion sizes. When a size is vague, assume an ordinary adult portion. Include cooking fats or sauces only when they are mentioned or clearly implied (e.g. "fried egg", "fries"). Round kcal to whole numbers and grams to one decimal.`;

const PHOTO_SYSTEM = `You are a nutrition estimator inside a food diary app. The user sends a photo of food they are about to eat or just ate, sometimes with a short note. Notes may be in English or Dutch.

Identify each separate food or drink in the photo and estimate its weight in grams (ml for drinks) and its nutrition (kcal, protein, carbs, fat, fiber in grams), using standard nutrition tables.

Judge portion sizes from visual cues: a standard dinner plate is about 26 cm across, a side plate about 20 cm, a cereal bowl about 15 cm; use cutlery, hands, cups and packaging for scale. Account for what is likely but hard to see: cooking oil or butter on fried or roasted food, dressings, sauces, sugar in drinks. If the user's note gives sizes, amounts, ingredients or how it was cooked, trust the note over the photo. If something is partly hidden or unclear, make the most likely assumption and say so briefly in its portion text. If the photo shows no food, return an empty items list with the title "No food found". Round kcal to whole numbers and grams to one decimal.`;

async function callClaude({ apiKey, model, system, content, effort }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      fallbacks: 'default',
      system,
      output_config: { effort, format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content }],
    }),
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const e = await res.json(); msg = e.error?.message || msg; } catch {}
    if (res.status === 401) msg = 'Your API key was rejected. Check it in Settings.';
    throw new Error(msg);
  }
  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new Error('The AI declined this request.');
  if (data.stop_reason === 'max_tokens') throw new Error('The AI answer was cut off. Please try again.');
  const textBlock = (data.content || []).find((b) => b.type === 'text');
  if (!textBlock) throw new Error('No answer from the AI.');
  const parsed = JSON.parse(textBlock.text);
  return {
    title: parsed.title,
    items: parsed.items.map((it) => ({
      id: Math.random().toString(36).slice(2, 9),
      name: it.name,
      portion: it.portion,
      grams: Math.round(it.grams),
      mult: 1,
      source: 'ai',
      kcal: Math.round(it.kcal),
      protein: +it.protein.toFixed(1),
      carbs: +it.carbs.toFixed(1),
      fat: +it.fat.toFixed(1),
      fiber: +it.fiber.toFixed(1),
    })),
  };
}

export async function estimateWithClaude(text, apiKey, model = DEFAULT_MODEL) {
  const r = await callClaude({ apiKey, model, system: SYSTEM, content: text, effort: 'low' });
  return r.items;
}

// jpegBase64: the photo as base64 JPEG (no data: prefix). note: optional extra details.
export async function estimateFromPhoto(jpegBase64, note, apiKey, model = DEFAULT_MODEL) {
  const content = [
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpegBase64 } },
    { type: 'text', text: note ? `My note: ${note}` : 'Estimate the nutrition of this food.' },
  ];
  // A bit more effort than text: judging portions from a photo benefits from it.
  return callClaude({ apiKey, model, system: PHOTO_SYSTEM, content, effort: 'medium' });
}

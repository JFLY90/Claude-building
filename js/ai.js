// Optional: estimate nutrition with Claude using the user's own Anthropic API key.
// The key is stored only on this device and sent only to api.anthropic.com.

export const DEFAULT_MODEL = 'claude-opus-5';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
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
      },
    },
  },
};

const SYSTEM = `You are a nutrition estimator inside a food diary app. The user describes what they ate in everyday words, without weighing anything (e.g. "small bowl of greek yoghurt with 1 banana and a teaspoon of peanut butter"). The description may be in English or Dutch.

Split the description into separate foods and estimate each one's typical portion weight and its nutrition (kcal, protein, carbs, fat, fiber in grams), using standard nutrition tables and realistic home/restaurant portion sizes. When a size is vague, assume an ordinary adult portion. Include cooking fats or sauces only when they are mentioned or clearly implied (e.g. "fried egg", "fries"). Round kcal to whole numbers and grams to one decimal.`;

export async function estimateWithClaude(text, apiKey, model = DEFAULT_MODEL) {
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
      max_tokens: 4000,
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: text }],
    }),
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const e = await res.json(); msg = e.error?.message || msg; } catch {}
    if (res.status === 401) msg = 'Your API key was rejected. Check it in Settings.';
    throw new Error(msg);
  }
  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new Error('The AI declined this request. Try the built-in estimator.');
  const textBlock = (data.content || []).find((b) => b.type === 'text');
  if (!textBlock) throw new Error('No answer from the AI.');
  const parsed = JSON.parse(textBlock.text);
  return parsed.items.map((it) => ({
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
  }));
}

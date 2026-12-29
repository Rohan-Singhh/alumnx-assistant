// Prices are in billionths of a dollar per token: $0.75 per million tokens is 750.

type Price = { id: string; models: RegExp; from: string; input: number; cached: number; output: number };

/**
 * Newest first, because prices change on a date. These came from search results on 29 Dec 2026,
 * not from Google's pricing page, so check them there before relying on the totals.
 */
const PRICES: Price[] = [
  {
    id: 'flash-2027-01',
    models: /^gemini-(flash-latest|3\.[678]-flash)$/,
    from: '2027-01-01',
    input: 1500,
    cached: 150,
    output: 7500,
  },
  {
    id: 'flash-2026-12',
    models: /^gemini-(flash-latest|3\.[678]-flash)$/,
    from: '2026-01-01',
    input: 750,
    cached: 75,
    output: 3750,
  },
  { id: 'lite-2026', models: /flash-lite/, from: '2026-01-01', input: 300, cached: 30, output: 2500 },
];
/** Used when a model has no price here. High on purpose, so an unknown model cannot slip under the cap. */
const UNKNOWN: Price = {
  id: 'unknown',
  models: /./,
  from: '1970-01-01',
  input: 3000,
  cached: 3000,
  output: 15000,
};

export const priceFor = (model: string, day: string): Price =>
  PRICES.find((p) => p.models.test(model) && p.from <= day) ?? UNKNOWN;

export type Usage = { input: number; cached: number; output: number; thinking: number };

/** `input` includes the cached tokens. Thinking is billed as output. */
export const costOf = (price: Price, u: Usage): number =>
  (u.input - u.cached) * price.input + u.cached * price.cached + (u.output + u.thinking) * price.output;

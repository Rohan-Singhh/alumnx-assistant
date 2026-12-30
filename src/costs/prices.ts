// Prices are in billionths of a dollar per token: $0.75 per million tokens is 750.

type Price = { id: string; models: RegExp; from: string; input: number; cached: number; output: number };

/**
 * Newest first, so a price change is one new line with its date. These came from several price trackers on
 * 30 Dec 2026, not from Google's own page, so check them there before relying on the totals.
 */
const PRICES: Price[] = [
  {
    id: '3.1-flash-lite',
    models: /^gemini-3\.1-flash-lite/,
    from: '2026-01-01',
    input: 250,
    cached: 25,
    output: 1500,
  },
  {
    id: 'embedding-2',
    models: /^gemini-embedding-2/,
    from: '2026-01-01',
    input: 200,
    cached: 200,
    output: 0,
  },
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
export function costOf(price: Price, usage: Usage): number {
  const cached = Math.min(usage.cached, usage.input);
  return (
    (usage.input - cached) * price.input +
    cached * price.cached +
    (usage.output + usage.thinking) * price.output
  );
}

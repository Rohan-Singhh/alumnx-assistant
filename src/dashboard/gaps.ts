// What people asked that the documents do not answer, in words that are safe to show to everyone.
// A topic is written by the model from a person's message, so it can hold anything they typed.
// The public dashboard therefore shows only names from this list.
const GAPS: [name: string, pattern: RegExp][] = [
  ['Paying in instalments', /instal?l?ment|\bemi\b|part payment|pay.*(parts|later)/i],
  ['Refunds and cancellation', /refund|cancel|money back|drop(ping)? out/i],
  ['Discounts and scholarships', /discount|scholarship|coupon|offer/i],
  ['Class recordings', /record/i],
  ['Internship stipend', /stipend|internship (pay|salary)/i],
  ['Next batch dates', /(next|later|future|other|another) (batch|cohort)|batch (date|after)/i],
  ['Seats in a batch', /seat|batch size|class size|how many students/i],
  ['Holidays and leave', /holiday|republic day|leave policy|missed class/i],
  ['Placement results', /placement (rate|record|percent)|percent.*placed|salary|package|hiring compan/i],
  ['Language of teaching', /language|hindi|telugu/i],
  ['Certificate details', /certificat|accredit/i],
  ['Payment methods', /payment|upi|card|loan/i],
];

const OTHER_GAP = 'Something else';
const gapName = (topic: string): string => GAPS.find(([, pattern]) => pattern.test(topic))?.[0] ?? OTHER_GAP;

/** Counts topics by name. "Something else" goes last, however large. */
export function countGaps(topics: string[]): { topic: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const topic of topics) counts.set(gapName(topic), (counts.get(gapName(topic)) ?? 0) + 1);
  return [...counts]
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => Number(a.topic === OTHER_GAP) - Number(b.topic === OTHER_GAP) || b.count - a.count);
}

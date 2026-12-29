import { expireReservations } from '@/src/costs/budget';
import { processLabels } from '@/src/labels/process';
import { config } from '@/src/platform/config';
import { fail, json } from '@/src/platform/http';

export const maxDuration = 120;

/** The host calls this once a day, to finish any labels and reservations left behind. */
export async function GET(request: Request) {
  if (!config.cronSecret || request.headers.get('authorization') !== `Bearer ${config.cronSecret}`)
    return fail('internal', 401);
  await expireReservations();
  return json({ labelled: await processLabels(40) });
}

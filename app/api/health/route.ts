import { config } from '@/src/platform/config';
import { priceFor } from '@/src/costs/prices';
import { today } from '@/src/costs/budget';
import { db } from '@/src/platform/db';
import { json } from '@/src/platform/http';

/** For the uptime check. Says whether each part is ready, never why, and holds no secrets. */
export async function GET() {
  const database = await db()
    .query('select 1 from turn limit 1')
    .then(
      () => true,
      () => false,
    );
  const model = !!process.env.GEMINI_API_KEY;
  const portal = !!config.portalUrl;
  const priced = priceFor(config.model, today()).id !== 'unknown';
  const ok = database && model && portal && priced;
  return json({ ok, database, model, portal, priced }, database && model ? 200 : 503);
}

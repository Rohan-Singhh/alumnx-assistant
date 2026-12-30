import { today } from '../costs/budget';
import { priceFor } from '../costs/prices';
import { config } from './config';
import { db } from './db';

/** Whether each part is ready. Says no more than that, because anyone can read it. */
export async function checkHealth() {
  const isSet = (read: () => unknown) => {
    try {
      return !!read();
    } catch {
      return false; // a required setting is missing
    }
  };
  const database = await (async () =>
    (await db().query('select count(*) from passage_vector')).rowCount === 1)().catch(() => false);
  const sessions = isSet(() => config.sessionSecret);
  const model = isSet(() => config.geminiKey);
  const portal = isSet(() => config.portalUrl);
  const priced = priceFor(config.model, today()).id !== 'unknown';
  // True when a stand-in answers instead of Gemini. A live site must say false.
  const demo = !!config.geminiBaseUrl;
  return {
    ok: database && sessions && model && portal && priced,
    demo,
    database,
    sessions,
    model,
    portal,
    priced,
  };
}

import { loadProfile } from '@/src/agent/context';
import { db } from '@/src/platform/db';
import { json, withVisitor } from '@/src/platform/http';
import { findVisitor } from '@/src/platform/session';

export async function GET(request: Request) {
  const visitorId = await findVisitor(request);
  return json(visitorId ? await loadProfile(visitorId) : {});
}
/** Deletes everything about this person: chats, ratings, profile and found jobs. Cost rows stay, linked to nobody. */
export const DELETE = withVisitor(async (_, visitorId) => {
  await db().query('delete from visitor where id = $1', [visitorId]);
  return json({ ok: true });
});

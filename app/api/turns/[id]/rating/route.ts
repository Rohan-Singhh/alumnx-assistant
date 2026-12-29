import { z } from 'zod';
import { fail, isUuid, json, notFound, withVisitor } from '@/src/platform/http';
import { setRating } from '@/src/platform/queries';

const Body = z.object({ value: z.enum(['happy', 'neutral', 'not_happy']).nullable() });

export const PUT = withVisitor<{ id: string }>(async (request, visitorId, { id }) => {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail('internal', 400);
  return isUuid(id) && (await setRating(id, visitorId, body.data.value)) ? json({ ok: true }) : notFound();
});

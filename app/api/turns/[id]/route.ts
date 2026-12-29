import { isUuid, json, notFound, withVisitor } from '@/src/platform/http';
import { getTurn } from '@/src/platform/read';

export const GET = withVisitor<{ id: string }>(async (_, visitorId, { id }) => {
  const turn = isUuid(id) ? await getTurn(id, visitorId) : null;
  return turn ? json(turn) : notFound();
});

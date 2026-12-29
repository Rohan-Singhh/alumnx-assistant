import { isUuid, json, notFound, withVisitor } from '@/src/platform/http';
import { getCost } from '@/src/platform/read';

export const GET = withVisitor<{ id: string }>(async (_, visitorId, { id }) => {
  const cost = isUuid(id) ? await getCost(id, visitorId) : null;
  return cost ? json(cost) : notFound();
});

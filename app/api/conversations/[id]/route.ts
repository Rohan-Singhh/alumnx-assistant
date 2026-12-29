import { isUuid, json, notFound, withVisitor } from '@/src/platform/http';
import { getConversation } from '@/src/platform/read';

export const GET = withVisitor<{ id: string }>(async (_, visitorId, { id }) => {
  const conversation = isUuid(id) ? await getConversation(id, visitorId) : null;
  return conversation ? json(conversation) : notFound();
});

import { json } from '@/src/platform/http';
import { listConversations } from '@/src/platform/queries';
import { findVisitor } from '@/src/platform/session';

export async function GET(request: Request) {
  const visitorId = await findVisitor(request);
  return json(visitorId ? await listConversations(visitorId) : []);
}

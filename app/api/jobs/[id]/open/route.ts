import { isUuid, notFound, withVisitor } from '@/src/platform/http';
import { openJob } from '@/src/platform/queries';

export const GET = withVisitor<{ id: string }>(async (_, visitorId, { id }) => {
  const url = isUuid(id) ? await openJob(id, visitorId) : null;
  return url
    ? new Response(null, {
        status: 302,
        headers: { location: url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
      })
    : notFound();
});

import { checkHealth } from '@/src/platform/health';
import { json } from '@/src/platform/http';

export async function GET() {
  const health = await checkHealth();
  return json(health, health.ok ? 200 : 503);
}

import { checkHealth } from '@/server/services/health';

export const dynamic = 'force-dynamic';

/** Open to everyone, for the uptime monitor and the deploy script. */
export async function GET() {
  const health = await checkHealth();
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { 'cache-control': 'no-store' },
  });
}

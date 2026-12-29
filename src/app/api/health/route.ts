import { sql } from '@/server/db';
import { json } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  let db = true;
  try {
    await sql()`select 1`;
  } catch (e) {
    console.error(e);
    db = false;
  }
  return json(
    {
      ok: db,
      service: 'aura-run',
      timestamp: new Date().toISOString(),
      db,
      authSecret: (process.env.AUTH_SECRET ?? '').length >= 32,
      vercelEnv: process.env.VERCEL_ENV ?? null,
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
    },
    db ? 200 : 503
  );
}

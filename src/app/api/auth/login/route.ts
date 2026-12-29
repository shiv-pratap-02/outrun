import { signToken, verifyPassword } from '@/server/auth';
import { DEMO_EMAIL, demoAllowed, sql } from '@/server/db';
import { fail, handle, json, sanitizeUser } from '@/server/http';

export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return handle(async () => {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) return fail('Email and password are required.', 400);
    if (email === DEMO_EMAIL && !demoAllowed) return fail('Invalid email or password.', 401);

    const rows = await sql()`select id, name, email, password_hash, aura_gradient, created_at from users where email = ${email}`;
    const row = rows[0];
    if (!row || !verifyPassword(password, String(row.password_hash))) return fail('Invalid email or password.', 401);
    const user = sanitizeUser(row);
    return json({ token: signToken(user, row.password_hash), user });
  });
}

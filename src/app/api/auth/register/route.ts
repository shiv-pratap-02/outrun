import { hashPassword, signToken } from '@/server/auth';
import { createId, sql } from '@/server/db';
import { fail, handle, json, sanitizeUser } from '@/server/http';

export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return handle(async () => {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email.includes('@') || email.length > 254) return fail('Please provide a valid email address.', 400);
    if (password.length < 8) return fail('Password must be at least 8 characters.', 400);

    const id = createId('usr');
    const passwordHash = hashPassword(password);
    const rows = await sql()`
      insert into users (id, name, email, password_hash) values (${id}, 'Runner', ${email}, ${passwordHash})
      on conflict (email) do nothing
      returning id, name, email, aura_gradient, created_at`;
    if (!rows.length) return fail('An account with this email already exists.', 409);
    const user = sanitizeUser(rows[0]);
    return json({ token: signToken(user, passwordHash), user }, 201);
  });
}

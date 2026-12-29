import { ACTIVITIES, GENDERS } from '@/lib/profile';
import { verifyPassword } from '@/server/auth';
import { sql } from '@/server/db';
import { type DbUser, fail, handle, json, requireUser } from '@/server/http';
import { smsReady } from '@/server/sms';

export const dynamic = 'force-dynamic';

const MAX_AVATAR_CHARS = 60_000; // the app sends 256x256 pictures, about 20,000

async function withProfile(user: DbUser) {
  const [r] = await sql()`select name, avatar, gender, activities, is_public, phone, onboarded_at from users where id = ${user.id}`;
  return {
    ...user,
    name: r.name,
    avatar: r.avatar,
    gender: r.gender,
    activities: r.activities,
    isPublic: r.is_public,
    phone: r.phone,
    onboarded: r.onboarded_at !== null,
    phoneAvailable: smsReady(),
  };
}

export function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    if (!user) return fail('Unauthorized. Please sign in again.', 401);
    return json({ user: await withProfile(user) });
  });
}

/** Deletes the account with its runs and tiles. Asks for the password, so a borrowed phone isn't enough. */
export function DELETE(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    if (!user) return fail('Unauthorized. Please sign in again.', 401);

    const body = (await req.json().catch(() => null)) ?? {};
    const [row] = await sql()`select password_hash from users where id = ${user.id}`;
    if (!row || !verifyPassword(String(body.password ?? ''), row.password_hash)) return fail('That password is wrong.', 403);

    // One statement, so either everything goes or nothing does
    await sql()`
      with gone_tiles as (delete from territory_cells where owner_id = ${user.id}),
           gone_runs as (delete from runs where user_id = ${user.id})
      delete from users where id = ${user.id}`;
    return json({ deleted: true });
  });
}

/** Saves the whole profile, as filled in on the welcome screens. */
export function PUT(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    if (!user) return fail('Unauthorized. Please sign in again.', 401);

    const { avatar = null, gender = null, activities, isPublic, ...body } = (await req.json().catch(() => null)) ?? {};
    const name = String(body.name ?? '').trim();
    if (name.length < 2 || name.length > 40) return fail('Name must be 2 to 40 characters.', 400);
    if (avatar !== null && !(String(avatar).length <= MAX_AVATAR_CHARS && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar))) {
      return fail("That picture can't be used.", 400);
    }
    if (gender !== null && !GENDERS.includes(gender)) return fail('Unknown gender option.', 400);
    if (!Array.isArray(activities) || !activities.every((a) => ACTIVITIES.includes(a))) return fail('Unknown activity.', 400);
    if (typeof isPublic !== 'boolean') return fail('Choose public or private.', 400);

    await sql()`
      update users set name = ${name}, avatar = ${avatar}, gender = ${gender}, activities = ${[...new Set(activities)]}::text[],
        is_public = ${isPublic}, onboarded_at = coalesce(onboarded_at, now())
      where id = ${user.id}`;
    return json({ user: await withProfile(user) });
  });
}

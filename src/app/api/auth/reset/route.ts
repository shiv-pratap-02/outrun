import { hashPassword, resetUserId, signReset, signToken, verifyReset } from '@/server/auth';
import { ConfigError, DEMO_EMAIL, sql } from '@/server/db';
import { fail, handle, json, sanitizeUser } from '@/server/http';
import { mailReady, sendMail } from '@/server/mail';

export const dynamic = 'force-dynamic';

const OLD_LINK = 'This link is too old or was already used. Please ask for a new one.';

/** Where the link leads. In production never taken from the request, or whoever asks for the email could choose it. */
function siteUrl(req: Request): string {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL; // set by Vercel
  if (domain) return `https://${domain}`;
  if (process.env.NODE_ENV === 'production') throw new ConfigError('VERCEL_PROJECT_PRODUCTION_URL is not set, so password emails have no address to link to.');
  return new URL(req.url).origin;
}

/** With an email: sends it a link. With the token from that link and a new password: saves the password and signs in. */
export function POST(req: Request) {
  return handle(async () => {
    const body = (await req.json().catch(() => null)) ?? {};

    if (body.token !== undefined) {
      const token = String(body.token);
      const password = String(body.password ?? '');
      if (password.length < 8) return fail('Password must be at least 8 characters.', 400);
      const [row] = await sql()`select password_hash from users where id = ${resetUserId(token)}`;
      if (!row || !verifyReset(token, row.password_hash)) return fail(OLD_LINK, 400);
      const passwordHash = hashPassword(password);
      // Only while the old password is still there, so a link used twice at the same moment works once
      const [saved] = await sql()`
        update users set password_hash = ${passwordHash} where id = ${resetUserId(token)} and password_hash = ${row.password_hash}
        returning id, name, email, aura_gradient, created_at`;
      if (!saved) return fail(OLD_LINK, 400);
      const user = sanitizeUser(saved);
      return json({ token: signToken(user, passwordHash), user });
    }

    const email = String(body.email ?? '').trim().toLowerCase();
    if (!email.includes('@')) return fail('Please provide a valid email address.', 400);
    if (!mailReady()) return fail("Password reset isn't set up yet.", 503);
    const site = siteUrl(req);
    // At most 5 emails before a day's break, a minute apart, so nobody can flood someone's mailbox
    const [row] = await sql()`
      update users set
        reset_emails = case when reset_email_at > now() - interval '1 day' then reset_emails + 1 else 1 end,
        reset_email_at = now()
      where email = ${email} and email <> ${DEMO_EMAIL} and (reset_email_at is null or reset_email_at <= now() - interval '1 day'
        or (reset_emails < 5 and reset_email_at <= now() - interval '1 minute'))
      returning id, password_hash`;
    if (row) {
      await sendMail(
        email,
        'Choose a new password for Aura Run',
        `Someone asked for a new password for your Aura Run account. To choose one, open this link within one hour:

${site}/login#reset=${signReset(row.id, row.password_hash)}

If it wasn't you, ignore this email. Your password stays the same.
`
      );
    }
    return json({ sent: true }); // the same for unknown addresses, so this doesn't tell who has an account
  });
}

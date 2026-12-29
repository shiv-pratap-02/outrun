import { sql } from '@/server/db';
import { fail, handle, json, requireUser } from '@/server/http';
import { checkCode, sendCode, smsReady } from '@/server/sms';

export const dynamic = 'force-dynamic';

/** With only a number: text a code to it. With a number and a code: check the code and save the number. */
export function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    if (!user) return fail('Unauthorized. Please sign in again.', 401);
    if (!smsReady()) return fail("Phone numbers can't be verified yet.", 503);

    const body = (await req.json().catch(() => null)) ?? {};
    const phone = String(body.phone ?? '');
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return fail('Please enter a valid phone number.', 400);

    if (body.code !== undefined) {
      const code = String(body.code);
      if (!/^\d{4,10}$/.test(code) || !(await checkCode(phone, code))) return fail('That code is wrong or too old.', 400);
      await sql()`update users set phone = ${phone} where id = ${user.id}`;
      return json({ verified: true });
    }

    // Every text costs money: at most 5 before a day's break, 30 seconds apart. One statement, so quick taps can't slip through.
    const allowed = await sql()`
      update users set
        phone_codes = case when phone_code_at > now() - interval '1 day' then phone_codes + 1 else 1 end,
        phone_code_at = now()
      where id = ${user.id} and (phone_code_at is null or phone_code_at <= now() - interval '1 day'
        or (phone_codes < 5 and phone_code_at <= now() - interval '30 seconds'))
      returning id`;
    if (!allowed.length) return fail('Too many codes. Please wait a bit and try again.', 429);
    if (!(await sendCode(phone))) return fail("We couldn't text that number. Please check it.", 400);
    return json({ sent: true });
  });
}

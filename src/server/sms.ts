/** Text-message codes through Twilio Verify. Twilio makes, sends and checks each code, so none is stored here. */
const env = process.env;
export const smsReady = () => Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_VERIFY_SERVICE_SID);

function verify(path: string, params: Record<string, string>): Promise<Response> {
  return fetch(`https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)}` },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(10_000),
  });
}

/** False when Twilio won't send to this number. */
export async function sendCode(phone: string): Promise<boolean> {
  const res = await verify('Verifications', { To: phone, Channel: 'sms' });
  if (res.status >= 500 || res.status === 401) throw new Error(`Twilio answered ${res.status}`);
  if (!res.ok) console.error('Twilio refused to send a code:', res.status, (await res.json().catch(() => ({}))).code);
  return res.ok;
}

/** False when the code is wrong, too old, or was tried too often. */
export async function checkCode(phone: string, code: string): Promise<boolean> {
  const res = await verify('VerificationCheck', { To: phone, Code: code });
  if (res.status >= 500 || res.status === 401) throw new Error(`Twilio answered ${res.status}`);
  return res.ok && (await res.json()).status === 'approved';
}

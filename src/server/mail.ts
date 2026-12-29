import { createTransport } from 'nodemailer';

/** Emails from a Gmail address, with an app password made in its Google account. Gmail allows about 500 a day. */
const env = process.env;
export const mailReady = () => Boolean(env.MAIL_USER && env.MAIL_PASSWORD);

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const gmail = createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: env.MAIL_USER!, pass: env.MAIL_PASSWORD!.replace(/\s/g, '') }, // Google shows it with spaces
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  });
  // As objects, so an odd address can't turn into a list of several
  await gmail.sendMail({ from: { name: 'Aura Run', address: env.MAIL_USER! }, to: { name: '', address: to }, subject, text });
}

// Loaded before the tests (see "test" in package.json): lets Node run the server code by itself.
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV ??= 'production';
process.env.AUTH_SECRET ??= 'only-for-tests-0123456789-0123456789';
process.env.DATABASE_URL = 'postgresql://test:test@db.localtest.invalid/test'; // never a real database

// Next.js finds '@/...' and files without an extension by itself, Node doesn't
const src = new URL('../', import.meta.url).href;
registerHooks({
  resolve(name, context, next) {
    if (name === 'next/server') return next('next/server.js', context);
    // Emails end up in a list instead of being sent
    if (name === 'nodemailer') return { shortCircuit: true, url: 'data:text/javascript,export const createTransport = () => ({ sendMail: async (m) => globalThis.emails.push(m) })' };
    const base = name.startsWith('@/') ? src + name.slice(2) : name.startsWith('./') ? new URL(name, context.parentURL).href : '';
    return next(base.startsWith(src) && existsSync(fileURLToPath(`${base}.ts`)) ? `${base}.ts` : name, context);
  },
});

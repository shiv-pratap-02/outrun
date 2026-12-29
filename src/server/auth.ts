import crypto from 'node:crypto';
import { ConfigError } from './errors';

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 90;
const RESET_TTL_SECONDS = 60 * 60;

function secret(): string {
  const s = process.env.AUTH_SECRET;
  const production = process.env.NODE_ENV === 'production';
  // Whoever guesses the secret can sign in as anybody, so a short or example value is refused
  if (s && (s.length >= 32 || !production)) return s;
  if (production) {
    throw new ConfigError('AUTH_SECRET is missing or shorter than 32 characters. Add it under Vercel Settings > Environment Variables (Production) and redeploy.');
  }
  return 'aura-run-dev-secret-change-in-prod';
}

export interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  pw: string;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = String(storedHash || '').split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

const b64u = (input: string) => Buffer.from(input).toString('base64url');
const sign = (text: string) => crypto.createHmac('sha256', secret()).update(text).digest('base64url');

function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Part of every sign-in token. It changes with the password, so a new password ends all older sign-ins. */
export const passwordMark = (passwordHash: string) => sign(`password.${passwordHash}`).slice(0, 16);

/** For the link in the password email. The signature covers the current password, so it works only until that changes. */
export function signReset(userId: string, passwordHash: string, expires = Math.floor(Date.now() / 1000) + RESET_TTL_SECONDS): string {
  return `${userId}.${expires}.${sign(`reset.${userId}.${expires}.${passwordHash}`)}`;
}

export const resetUserId = (token: string) => token.split('.')[0];

export function verifyReset(token: string, passwordHash: string): boolean {
  const expires = Number(token.split('.')[1]);
  return expires > Date.now() / 1000 && sameText(token, signReset(resetUserId(token), passwordHash, expires));
}

export function signToken(user: { id: string; email: string; name: string }, passwordHash: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64u(
    JSON.stringify({ sub: user.id, email: user.email, name: user.name, pw: passwordMark(passwordHash), iat: now, exp: now + TOKEN_TTL_SECONDS })
  );
  return `${header}.${payload}.${sign(`${header}.${payload}`)}`;
}

export function verifyToken(token: string): TokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!sameText(signature, sign(`${header}.${payload}`))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

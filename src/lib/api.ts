const TOKEN_STORAGE_KEY = 'aura_run_token';

export interface AuraUser {
  id: string;
  name: string;
  email: string;
  auraGradient: string;
  createdAt: string;
}

/** What people fill in on the welcome screens. */
export interface Profile {
  name: string;
  avatar: string | null; // a small JPEG as a data: address
  gender: string | null;
  activities: string[];
  isPublic: boolean;
}

export interface CurrentUser extends AuraUser, Profile {
  phone: string | null;
  phoneAvailable: boolean; // false until text messages are set up on the server
  onboarded: boolean;
}

export interface RunSession {
  id: string;
  userId: string;
  title: string;
  distanceMeters: number;
  durationSeconds: number;
  avgPaceSecPerKm: number;
  calories: number;
  mapStyle: string;
  auraTheme: string;
  coordinates?: [number, number][]; // missing in the run list; fetchRun() has it
  createdAt: string;
}

export interface SaveRunPayload {
  id: string;
  createdAt: string; // when the run started
  title: string;
  distanceMeters: number;
  durationSeconds: number;
  avgPaceSecPerKm: number;
  calories: number;
  mapStyle: string;
  auraTheme: string;
  coordinates: [number, number][];
}

export interface TerritoryOwner {
  userId: string;
  name: string;
  color: string;
  mine: boolean;
}

export interface TerritoryData {
  cellSize: number;
  owners: TerritoryOwner[];
  cells: [number, number, number][]; // [ix, iy, ownerIndex]
  truncated?: boolean;
  tooWide?: boolean;
}

export interface TerritoryResult {
  claimed: number;
  stolen: number;
  refreshed: number;
  loop: boolean;
  loopBonus: number;
  note?: string; // why the run claimed nothing
  totalTiles: number;
  totalAreaM2: number;
}

export interface LeaderRow {
  userId: string;
  name: string;
  color: string;
  tiles: number;
  areaM2: number;
  mine: boolean;
  rank: number;
}

export interface LeaderboardData {
  leaders: LeaderRow[];
  me: LeaderRow | null;
  totalRunners: number;
}

export interface MapBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(TOKEN_STORAGE_KEY);
}

/** Id of the signed-in user, read from the token so it also works offline. */
export function tokenUserId(): string | null {
  try {
    const payload = (getStoredToken() ?? '').split('.')[1];
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub ?? null;
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    signal: AbortSignal.timeout?.(timeoutMs), // older phones don't have it and wait as before
  });

  const data = await res.json().catch((err) => {
    if (res.ok) throw err; // a cut-off or foreign reply must not count as a success
    return {};
  });
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export async function loginUser(email: string, password: string): Promise<{ token: string; user: AuraUser }> {
  return request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function registerUser(email: string, password: string): Promise<{ token: string; user: AuraUser }> {
  return request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

/** Emails a link for choosing a new password. */
export async function requestPasswordReset(email: string): Promise<unknown> {
  return request('/api/auth/reset', { method: 'POST', body: JSON.stringify({ email }) }, 40_000); // sending an email takes a while
}

/** Saves a new password with the token from that link, and signs in. */
export async function resetPassword(token: string, password: string): Promise<{ token: string; user: AuraUser }> {
  return request('/api/auth/reset', { method: 'POST', body: JSON.stringify({ token, password }) });
}

export async function fetchCurrentUser(): Promise<{ user: CurrentUser }> {
  return request('/api/auth/me', { method: 'GET' });
}

export async function saveProfile(profile: Profile): Promise<{ user: CurrentUser }> {
  return request('/api/auth/me', { method: 'PUT', body: JSON.stringify(profile) });
}

export async function deleteAccount(password: string): Promise<unknown> {
  return request('/api/auth/me', { method: 'DELETE', body: JSON.stringify({ password }) });
}

/** Without a code: texts one to the number. With the code: verifies the number. */
export async function verifyPhone(phone: string, code?: string): Promise<unknown> {
  return request('/api/auth/phone', { method: 'POST', body: JSON.stringify({ phone, code }) });
}

export async function fetchRuns(): Promise<{ runs: RunSession[] }> {
  return request('/api/runs', { method: 'GET' });
}

export async function fetchRun(id: string): Promise<{ run: RunSession }> {
  return request(`/api/runs?id=${encodeURIComponent(id)}`, { method: 'GET' });
}

export async function createRun(
  payload: SaveRunPayload
): Promise<{ run: RunSession; territory?: TerritoryResult }> {
  // A long run is a big upload on a slow signal, so give it more time.
  return request('/api/runs', { method: 'POST', body: JSON.stringify(payload) }, 120_000);
}

export async function fetchTerritory(b: MapBounds): Promise<TerritoryData> {
  const q = new URLSearchParams({
    minLng: String(b.minLng),
    minLat: String(b.minLat),
    maxLng: String(b.maxLng),
    maxLat: String(b.maxLat),
  });
  return request(`/api/territory?${q.toString()}`, { method: 'GET' });
}

export async function fetchLeaderboard(): Promise<LeaderboardData> {
  return request('/api/territory/leaderboard', { method: 'GET' });
}

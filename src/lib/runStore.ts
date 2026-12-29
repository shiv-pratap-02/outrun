import { SaveRunPayload, tokenUserId } from './api';

/**
 * Keeps the run in progress and any unsaved runs on the phone, separately for each user,
 * so a refresh or a failed save can't lose them.
 */
export interface RunDraft {
  id: string;
  startedAt: string;
  elapsedSeconds: number;
  distanceMeters: number;
  coordinates: [number, number][];
}

// Holds what the browser refuses to store (storage full or blocked) until the page closes.
const memory = new Map<string, string>();
const keyFor = (name: string) => `aura_run_${name}_${tokenUserId()}`;

function read<T>(name: string, fallback: T): T {
  const key = keyFor(name);
  try {
    return JSON.parse(memory.get(key) ?? window.localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function write(name: string, value: unknown) {
  const key = keyFor(name);
  const text = JSON.stringify(value);
  try {
    window.localStorage.setItem(key, text);
    memory.delete(key);
  } catch {
    memory.set(key, text);
  }
}

// The id is made on the phone so that sending the same run twice can't save it twice.
export const newRunId = () => `run_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

export const readDraft = () => read<RunDraft | null>('draft', null);
export const saveDraft = (draft: RunDraft | null) => write('draft', draft);

export const readPending = () => read<SaveRunPayload[]>('pending', []);
export const addPending = (run: SaveRunPayload) => write('pending', [...readPending(), run]);
export const removePending = (id: string) => write('pending', readPending().filter((r) => r.id !== id));

/** After deleting the account: removes this user's runs and the template choices, but not the runs of someone else on this phone. */
export function forgetUser() {
  const mine = [keyFor('draft'), keyFor('pending')];
  mine.forEach((key) => memory.delete(key));
  Object.keys(window.localStorage)
    .filter((key) => mine.includes(key) || key.startsWith('aura.'))
    .forEach((key) => window.localStorage.removeItem(key));
}

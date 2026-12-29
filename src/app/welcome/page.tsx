'use client';

import { ChangeEvent, FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CircleCheck, Globe, Lock, Plus } from 'lucide-react';
import { ApiError, CurrentUser, Profile, clearStoredToken, fetchCurrentUser, saveProfile, verifyPhone } from '@/lib/api';
import { ACTIVITIES, GENDERS } from '@/lib/profile';

const STEPS = ['name', 'gender', 'picture', 'activities', 'permissions', 'privacy', 'phone'] as const;
type Step = (typeof STEPS)[number];

const TITLES: Record<Step, string> = {
  name: "What's your name?",
  gender: "What's your gender?",
  picture: 'Add a pic.',
  activities: 'What activities are you into?',
  permissions: 'Aura needs a few permissions to work:',
  privacy: 'Choose your profile privacy.',
  phone: 'Verify your number.',
};

// shortcut: only these countries can verify a number, add more when runners elsewhere ask
const COUNTRIES = [
  ['🇮🇳', '+91', 'India'], ['🇺🇸', '+1', 'United States, Canada'], ['🇬🇧', '+44', 'United Kingdom'], ['🇦🇪', '+971', 'UAE'],
  ['🇸🇬', '+65', 'Singapore'], ['🇦🇺', '+61', 'Australia'], ['🇩🇪', '+49', 'Germany'], ['🇳🇵', '+977', 'Nepal'], ['🇧🇩', '+880', 'Bangladesh'],
];

const FIELD = 'min-h-[52px] w-full rounded-2xl border border-white/15 bg-[#262626] px-4 text-base text-white placeholder-zinc-500 outline-none focus:border-white/60';
const PILL = 'flex min-h-[52px] w-full touch-manipulation select-none items-center justify-center rounded-full text-base font-semibold active:scale-[0.98] disabled:active:scale-100';

/** Cuts the middle square out of a photo and shrinks it. Redrawing also drops the place the photo was taken. */
async function toAvatar(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.fillRect(0, 0, 256, 256); // JPEG has no see-through parts
  context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
  return canvas.toDataURL('image/jpeg', 0.8);
}

function Choice(props: { group: string; label: string; hint?: string; icon?: ReactNode; selected: boolean; onSelect: () => void }) {
  return (
    <label
      className={`flex min-h-[52px] cursor-pointer touch-manipulation items-center gap-4 rounded-2xl border px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-400 ${
        props.selected ? 'border-white bg-white text-black' : 'border-white/15 bg-[#262626] text-white'
      }`}
    >
      <input type="radio" name={props.group} checked={props.selected} onChange={props.onSelect} className="sr-only" />
      {props.icon}
      <span className="flex-1">
        <span className="block font-semibold">{props.label}</span>
        {props.hint && <span className={`block text-sm ${props.selected ? 'text-zinc-600' : 'text-zinc-400'}`}>{props.hint}</span>}
      </span>
      {props.selected && <CircleCheck className="h-6 w-6 shrink-0 fill-black text-white" />}
    </label>
  );
}

function Permission({ title, hint, state, onAsk }: { title: string; hint: string; state: string; onAsk: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-[#262626] p-4">
      <div className="flex-1">
        <p className="font-semibold">{title}</p>
        <p className="text-sm text-zinc-400">{state === 'denied' ? 'Blocked. Allow it for this site in your browser settings.' : hint}</p>
      </div>
      {state === 'granted' ? (
        <CircleCheck aria-label="Allowed" className="h-6 w-6 shrink-0 text-emerald-400" />
      ) : (
        state !== 'denied' && (
          <button type="button" onClick={onAsk} aria-label={`Allow ${title}`} className="min-h-[44px] touch-manipulation rounded-full bg-white/15 px-4 text-sm font-semibold active:scale-[0.98]">
            Continue
          </button>
        )
      )}
    </div>
  );
}

function Permissions() {
  const [location, setLocation] = useState('prompt');
  const [notifications, setNotifications] = useState<string | null>(null); // null: this browser has none

  useEffect(() => {
    navigator.permissions?.query({ name: 'geolocation' }).then((p) => setLocation(p.state), () => {});
    if ('Notification' in window && navigator.serviceWorker) setNotifications(Notification.permission);
  }, []);

  return (
    <div className="space-y-3">
      {notifications && (
        <Permission
          title="Notifications"
          hint="Get notified when a run that waited for signal is saved"
          state={notifications}
          onAsk={() => Notification.requestPermission().then(setNotifications)}
        />
      )}
      <Permission
        title="Location (When In Use)"
        hint="Track your run route. Keep the screen on: locking the phone stops GPS."
        state={location}
        onAsk={() =>
          navigator.geolocation?.getCurrentPosition(
            () => setLocation('granted'),
            (err) => setLocation(err.code === err.PERMISSION_DENIED ? 'denied' : 'granted') // no signal yet, but allowed
          )
        }
      />
    </div>
  );
}

export default function WelcomePage() {
  const router = useRouter();
  const [me, setMe] = useState<CurrentUser | null>(null);
  const [draft, setDraft] = useState<Profile>({ name: '', avatar: null, gender: null, activities: [], isPublic: false });
  const [editing, setEditing] = useState<Step | null>(null); // opened from Settings to change one answer
  const [index, setIndex] = useState(0);
  const [country, setCountry] = useState('+91');
  const [number, setNumber] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const started = useRef(false);

  const steps = editing ? [editing] : STEPS.filter((s) => s !== 'phone' || me?.phoneAvailable);
  const step = steps[index];
  const phone = country + number.replace(/\D/g, '').replace(/^0+/, '');
  const change = (part: Partial<Profile>) => setDraft((d) => ({ ...d, ...part }));

  async function load() {
    setError(null);
    try {
      const { user } = await fetchCurrentUser();
      const asked = new URLSearchParams(window.location.search).get('edit') as Step;
      setEditing(user.onboarded && STEPS.includes(asked) ? asked : null);
      const { avatar, gender, activities, isPublic } = user;
      setDraft({ name: user.onboarded ? user.name : '', avatar, gender, activities, isPublic });
      setMe(user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) signOut();
      else setError(err instanceof ApiError ? err.message : 'No connection.');
    }
  }

  useEffect(() => {
    if (started.current) return; // development runs this twice, and a second answer would wipe what was typed
    started.current = true;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each new screen starts at its text field, or at its heading so screen readers read it out
  useEffect(() => {
    const find = (what: string) => formRef.current?.querySelector<HTMLElement>(what);
    (find('input[type=text], input[type=tel]') ?? find('h1'))?.focus();
  }, [me, step, codeSent]);

  function signOut() {
    clearStoredToken();
    router.replace('/login');
  }

  async function advance() {
    // Everything is saved together, once the last question about the profile is answered
    if (editing ? step !== 'phone' : step === 'privacy') await saveProfile(draft);
    if (index + 1 < steps.length) setIndex(index + 1);
    else router.replace('/track');
  }

  async function attempt(action: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (step === 'picture' && !draft.avatar) fileRef.current?.click();
    else if (step === 'phone' && !codeSent) attempt(() => verifyPhone(phone).then(() => setCodeSent(true)));
    else if (step === 'phone') attempt(() => verifyPhone(phone, code).then(advance));
    else attempt(advance);
  }

  async function handlePicture(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // so the same file can be picked again
    if (!file) return;
    setError(null);
    try {
      change({ avatar: await toAvatar(file) });
    } catch {
      setError("That file can't be opened as a picture.");
    }
  }

  if (!me) {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-[#121212] px-6 font-geist text-zinc-400">
        <p role="status">{error ?? 'Loading…'}</p>
        {error && (
          <button type="button" onClick={load} className={`${PILL} max-w-[200px] bg-[#1414ff] text-white`}>
            Retry
          </button>
        )}
      </main>
    );
  }

  const ready = {
    name: draft.name.trim().length >= 2,
    gender: draft.gender !== null,
    picture: true,
    activities: true,
    permissions: true,
    privacy: true,
    phone: codeSent ? code.length >= 4 : phone.length >= country.length + 7,
  }[step];
  const mainLabel =
    step === 'picture' && !draft.avatar ? 'Add picture' : step === 'phone' ? (codeSent ? 'Verify' : 'Send code') : editing ? 'Save' : 'Continue';

  return (
    <main className="min-h-[100dvh] bg-[#121212] font-geist text-white">
      <form ref={formRef} onSubmit={handleSubmit} className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 safe-top safe-bottom">
        <div className="h-11">
          {(editing || index > 0) && (
            <button
              type="button"
              aria-label="Back"
              onClick={() => {
                setError(null);
                if (editing) router.replace('/track');
                else setIndex(index - 1);
              }}
              className="-ml-3 flex h-11 w-11 touch-manipulation items-center justify-center rounded-full text-zinc-400"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="flex flex-1 flex-col justify-center py-6">
          <h1 key={step} tabIndex={-1} className="mx-auto max-w-[300px] text-balance text-center font-serif text-[44px] leading-[1.05] tracking-tight outline-none">
            {TITLES[step]}
          </h1>

          {step === 'name' && (
            <>
              <p className="mx-auto mt-3 max-w-[280px] text-center text-zinc-400">Other runners see it, unless you go private.</p>
              <label className="mt-10 block text-sm font-semibold">
                NAME
                <input
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  maxLength={40}
                  value={draft.name}
                  onChange={(e) => change({ name: e.target.value })}
                  className={`${FIELD} mt-2 font-normal`}
                />
              </label>
            </>
          )}

          {step === 'gender' && (
            <div role="radiogroup" aria-label={TITLES.gender} className="mt-8 space-y-3">
              {GENDERS.map((g) => (
                <Choice key={g} group="gender" label={g} selected={draft.gender === g} onSelect={() => change({ gender: g })} />
              ))}
            </div>
          )}

          {step === 'picture' && (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label={draft.avatar ? 'Change picture' : 'Choose a picture'}
              className="relative mx-auto mt-10 h-36 w-36 touch-manipulation rounded-full"
            >
              {draft.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={draft.avatar} alt="Your picture" className="h-full w-full rounded-full object-cover ring-1 ring-white/25" />
              ) : (
                <span className="flex h-full w-full items-center justify-center rounded-full bg-[#303030] text-6xl ring-1 ring-white/25">
                  {draft.name.trim().charAt(0).toUpperCase()}
                </span>
              )}
              <span className="absolute right-0 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-[#1414ff]">
                <Plus className="h-5 w-5" />
              </span>
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*" onChange={handlePicture} className="hidden" />

          {step === 'activities' && (
            <div className="mt-8 flex flex-wrap gap-2.5">
              {ACTIVITIES.map((a) => {
                const on = draft.activities.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={on}
                    onClick={() => change({ activities: on ? draft.activities.filter((x) => x !== a) : [...draft.activities, a] })}
                    className={`min-h-[44px] touch-manipulation rounded-full border px-4 font-semibold ${on ? 'border-white bg-white text-black' : 'border-white/40 bg-[#303030]'}`}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
          )}

          {step === 'permissions' && (
            <>
              <p className="mb-8 mt-3 text-center text-sm text-zinc-400">You can change these anytime in your browser settings.</p>
              <Permissions />
            </>
          )}

          {step === 'privacy' && (
            <>
              <p className="mx-auto mt-3 max-w-[300px] text-center text-zinc-400">
                Your routes are never shown to others. You can change this anytime in Settings.
              </p>
              <div role="radiogroup" aria-label={TITLES.privacy} className="mt-8 space-y-3">
                <Choice
                  group="privacy"
                  label="Public"
                  hint="Others see your name on the leaderboard."
                  icon={<Globe className="h-6 w-6 shrink-0" />}
                  selected={draft.isPublic}
                  onSelect={() => change({ isPublic: true })}
                />
                <Choice
                  group="privacy"
                  label="Private"
                  hint={'Others see "Private runner". Your tiles still count.'}
                  icon={<Lock className="h-6 w-6 shrink-0" />}
                  selected={!draft.isPublic}
                  onSelect={() => change({ isPublic: false })}
                />
              </div>
            </>
          )}

          {step === 'phone' && (
            <>
              <p className="mx-auto mt-3 max-w-[300px] text-center text-zinc-400">
                {codeSent ? `Enter the code we texted to ${phone}.` : 'We text you a code. Your number is never shown to others.'}
              </p>
              {codeSent ? (
                <label className="mt-8 block text-sm font-semibold">
                  CODE
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={10}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    className={`${FIELD} mt-2 text-center text-xl font-normal tracking-[0.4em]`}
                  />
                </label>
              ) : (
                <div className="mt-8">
                  <label htmlFor="phone" className="text-sm font-semibold">
                    PHONE NUMBER
                  </label>
                  <div className="mt-2 flex gap-3">
                    <select aria-label="Country code" value={country} onChange={(e) => setCountry(e.target.value)} className={`${FIELD} !w-[120px] shrink-0`}>
                      {COUNTRIES.map(([flag, dial, label]) => (
                        <option key={dial} value={dial} aria-label={`${label} ${dial}`}>
                          {flag} {dial}
                        </option>
                      ))}
                    </select>
                    <input
                      id="phone"
                      type="tel"
                      autoComplete="tel-national"
                      placeholder="Phone number"
                      maxLength={20}
                      value={number}
                      onChange={(e) => setNumber(e.target.value)}
                      className={`${FIELD} min-w-0`}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="space-y-3 pb-2">
          {error && (
            <p role="alert" className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              {error}
            </p>
          )}
          <button type="submit" disabled={!ready || busy} className={`${PILL} bg-[#1414ff] text-white disabled:bg-[#3a3a3a] disabled:text-zinc-400`}>
            {mainLabel}
          </button>
          {(step === 'picture' || step === 'phone') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (step === 'picture' && draft.avatar) change({ avatar: null });
                else if (codeSent) {
                  setCodeSent(false);
                  setCode('');
                  setError(null);
                } else attempt(advance);
              }}
              className={`${PILL} border border-white/40 bg-[#303030]`}
            >
              {step === 'picture' && draft.avatar ? 'Remove' : codeSent ? 'Change number' : editing && step === 'picture' ? 'Save without one' : 'Skip'}
            </button>
          )}
          {!editing && (
            <p className="text-center text-sm text-zinc-400">
              Already have an account?{' '}
              <button type="button" onClick={signOut} className="min-h-[44px] touch-manipulation underline-offset-4 hover:underline">
                Sign out
              </button>
            </p>
          )}
        </div>
      </form>
    </main>
  );
}

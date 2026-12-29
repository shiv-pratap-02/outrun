'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronRight,
  Circle,
  CircleUser,
  Flag,
  Footprints,
  History,
  LogOut,
  Maximize2,
  Minimize2,
  Navigation,
  Pause,
  PersonStanding,
  Play,
  Route,
  Settings,
  Square,
  Sticker,
  Trophy,
  X,
} from 'lucide-react';
import { AuraLogo } from '@/components/AuraLogo';
import { DeleteAccount } from '@/components/DeleteAccount';
import { OpenFreeMapTracker } from '@/components/OpenFreeMapTracker';
import { PostRunAuraModal } from '@/components/PostRunAuraModal';
import { TemplatesSheet } from '@/components/TemplatesSheet';
import { TerritorySheet } from '@/components/TerritorySheet';
import {
  ApiError,
  CurrentUser,
  MapBounds,
  RunSession,
  TerritoryData,
  TerritoryResult,
  clearStoredToken,
  createRun,
  fetchCurrentUser,
  fetchRun,
  fetchRuns,
  fetchTerritory,
  getStoredToken,
} from '@/lib/api';
import {
  AURA_THEMES,
  AuraThemeKey,
  GpsFix,
  OPENFREEMAP_STYLES,
  OpenFreeMapStyleKey,
  formatDistanceKm,
  formatDuration,
  formatPace,
  gpsStep,
  routeTiles,
} from '@/lib/geo';
import { notifyRunSaved } from '@/lib/notify';
import { addPending, forgetUser, newRunId, readDraft, readPending, removePending, saveDraft } from '@/lib/runStore';

// Fallback center if device location hasn't resolved yet
const DEFAULT_CENTER: [number, number] = [77.5946, 12.9763];
const MAX_ACCEPTABLE_ACCURACY_METERS = 80; // fixes worse than this are not counted toward distance
const MAX_DISPLAY_ACCURACY_METERS = 500; // fixes worse than this never move the marker
const TERRITORY_RELOAD_MS = 30_000;

/** True when any edge of the map view moved by more than a fifth of the view. */
function viewShifted(from: MapBounds, to: MapBounds): boolean {
  const lng = (to.maxLng - to.minLng) / 5;
  const lat = (to.maxLat - to.minLat) / 5;
  return (
    Math.abs(to.minLng - from.minLng) > lng ||
    Math.abs(to.maxLng - from.maxLng) > lng ||
    Math.abs(to.minLat - from.minLat) > lat ||
    Math.abs(to.maxLat - from.maxLat) > lat
  );
}

function haptic(pattern: number | number[] = 12) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}

export default function TrackPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [mapStyle, setMapStyle] = useState<OpenFreeMapStyleKey>('dark');
  const [auraTheme, setAuraTheme] = useState<AuraThemeKey>('indigo-cyan');
  const [followRunner, setFollowRunner] = useState(true);

  const [runStatus, setRunStatus] = useState<'idle' | 'running' | 'paused'>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [distanceMeters, setDistanceMeters] = useState(0);
  const [coordinates, setCoordinates] = useState<[number, number][]>([]);
  const [currentPosition, setCurrentPosition] = useState<[number, number]>(DEFAULT_CENTER);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  const [busyText, setBusyText] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<{ text: string; retry: () => void } | null>(null);
  const [savedRuns, setSavedRuns] = useState<RunSession[]>([]);
  const [completedRun, setCompletedRun] = useState<RunSession | null>(null);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showAllStats, setShowAllStats] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showTerritorySheet, setShowTerritorySheet] = useState(false);
  const [showTerritory, setShowTerritory] = useState(true);
  const [territory, setTerritory] = useState<TerritoryData | null>(null);
  const [completedTerritory, setCompletedTerritory] = useState<TerritoryResult | null>(null);
  const [territoryRefresh, setTerritoryRefresh] = useState(0);
  const viewportRef = useRef<MapBounds | null>(null);
  const territoryLoadRef = useRef<{ bounds: MapBounds; at: number } | null>(null);
  const [is3D, setIs3D] = useState(true);
  const [bearing, setBearing] = useState(0);
  const [northSignal, setNorthSignal] = useState(0);
  const [fitSignal, setFitSignal] = useState(0);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const runStatusRef = useRef<'idle' | 'running' | 'paused'>('idle');
  const lastFixRef = useRef<GpsFix | null>(null);
  const hasGoodFixRef = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const lastSampleRef = useRef<GpsFix | null>(null);
  const needsResumeAnchorRef = useRef(false);
  const runIdRef = useRef('');
  const startedAtRef = useRef('');
  const uploadingRef = useRef(false);
  const routesRef = useRef(new Map<string, [number, number][]>());
  const wantedRouteRef = useRef('');
  runStatusRef.current = runStatus;

  function showSyncError(
    err: unknown,
    text = "Can't sync right now. New runs are kept on this phone until it works.",
    retry: () => void = sync
  ) {
    const reason = err instanceof ApiError ? err.message : 'No connection.';
    setSyncError({ text: `${text} (${reason})`, retry });
  }

  // Send any runs still waiting on this phone, then load user + recent runs. If one fails, the other still happens.
  async function sync() {
    setSyncError(null);
    await uploadPending();
    try {
      const [{ user: me }, { runs }] = await Promise.all([fetchCurrentUser(), fetchRuns()]);
      if (!me.onboarded && runStatusRef.current === 'idle') {
        router.replace('/welcome');
        return;
      }
      setUser(me);
      // Keep the runs already here: one may have been saved after the server made this list.
      setSavedRuns((prev) =>
        [...prev, ...runs.filter((r) => !prev.some((p) => p.id === r.id))].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)
        )
      );
    } catch (err) {
      // Only a rejected session signs you out, and never during a run. An outage doesn't.
      if (err instanceof ApiError && err.status === 401 && runStatusRef.current === 'idle') {
        clearStoredToken();
        router.replace('/login');
        return;
      }
      showSyncError(err);
    }
  }

  async function uploadPending() {
    if (uploadingRef.current) return;
    uploadingRef.current = true;
    setSyncError(null);
    try {
      for (let next = readPending()[0]; next; next = readPending()[0]) {
        setBusyText('Saving your run…');
        const { run, territory: terr } = await createRun(next);
        removePending(next.id);
        notifyRunSaved(run.title);
        setSavedRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
        setTerritoryRefresh((n) => n + 1);
        if (runStatusRef.current === 'idle') {
          setCompletedRun(run);
          setCompletedTerritory(terr ?? null);
        }
      }
    } catch (err) {
      showSyncError(err);
    } finally {
      uploadingRef.current = false;
      setBusyText(null);
    }
  }

  useEffect(() => {
    if (!getStoredToken()) {
      router.replace('/login');
      return;
    }
    // Signed in on this phone: open right away, because the network can take long outdoors
    setAuthReady(true);
    // A run that was cut off by a refresh or a closed tab comes back paused
    const draft = readDraft();
    if (draft) {
      runIdRef.current = draft.id;
      startedAtRef.current = draft.startedAt;
      needsResumeAnchorRef.current = true;
      setElapsedSeconds(draft.elapsedSeconds);
      setDistanceMeters(draft.distanceMeters);
      setCoordinates(draft.coordinates);
      setRunStatus('paused');
    }
    sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  // Back online: send what's waiting, but never interrupt a run in progress
  useEffect(() => {
    const onOnline = () => {
      if (runStatusRef.current === 'idle') sync();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  // Keep the run in progress on the phone: on every new point, and every 5 seconds without one
  useEffect(() => {
    if (runStatus === 'idle') return;
    saveDraft({
      id: runIdRef.current,
      startedAt: startedAtRef.current,
      elapsedSeconds,
      distanceMeters,
      coordinates,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runStatus, coordinates, Math.floor(elapsedSeconds / 5)]);

  // Load territory tiles for the part of the map you're looking at
  async function loadTerritory(bounds: MapBounds | null) {
    if (!bounds) return;
    const load = { bounds, at: Date.now() };
    territoryLoadRef.current = load;
    try {
      const data = await fetchTerritory(bounds);
      if (territoryLoadRef.current === load) setTerritory(data); // a slow older answer must not replace a newer one
    } catch {
      /* territory overlay is optional; ignore network errors */
    }
  }

  function handleViewportChange(bounds: MapBounds) {
    viewportRef.current = bounds;
    if (!showTerritory) return;
    // While the map follows you it moves with every GPS update, so small moves only reload every 30 seconds
    const last = territoryLoadRef.current;
    if (followRunner && last && Date.now() - last.at < TERRITORY_RELOAD_MS && !viewShifted(last.bounds, bounds)) return;
    loadTerritory(bounds);
  }

  useEffect(() => {
    if (showTerritory && authReady) loadTerritory(viewportRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTerritory, authReady, territoryRefresh]);

  // Tiles covered by the run in progress (live "claiming" feedback)
  const liveTiles = useMemo(
    () => (runStatus === 'idle' ? [] : routeTiles(coordinates)),
    [runStatus, coordinates]
  );

  // Keep phone screen awake while actively running
  useEffect(() => {
    let cancelled = false;

    async function acquireWakeLock() {
      if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release();
          return;
        }
        wakeLockRef.current = sentinel;
      } catch {
        // Wake lock unsupported or denied in low-battery mode
      }
    }

    function releaseWakeLock() {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    }

    function handleVisibility() {
      if (document.visibilityState === 'visible' && runStatus === 'running') {
        acquireWakeLock();
      }
    }

    if (runStatus === 'running') {
      acquireWakeLock();
      document.addEventListener('visibilitychange', handleVisibility);
    } else {
      releaseWakeLock();
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseWakeLock();
    };
  }, [runStatus]);

  // Elapsed time while actively running. Uses the clock, because phones slow down or stop timers in the background.
  useEffect(() => {
    if (runStatus !== 'running') return;
    const startedAt = Date.now() - elapsedSeconds * 1000;
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runStatus]);

  // Always-on GPS watch: the map follows you in real time before, during and after a run.
  // Distance is only added while status === 'running' and only from reasonably accurate fixes.
  useEffect(() => {
    if (!authReady) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice('GPS is not supported on this device/browser.');
      return;
    }
    if (!window.isSecureContext) {
      setGpsNotice('Phone GPS needs HTTPS. Open the app over https:// (see npm run dev:https).');
      return;
    }

    setGpsNotice('Searching for GPS…');

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const accuracy = Math.round(pos.coords.accuracy);
        const point: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        const now = pos.timestamp || Date.now();
        const running = runStatusRef.current === 'running';

        setGpsAccuracy(accuracy);
        const fix = { point, accuracy, timestamp: now };
        lastFixRef.current = fix;

        // Very poor fixes (cell-tower / Wi-Fi guesses) never move the marker once we have a better one
        if (accuracy > MAX_DISPLAY_ACCURACY_METERS && hasGoodFixRef.current) {
          setGpsNotice(`Weak GPS (±${accuracy}m) — move to open sky`);
          return;
        }
        if (accuracy <= MAX_DISPLAY_ACCURACY_METERS) hasGoodFixRef.current = true;
        setCurrentPosition(point);

        if (accuracy > MAX_ACCEPTABLE_ACCURACY_METERS) {
          setGpsNotice(
            running
              ? `Weak GPS (±${accuracy}m) — keep moving, point not counted`
              : `Weak GPS (±${accuracy}m) — go outside for a clearer signal`
          );
          return;
        }
        setGpsNotice(null);
        if (!running) return;

        // First usable sample after Start/Resume anchors the trail without adding jump distance
        if (!lastSampleRef.current || needsResumeAnchorRef.current) {
          lastSampleRef.current = { ...fix, anchor: true };
          needsResumeAnchorRef.current = false;
          setCoordinates((prev) => [...prev, point]);
          return;
        }

        const stepMeters = gpsStep(lastSampleRef.current, fix);
        if (stepMeters === null) return;
        lastSampleRef.current = { ...fix, anchor: stepMeters === 0 };
        setCoordinates((prev) => [...(stepMeters === 0 ? prev.slice(0, -1) : prev), point]);
        setDistanceMeters((prev) => prev + stepMeters);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsNotice('Location is blocked. Allow location for this site in your browser settings, then reload.');
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsNotice('GPS unavailable — turn on device Location (high accuracy).');
        } else {
          setGpsNotice('Still searching for GPS…');
        }
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
    );

    return () => navigator.geolocation.clearWatch(id);
  }, [authReady]);

  const avgPaceSecPerKm = useMemo(() => {
    if (distanceMeters < 10 || elapsedSeconds <= 0) return 0;
    return Math.round(elapsedSeconds / (distanceMeters / 1000));
  }, [distanceMeters, elapsedSeconds]);

  const calories = useMemo(() => {
    return Math.round((distanceMeters / 1000) * 68);
  }, [distanceMeters]);

  function handleStartRun() {
    // iPhones only share their compass after a tap and a yes
    const compass = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    compass?.requestPermission?.().catch(() => {});
    runIdRef.current = newRunId();
    startedAtRef.current = new Date().toISOString();
    setElapsedSeconds(0);
    setDistanceMeters(0);
    setCoordinates([]);
    lastSampleRef.current = null;
    needsResumeAnchorRef.current = false;
    const fix = lastFixRef.current;
    if (fix && fix.accuracy <= MAX_ACCEPTABLE_ACCURACY_METERS) {
      lastSampleRef.current = { ...fix, anchor: true };
      setCoordinates([fix.point]);
    }
    setFollowRunner(true);
    runStatusRef.current = 'running';
    setRunStatus('running');
    haptic(20);
  }

  function handlePauseRun() {
    haptic(12);
    setRunStatus('paused');
    needsResumeAnchorRef.current = true;
  }

  function handleResumeRun() {
    needsResumeAnchorRef.current = true;
    setFollowRunner(true);
    setRunStatus('running');
    haptic(20);
  }

  function handleStopRun() {
    haptic([30, 40, 30]);
    setShowAllStats(false);
    setRunStatus('idle');
    saveDraft(null);
    lastSampleRef.current = null;
    needsResumeAnchorRef.current = false;

    if (elapsedSeconds < 2 && distanceMeters < 5) {
      setCoordinates([]);
      setElapsedSeconds(0);
      setDistanceMeters(0);
      return;
    }

    const hour = new Date(startedAtRef.current).getHours();
    const timeLabel =
      hour < 11 ? 'Morning' : hour < 17 ? 'Afternoon' : hour < 21 ? 'Evening' : 'Night';
    // Onto the phone first, then online, so a failed save can be tried again
    addPending({
      id: runIdRef.current,
      createdAt: startedAtRef.current,
      title: `${timeLabel} Aura Run`,
      distanceMeters,
      durationSeconds: Math.max(1, elapsedSeconds),
      avgPaceSecPerKm,
      calories,
      mapStyle,
      auraTheme,
      coordinates,
    });
    if (user) uploadPending();
    else sync();
  }

  function handleLogout() {
    if (runStatus !== 'idle') return;
    clearStoredToken();
    router.replace('/login');
  }

  // Runs are listed without their routes, which are big. Each route is fetched once, when it's first needed.
  async function loadRoute(run: RunSession): Promise<[number, number][]> {
    const route = run.coordinates ?? routesRef.current.get(run.id) ?? (await fetchRun(run.id)).run.coordinates ?? [];
    routesRef.current.set(run.id, route);
    return route;
  }

  async function loadPastRunOnMap(run: RunSession) {
    if (runStatusRef.current !== 'idle') return;
    setShowHistoryDrawer(false);
    wantedRouteRef.current = run.id;
    setBusyText('Loading the route…');
    try {
      const route = await loadRoute(run);
      // The wait can be long: skip it if a run has started or another one was tapped
      if (route.length === 0 || runStatusRef.current !== 'idle' || wantedRouteRef.current !== run.id) return;
      // Stop following, or the next GPS update pulls the map away. A copy, so tapping the same run zooms to it again.
      setFollowRunner(false);
      setCoordinates([...route]);
    } catch (err) {
      if (wantedRouteRef.current !== run.id) return;
      showSyncError(err, "Couldn't load that route.", () => {
        setSyncError(null);
        loadPastRunOnMap(run);
      });
    } finally {
      if (wantedRouteRef.current === run.id) setBusyText(null);
    }
  }

  const mapTools = [
    {
      label: runStatus === 'idle' ? 'Saved runs' : 'Show whole route',
      onClick: () => {
        if (runStatus === 'idle') return setShowHistoryDrawer(true);
        setFollowRunner(false);
        setFitSignal((n) => n + 1);
      },
      node: <Route className="h-5 w-5" />,
    },
    runStatus === 'idle' && {
      label: showTerritory ? 'Hide territory' : 'Show territory',
      onClick: () => setShowTerritory((v) => !v),
      node: <Flag className={`h-5 w-5 ${showTerritory ? 'fill-white' : ''}`} />,
    },
    {
      label: is3D ? 'Switch to 2D' : 'Switch to 3D',
      onClick: () => setIs3D((v) => !v),
      node: <span className="text-sm font-bold">{is3D ? '2D' : '3D'}</span>,
    },
    {
      label: 'Center on me',
      onClick: () => setFollowRunner(true),
      node: <Navigation className={`h-5 w-5 ${followRunner ? 'fill-white' : ''}`} />,
    },
  ].map((b) => b && (
    <button
      key={b.label}
      type="button"
      aria-label={b.label}
      onClick={b.onClick}
      className="pointer-events-auto flex h-[52px] w-[52px] touch-manipulation items-center justify-center rounded-full bg-black/80 text-white shadow-lg ring-1 ring-white/10 active:scale-95"
    >
      {b.node}
    </button>
  ));
  const facing = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((bearing % 360) + 360) % 360) / 45) % 8];

  if (!authReady) {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-obsidian">
        <AuraLogo size="lg" />
        <p className="mt-4 text-xs tracking-[0.25em] text-zinc-400 uppercase">
          Syncing Runner Aura...
        </p>
      </main>
    );
  }

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-obsidian text-white">
      {/* Full-bleed OpenFreeMap Viewport */}
      <OpenFreeMapTracker
        coordinates={coordinates}
        currentPosition={currentPosition}
        mapStyle={mapStyle}
        auraTheme={auraTheme}
        isTracking={runStatus === 'running'}
        followRunner={followRunner}
        onUserPan={() => setFollowRunner(false)}
        is3D={is3D}
        northSignal={northSignal}
        fitSignal={fitSignal}
        onBearingChange={setBearing}
        territory={territory}
        showTerritory={showTerritory}
        liveTiles={liveTiles}
        onViewportChange={handleViewportChange}
      />

      {/* Top: live status pill (left) + compass (right) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto flex max-w-md items-start justify-between px-4 safe-top">
        <div className="glass-pill pointer-events-auto flex min-h-[40px] items-center gap-2 rounded-full px-3.5 text-[11px] font-semibold tracking-wide text-zinc-100">
          <span
            className={`h-2 w-2 rounded-full ${
              runStatus === 'running'
                ? 'animate-pulse bg-emerald-400'
                : runStatus === 'paused'
                ? 'bg-amber-400'
                : 'bg-cyan-400'
            }`}
          />
          {runStatus === 'running' ? 'RECORDING' : runStatus === 'paused' ? 'PAUSED' : 'READY'}
          {gpsAccuracy !== null && <span className="text-zinc-400">±{gpsAccuracy}m</span>}
          {runStatus !== 'idle' && <span className="text-cyan-300">· {liveTiles.length} tiles</span>}
        </div>

        <button
          type="button"
          onClick={() => setNorthSignal((n) => n + 1)}
          aria-label={`Map faces ${facing}. Reset to north`}
          className="pointer-events-auto relative flex h-[52px] w-[52px] touch-manipulation items-center justify-center rounded-full bg-black/80 text-xs font-bold shadow-lg ring-1 ring-white/10 active:scale-95"
        >
          <svg viewBox="0 0 48 48" aria-hidden="true" className="absolute inset-0" style={{ transform: `rotate(${-bearing}deg)` }}>
            {Array.from({ length: 12 }, (_, i) => (
              <path
                key={i}
                d={i % 3 ? 'M24 5v5' : 'M24 4l3.5 6h-7z'}
                transform={`rotate(${i * 30} 24 24)`}
                className={i % 3 ? 'stroke-zinc-400' : i === 0 ? 'fill-pink-500' : 'fill-white'}
              />
            ))}
          </svg>
          {facing}
        </button>
      </div>

      {/* Right-edge map tools; during a run they sit above the stats card */}
      {runStatus === 'idle' && (
        <div className="pointer-events-none absolute bottom-[240px] right-0 z-20 mx-auto flex w-full max-w-md justify-end px-4">
          <div className="flex flex-col gap-3">{mapTools}</div>
        </div>
      )}

      {/* Bottom dock */}
      <section
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 mx-auto flex max-w-md flex-col gap-2.5 px-3.5 ${
          runStatus === 'idle' ? 'safe-bottom' : ''
        }`}
      >
        {runStatus !== 'idle' && !showAllStats && <div className="mb-1 flex flex-col items-end gap-3">{mapTools}</div>}

        {runStatus === 'idle' && (busyText || syncError) && (
          <div className="flex justify-center">
            <div
              role="status"
              className="glass-pill pointer-events-auto inline-flex max-w-full items-center gap-3 rounded-2xl px-3 py-2 text-[11px] text-zinc-100"
            >
              {busyText ?? syncError?.text}
              {!busyText && (
                <button
                  type="button"
                  onClick={syncError?.retry}
                  className="min-h-[44px] shrink-0 touch-manipulation rounded-xl bg-white/10 px-4 text-sm font-semibold active:scale-[0.98]"
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        )}

        {showTerritory && (territory?.tooWide || territory?.truncated) && (
          <div className="flex justify-center">
            <div className="glass-pill inline-flex max-w-full items-center rounded-2xl px-3 py-2 text-[11px] text-zinc-200">
              Zoom in to see all tiles
            </div>
          </div>
        )}

        {gpsNotice && (
          <div className="flex justify-center">
            <div className="glass-pill pointer-events-auto inline-flex max-w-full items-center rounded-2xl border-amber-400/35 px-3 py-2 text-[11px] text-amber-200">
              {gpsNotice}
            </div>
          </div>
        )}

        {runStatus === 'idle' ? (
          <>
            {/* RUN chip / big START / SETTINGS */}
            <div className="pointer-events-auto grid grid-cols-3 items-end pb-1">
              <div className="flex flex-col items-center gap-1.5">
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowHistoryDrawer(true)}
                    aria-label="Activity: Run. Open saved runs"
                    className="flex h-16 w-16 touch-manipulation items-center justify-center rounded-full bg-zinc-800/90 text-white shadow-lg ring-1 ring-white/10 active:scale-95"
                  >
                    <PersonStanding className="h-7 w-7" />
                  </button>
                  <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 ring-2 ring-black">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                </div>
                <span className="text-xs font-bold tracking-wide text-white">RUN</span>
              </div>

              <button
                type="button"
                onClick={handleStartRun}
                aria-label="Start run"
                className="mx-auto flex h-[92px] w-[92px] touch-manipulation select-none items-center justify-center rounded-full bg-[#1414ff] text-xl font-extrabold tracking-wide text-white shadow-[0_0_0_6px_rgba(20,20,255,0.22),0_14px_40px_rgba(20,20,255,0.45)] transition active:scale-95"
              >
                START
              </button>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  aria-label="Settings"
                  className="flex h-16 w-16 touch-manipulation items-center justify-center rounded-full bg-zinc-800/90 text-white shadow-lg ring-1 ring-white/10 active:scale-95"
                >
                  <Settings className="h-7 w-7" />
                </button>
                <span className="text-xs font-bold tracking-wide text-white">SETTINGS</span>
              </div>
            </div>

            {/* Bottom tab bar */}
            <nav
              aria-label="Primary app navigation"
              className="pointer-events-auto -mx-3.5 grid grid-cols-5 border-t border-white/10 bg-black/90 px-2 pb-1 pt-2"
            >
              {[
                { label: 'Track', icon: <Circle className="h-6 w-6 fill-current" />, active: true, onClick: () => {} },
                { label: 'Runs', icon: <History className="h-6 w-6" />, active: false, onClick: () => setShowHistoryDrawer(true) },
                {
                  label: 'Zones',
                  icon: <Trophy className="h-6 w-6" />,
                  active: false,
                  onClick: () => setShowTerritorySheet(true),
                },
                {
                  label: 'Templates',
                  icon: <Sticker className="h-6 w-6" />,
                  active: false,
                  onClick: () => setShowTemplates(true),
                },
                { label: 'Profile', icon: <CircleUser className="h-6 w-6" />, active: false, onClick: () => setShowSettings(true) },
              ].map((t) => (
                <button
                  key={t.label}
                  type="button"
                  onClick={t.onClick}
                  aria-current={t.active ? 'page' : undefined}
                  className={`flex min-h-[56px] touch-manipulation flex-col items-center justify-center gap-1 text-xs font-medium ${
                    t.active ? 'text-white' : 'text-zinc-500 active:text-white'
                  }`}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </nav>
          </>
        ) : (
          <>
            <div className="pointer-events-auto rounded-[28px] border border-white/10 bg-black p-4">
              <div className="flex items-center justify-between">
                <Footprints aria-hidden="true" className="h-6 w-6 text-zinc-500" />
                <p role="timer" aria-label="Time" className="text-3xl font-semibold text-pink-500 tabular-nums">
                  {formatDuration(elapsedSeconds)}
                </p>
                <button
                  type="button"
                  onClick={() => setShowAllStats((v) => !v)}
                  aria-expanded={showAllStats}
                  aria-label={showAllStats ? 'Show fewer stats' : 'Show all stats'}
                  className="-m-2.5 flex h-11 w-11 touch-manipulation items-center justify-center"
                >
                  {showAllStats ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
                </button>
              </div>

              {showAllStats && (
                <div className="mt-5 text-center">
                  <p className="text-[clamp(64px,22vw,96px)] font-semibold leading-none tabular-nums">{formatDistanceKm(distanceMeters)}</p>
                  <p className="mt-1 text-sm text-zinc-400">Distance (km)</p>
                </div>
              )}
              <div className={`mt-3 grid text-center ${showAllStats ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {[
                  [formatPace(avgPaceSecPerKm), 'Pace (/km)'],
                  ...(showAllStats
                    ? [
                        [String(calories), 'Kcal'],
                        [String(liveTiles.length), 'Tiles'],
                      ]
                    : [[formatDistanceKm(distanceMeters), 'Distance (km)']]),
                ].map(([value, label]) => (
                  <div key={label}>
                    <p className={`font-semibold tabular-nums ${showAllStats ? 'text-3xl' : 'text-[40px] leading-tight'}`}>{value}</p>
                    <p className="text-sm text-zinc-400">{label}</p>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-center text-xs text-zinc-400">Keep the screen on. Locking the phone stops GPS.</p>
            </div>

            <div className="pointer-events-auto -mx-3.5 flex gap-2.5 rounded-t-[32px] bg-[#1c1c1e] px-5 pt-5 safe-bottom">
              <button
                type="button"
                onClick={runStatus === 'running' ? handlePauseRun : handleResumeRun}
                className="flex min-h-[64px] flex-1 touch-manipulation select-none items-center justify-center gap-2.5 rounded-full bg-[#1414ff] text-lg font-semibold active:scale-[0.98]"
              >
                {runStatus === 'running' ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-5 w-5 fill-current" />}
                {runStatus === 'running' ? 'Pause' : 'Resume'}
              </button>
              {runStatus === 'paused' && (
                <button
                  type="button"
                  onClick={handleStopRun}
                  className="flex min-h-[64px] flex-1 touch-manipulation select-none items-center justify-center gap-2.5 rounded-full border border-white/40 bg-[#303030] text-lg font-semibold active:scale-[0.98]"
                >
                  <Square className="h-4 w-4 fill-current" />
                  Finish
                </button>
              )}
            </div>
          </>
        )}
      </section>

      {/* Settings sheet: profile, map style, aura colour, sign out */}
      {showSettings && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/65 backdrop-blur-sm"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="glass-panel max-h-[88dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[30px] p-5 safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center gap-3">
              {user?.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.avatar} alt="" className="h-11 w-11 rounded-full object-cover" />
              ) : (
                <AuraLogo size="md" />
              )}
              <div className="min-w-0">
                <p className="truncate text-base font-bold">{user?.name || 'Runner'}</p>
                <p className="truncate text-xs text-zinc-400">{user?.email}</p>
              </div>
            </div>

            {user && (
              <div className="mt-4 divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.04]">
                {[
                  ['name', 'Name', user.name],
                  ['picture', 'Picture', user.avatar ? 'Added' : 'None'],
                  ['gender', 'Gender', user.gender ?? 'Not set'],
                  ['activities', 'Activities', user.activities.join(', ') || 'None'],
                  ['privacy', 'Privacy', user.isPublic ? 'Public' : 'Private'],
                  ...(user.phoneAvailable ? [['phone', 'Phone', user.phone ?? 'Not verified']] : []),
                ].map(([step, label, value]) => (
                  <Link key={step} href={`/welcome?edit=${step}`} className="flex min-h-[48px] touch-manipulation items-center gap-3 px-4 text-sm">
                    <span className="font-semibold">{label}</span>
                    <span className="min-w-0 flex-1 truncate text-right text-zinc-400">{value}</span>
                    <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-zinc-500" />
                  </Link>
                ))}
              </div>
            )}

            <h3 className="mt-5 text-xs font-semibold tracking-[0.18em] text-zinc-400 uppercase">Map style</h3>
            <div className="mt-2 grid grid-cols-2 gap-2.5">
              {OPENFREEMAP_STYLES.map((styleOpt) => {
                const selected = mapStyle === styleOpt.key;
                return (
                  <button
                    key={styleOpt.key}
                    type="button"
                    onClick={() => setMapStyle(styleOpt.key)}
                    className={`flex min-h-[52px] touch-manipulation items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-xs font-semibold transition active:scale-[0.98] ${
                      selected
                        ? 'border-cyan-400/70 bg-cyan-500/15 text-white'
                        : 'border-white/10 bg-white/[0.04] text-zinc-300'
                    }`}
                  >
                    <span>{styleOpt.label}</span>
                    {selected && <Check className="h-4 w-4 text-cyan-300" />}
                  </button>
                );
              })}
            </div>

            <h3 className="mt-5 text-xs font-semibold tracking-[0.18em] text-zinc-400 uppercase">Route colour</h3>
            <div className="mt-2 grid grid-cols-3 gap-2.5">
              {(Object.keys(AURA_THEMES) as AuraThemeKey[]).map((key) => {
                const item = AURA_THEMES[key];
                const selected = auraTheme === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setAuraTheme(key)}
                    className={`flex min-h-[72px] touch-manipulation flex-col items-center justify-center gap-2 rounded-2xl border text-[11px] font-semibold ${
                      selected ? 'border-white/70 bg-white/10' : 'border-white/10 bg-white/[0.04] text-zinc-300'
                    }`}
                  >
                    <span className={`h-6 w-6 rounded-full bg-gradient-to-tr ${item.badgeClass}`} />
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 border-t border-white/10 pt-3">
              {confirmLogout ? (
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfirmLogout(false)}
                    className="flex min-h-[48px] flex-1 touch-manipulation items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-sm font-semibold text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex min-h-[48px] flex-1 touch-manipulation items-center justify-center rounded-2xl border border-rose-400/40 bg-rose-500/20 text-sm font-semibold text-rose-200"
                  >
                    Confirm sign out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmLogout(true)}
                  className="flex min-h-[48px] w-full touch-manipulation items-center justify-center gap-2 rounded-2xl text-sm font-medium text-zinc-400 active:text-rose-300"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              )}
              <div className="mt-1 flex flex-wrap items-center justify-center">
                <Link href="/privacy" className="inline-flex min-h-[44px] touch-manipulation items-center px-3 text-xs text-zinc-400">
                  How we use your data
                </Link>
                <DeleteAccount
                  onDeleted={() => {
                    forgetUser(); // needs the sign-in to know whose data to remove
                    handleLogout();
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Slide-up Recent Runs Drawer */}
      {showHistoryDrawer && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 backdrop-blur-sm"
          onClick={() => setShowHistoryDrawer(false)}
        >
          <div
            className="glass-panel w-full max-w-md rounded-t-[32px] p-5 safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">Saved Aura Runs</h2>
                <p className="text-xs text-zinc-400">
                  Tap a past route to preview on OpenFreeMap
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryDrawer(false)}
                aria-label="Close"
                className="flex min-h-[44px] min-w-[44px] touch-manipulation items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[50dvh] space-y-2.5 overflow-y-auto overscroll-contain pr-1">
              {savedRuns.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-center text-xs text-zinc-400">
                  {user
                    ? 'No saved runs yet. Press Start Run to record your first route.'
                    : "Your runs haven't loaded yet."}
                </p>
              ) : (
                savedRuns.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => loadPastRunOnMap(run)}
                    className="flex min-h-[60px] w-full touch-manipulation items-center justify-between rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-left transition active:scale-[0.98] hover:border-cyan-400/40"
                  >
                    <div>
                      <p className="text-sm font-semibold text-white">{run.title}</p>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        {new Date(run.createdAt).toLocaleDateString()} · {run.mapStyle} map
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm font-bold text-cyan-300 tabular-nums">
                        {formatDistanceKm(run.distanceMeters)} km
                      </p>
                      <p className="font-mono text-[11px] text-zinc-400 tabular-nums">
                        {formatDuration(run.durationSeconds)} · {formatPace(run.avgPaceSecPerKm)}/km
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>

          </div>
        </div>
      )}

      {/* Post-Run Share Aura Summary Card */}
      {completedRun && (
        <PostRunAuraModal
          run={completedRun}
          runnerName={user?.name || 'Runner'}
          onClose={() => setCompletedRun(null)}
          territory={completedTerritory}
          onShareTemplates={() => {
            setShowTemplates(true);
          }}
        />
      )}

      {showTerritorySheet && (
        <TerritorySheet refreshKey={territoryRefresh} onClose={() => setShowTerritorySheet(false)} />
      )}

      {showTemplates && (
        <TemplatesSheet
          runs={savedRuns}
          initialRunId={completedRun?.id ?? savedRuns[0]?.id}
          loaded={user !== null}
          loadRoute={loadRoute}
          onClose={() => setShowTemplates(false)}
        />
      )}
    </div>
  );
}

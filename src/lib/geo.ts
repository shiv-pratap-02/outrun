export type OpenFreeMapStyleKey = 'dark' | 'fiord' | 'liberty' | 'positron';

export interface OpenFreeMapStyleOption {
  key: OpenFreeMapStyleKey;
  label: string;
  url: string;
}

export const OPENFREEMAP_STYLES: OpenFreeMapStyleOption[] = [
  {
    key: 'dark',
    label: 'Obsidian Dark',
    url: 'https://tiles.openfreemap.org/styles/dark',
  },
  {
    key: 'fiord',
    label: 'Fiord Night',
    url: 'https://tiles.openfreemap.org/styles/fiord',
  },
  {
    key: 'liberty',
    label: 'Liberty',
    url: 'https://tiles.openfreemap.org/styles/liberty',
  },
  {
    key: 'positron',
    label: 'Positron',
    url: 'https://tiles.openfreemap.org/styles/positron',
  },
];

export type AuraThemeKey = 'indigo-cyan' | 'magenta-amber' | 'emerald-cyan';

export const AURA_THEMES: Record<
  AuraThemeKey,
  {
    label: string;
    lineStart: string;
    lineEnd: string;
    glow: string;
    badgeClass: string;
  }
> = {
  'indigo-cyan': {
    label: 'Electric Aura',
    lineStart: '#6366F1',
    lineEnd: '#06B6D4',
    glow: 'rgba(99, 102, 241, 0.55)',
    badgeClass: 'from-indigo-500 via-violet-500 to-cyan-400',
  },
  'magenta-amber': {
    label: 'Sunset Pulse',
    lineStart: '#EC4899',
    lineEnd: '#F59E0B',
    glow: 'rgba(236, 72, 153, 0.55)',
    badgeClass: 'from-pink-500 via-rose-500 to-amber-400',
  },
  'emerald-cyan': {
    label: 'Neon Pace',
    lineStart: '#10B981',
    lineEnd: '#06B6D4',
    glow: 'rgba(16, 185, 129, 0.5)',
    badgeClass: 'from-emerald-400 via-teal-400 to-cyan-400',
  },
};

export function haversineMeters(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);

  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export interface GpsFix {
  point: [number, number];
  accuracy: number; // metres
  timestamp: number; // ms
  anchor?: boolean; // first point after Start or Resume, no distance counted from it yet
}

const MIN_STEP_METERS = 3;
const MAX_SPEED_MPS = 12; // ~43 km/h, faster is a GPS spike

/** Metres to add to the run for a new GPS fix. 0: it corrects the last point, so it takes its place. null: ignore it. */
export function gpsStep(last: GpsFix, fix: GpsFix): number | null {
  const meters = haversineMeters(last.point, fix.point);
  // A much better fix inside the first one's error range shows where you already were, not that you moved.
  // Only for the first point: later in a run this would throw away real distance.
  if (last.anchor && fix.accuracy * 2 <= last.accuracy && meters <= last.accuracy) return 0;
  const seconds = Math.max(0.5, (fix.timestamp - last.timestamp) / 1000);
  // Ignore drift inside the error circle and impossible GPS teleports
  const minStep = Math.max(MIN_STEP_METERS, Math.min(fix.accuracy * 0.4, 12));
  return meters < minStep || meters / seconds > MAX_SPEED_MPS ? null : meters;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatPace(secPerKm: number): string {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0 || secPerKm > 3600) {
    return '--:--';
  }
  const mins = Math.floor(secPerKm / 60);
  const secs = Math.round(secPerKm % 60);
  if (secs === 60) {
    return `${mins + 1}:00`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatDistanceKm(meters: number): string {
  return (Math.max(0, meters) / 1000).toFixed(2);
}

/** Must match CELL_DEG in src/server/territory.ts (~40m tiles). */
export const TERRITORY_CELL_DEG = 0.0004;

// shortcut: 5 tiles are about 200 m in India but only 110 m wide at 60° north, scale with latitude if it's used there
const PRIVACY_BLOCK_TILES = 5;

/**
 * Tells which tiles are too close to the start or finish to claim. Anyone can see claimed tiles, and people start at home.
 * It covers the fixed block of tiles the point is in and the 8 blocks around it. A circle around the point would have
 * the home in its middle, and an area that moves with every run would shrink to the home once you compare a few runs.
 */
export function nearRouteEnds(coords: [number, number][]): (ix: number, iy: number) => boolean {
  const block = (tile: number) => Math.floor(tile / PRIVACY_BLOCK_TILES);
  const ends = (coords.length ? [coords[0], coords[coords.length - 1]] : []).map(([lng, lat]) => [
    block(Math.floor(lng / TERRITORY_CELL_DEG)),
    block(Math.floor(lat / TERRITORY_CELL_DEG)),
  ]);
  return (ix, iy) => ends.some(([bx, by]) => Math.abs(block(ix) - bx) <= 1 && Math.abs(block(iy) - by) <= 1);
}

/** Tiles a route would claim if it ended here (live preview while running; the server is authoritative). */
export function routeTiles(coords: [number, number][]): [number, number][] {
  const seen = new Map<string, [number, number]>();
  const add = (lng: number, lat: number) => {
    const ix = Math.floor(lng / TERRITORY_CELL_DEG);
    const iy = Math.floor(lat / TERRITORY_CELL_DEG);
    seen.set(`${ix}:${iy}`, [ix, iy]);
  };
  for (let i = 0; i < coords.length; i++) {
    const p = coords[i];
    add(p[0], p[1]);
    if (i === 0) continue;
    const prev = coords[i - 1];
    if (haversineMeters(prev, p) > 400) continue;
    const steps = Math.ceil(
      (Math.max(Math.abs(p[0] - prev[0]), Math.abs(p[1] - prev[1])) / TERRITORY_CELL_DEG) * 2
    );
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      add(prev[0] + (p[0] - prev[0]) * t, prev[1] + (p[1] - prev[1]) * t);
    }
  }
  const hidden = nearRouteEnds(coords);
  return [...seen.values()].filter(([ix, iy]) => !hidden(ix, iy));
}

export function formatArea(m2: number): string {
  if (m2 >= 1_000_000) return `${(m2 / 1_000_000).toFixed(2)} km²`;
  return `${Math.round(m2).toLocaleString()} m²`;
}

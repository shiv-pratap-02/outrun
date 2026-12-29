/** Route geometry with no database access, so it can be tested on its own (loops.test.mjs). */
export type Pt = [number, number];

/** Points further apart than this are a gap in the GPS trail, not something that was run. */
export const MAX_GAP_METERS = 400;
const MAX_AVERAGE_MPS = 7; // ~25 km/h for the whole run, a marathon world record is under 6
const MIN_SPACING_METERS = 20;
const MIN_LOOP_METERS = 200;
const CROSS_METERS = 40; // about one tile: how close the route must come to its own path mid-run
const FINISH_METERS = 80; // how close the finish must be to the start

export function haversine(a: Pt, b: Pt): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * True when the route is too long for the time it claims. The 30 s covers a late first GPS fix on short runs.
 * A gap costs a fixed 400 m: free gaps would let a fake run claim tiles all over town.
 */
export function isTooFast(coords: Pt[], durationSeconds: number): boolean {
  let meters = 0;
  for (let i = 1; i < coords.length; i++) {
    meters += Math.min(haversine(coords[i - 1], coords[i]), MAX_GAP_METERS);
  }
  return meters > MAX_AVERAGE_MPS * (durationSeconds + 30);
}

/**
 * Every closed loop in the route, wherever it happens: each time the route comes back to its own path,
 * that loop is cut out and the rest carries on. A gap in the GPS trail can't be part of a loop.
 */
export function routeLoops(coords: Pt[]): Pt[][] {
  const loops: Pt[][] = [];
  let path: Pt[] = [];
  let along: number[] = []; // metres run up to each point of path
  for (const p of coords) {
    const step = path.length ? haversine(path[path.length - 1], p) : Infinity;
    if (step > MAX_GAP_METERS) {
      path = [p];
      along = [0];
      continue;
    }
    if (step < MIN_SPACING_METERS) continue;
    const total = along[along.length - 1] + step;
    const j = path.findIndex(
      (q, i) =>
        total - along[i] >= MIN_LOOP_METERS &&
        Math.abs(q[1] - p[1]) < 0.0004 && // cheap check first: 40 m of latitude
        haversine(q, p) <= CROSS_METERS
    );
    if (j >= 0) {
      loops.push([...path.slice(j), p]);
      path.length = along.length = j + 1;
      along.push(along[j] + haversine(path[j], p));
    } else {
      along.push(total);
    }
    path.push(p);
  }
  if (path.length && along[along.length - 1] >= MIN_LOOP_METERS && haversine(path[0], coords[coords.length - 1]) <= FINISH_METERS) {
    loops.push(path);
  }
  return loops;
}

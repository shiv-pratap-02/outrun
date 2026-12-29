import { nearRouteEnds } from '@/lib/geo';
import { sql } from './db';
import { MAX_GAP_METERS, haversine, isTooFast, routeLoops, type Pt } from './loops';

/** Must match TERRITORY_CELL_DEG in src/lib/geo.ts (~40m tiles). */
export const CELL_DEG = 0.0004;
const MAX_CELLS_PER_RUN = 6000;
const MAX_FILL_BOX_CELLS = 60000;
const PHONE_CLOCK_SLACK_MS = 5 * 60 * 1000;

type Cell = [number, number];

const key = (ix: number, iy: number) => `${ix}:${iy}`;
const toCell = (lng: number, lat: number): Cell => [Math.floor(lng / CELL_DEG), Math.floor(lat / CELL_DEG)];

function pointInPolygon(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pathCells(coords: Pt[]): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  const add = (lng: number, lat: number) => {
    if (cells.size >= MAX_CELLS_PER_RUN) return;
    const [ix, iy] = toCell(lng, lat);
    cells.set(key(ix, iy), [ix, iy]);
  };
  for (let i = 0; i < coords.length; i++) {
    const p = coords[i];
    add(p[0], p[1]);
    if (i === 0) continue;
    const prev = coords[i - 1];
    if (haversine(prev, p) > MAX_GAP_METERS) continue;
    const steps = Math.ceil((Math.max(Math.abs(p[0] - prev[0]), Math.abs(p[1] - prev[1])) / CELL_DEG) * 2);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      add(prev[0] + (p[0] - prev[0]) * t, prev[1] + (p[1] - prev[1]) * t);
    }
  }
  return cells;
}

export function loopInteriorCells(coords: Pt[]): Map<string, Cell> {
  const inside = new Map<string, Cell>();
  for (const loop of routeLoops(coords)) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of loop) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const [x0, y0] = toCell(minX, minY);
    const [x1, y1] = toCell(maxX, maxY);
    if (inside.size + (x1 - x0 + 1) * (y1 - y0 + 1) > MAX_FILL_BOX_CELLS) continue;
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        if (pointInPolygon((ix + 0.5) * CELL_DEG, (iy + 0.5) * CELL_DEG, loop)) inside.set(key(ix, iy), [ix, iy]);
      }
    }
  }
  return inside;
}

export function ownerColor(userId: string): string {
  let h = 2166136261;
  for (let i = 0; i < userId.length; i++) h = Math.imul(h ^ userId.charCodeAt(i), 16777619);
  return `hsl(${(h >>> 0) % 360}, 85%, 58%)`;
}

export interface ClaimSummary {
  claimed: number;
  stolen: number;
  refreshed: number;
  loop: boolean;
  loopBonus: number;
  note?: string; // why the run claimed nothing
}

/**
 * Claim tiles for a saved run. Ownership changes are written to Postgres.
 * A tile belongs to the run that ended last (pauses not counted), so a run that arrives late can't take tiles from a newer one.
 * Runs that can't be real claim nothing; the run itself is still saved.
 */
export async function claimForRun(
  run: { id: string; userId: string; coordinates: Pt[]; durationSeconds: number; createdAt: string },
  accountCreatedAt: string
): Promise<ClaimSummary> {
  const { userId, coordinates, durationSeconds } = run;
  const summary: ClaimSummary = { claimed: 0, stolen: 0, refreshed: 0, loop: false, loopBonus: 0 };
  if (coordinates.length < 2) return summary;
  if (isTooFast(coordinates, durationSeconds)) return { ...summary, note: 'Too fast for a run, so it claims no tiles.' };
  if (Date.parse(run.createdAt) < Date.parse(accountCreatedAt) - PHONE_CLOCK_SLACK_MS) {
    return { ...summary, note: 'This run is older than your account, so it claims no tiles.' };
  }
  const endedAt = new Date(Date.parse(run.createdAt) + durationSeconds * 1000).toISOString();
  const q = sql();
  // The run is already saved here, so of two overlapping runs sent at once at least one sees the other.
  const overlapping = await q`
    select 1 from runs where user_id = ${userId} and id <> ${run.id} and created_at < ${endedAt}::timestamptz
      and created_at + duration_seconds * interval '1 second' > ${run.createdAt}::timestamptz limit 1`;
  if (overlapping.length) {
    return { ...summary, note: 'You already have a run at that time, so this one claims no tiles.' };
  }

  const hidden = nearRouteEnds(coordinates);
  const all = new Map([...pathCells(coordinates)].filter(([, cell]) => !hidden(...cell)));
  for (const [k, v] of loopInteriorCells(coordinates)) {
    if (!all.has(k) && !hidden(...v)) {
      all.set(k, v);
      summary.loopBonus += 1;
    }
  }
  summary.loop = summary.loopBonus > 0;
  const cells = [...all.values()];
  if (cells.length === 0) {
    return { ...summary, note: 'Tiles near your start and finish are left out for your privacy, so this run claims none.' };
  }
  const ixs = cells.map((c) => c[0]);
  const iys = cells.map((c) => c[1]);

  const existing = await q`
    select t.ix, t.iy, t.owner_id, t.claimed_at < ${endedAt}::timestamptz as older from territory_cells t
    join unnest(${ixs}::int[], ${iys}::int[]) as u(ix, iy) on u.ix = t.ix and u.iy = t.iy`;
  const taken = new Map(existing.map((r) => [key(Number(r.ix), Number(r.iy)), r]));
  for (const k of all.keys()) {
    const t = taken.get(k);
    if (!t) summary.claimed += 1;
    else if (t.owner_id === userId) summary.refreshed += 1;
    else if (t.older) summary.stolen += 1;
  }

  await q`
    insert into territory_cells (ix, iy, owner_id, run_id, claimed_at)
    select u.ix, u.iy, ${userId}, ${run.id}, ${endedAt}::timestamptz from unnest(${ixs}::int[], ${iys}::int[]) as u(ix, iy)
    on conflict (ix, iy) do update set owner_id = excluded.owner_id, run_id = excluded.run_id, claimed_at = excluded.claimed_at
    where territory_cells.claimed_at < excluded.claimed_at`;
  return summary;
}

/** What others see instead of the name of someone who chose a private profile. */
const PRIVATE_NAME = 'Private runner';
const AREA_SQL_FACTOR = (CELL_DEG * 111320) ** 2;

export async function userTotals(userId: string): Promise<{ tiles: number; areaM2: number }> {
  const rows = await sql()`
    select count(*)::int as tiles,
           coalesce(sum(${AREA_SQL_FACTOR}::float8 * cos(radians((iy + 0.5) * ${CELL_DEG}::float8))), 0)::float8 as area
    from territory_cells where owner_id = ${userId}`;
  return { tiles: Number(rows[0].tiles), areaM2: Math.round(Number(rows[0].area)) };
}

/** The 20 runners with the most tiles, and your own place. */
export async function leaderboard(meId: string) {
  const rows = await sql()`
    with totals as (
      select owner_id, count(*)::int as tiles, sum(${AREA_SQL_FACTOR}::float8 * cos(radians((iy + 0.5) * ${CELL_DEG}::float8))) as area
      from territory_cells group by owner_id
    ), ranked as (
      select u.id, case when u.is_public or u.id = ${meId} then u.name else ${PRIVATE_NAME} end as name,
             coalesce(t.tiles, 0) as tiles, coalesce(t.area, 0)::float8 as area,
             row_number() over (order by coalesce(t.tiles, 0) desc, u.id) as rank, count(*) over () as runners
      from users u left join totals t on t.owner_id = u.id
    )
    select * from ranked where rank <= 20 or id = ${meId} order by rank`;
  const ranked = rows.map((r) => ({
    userId: String(r.id),
    name: String(r.name),
    color: ownerColor(String(r.id)),
    tiles: Number(r.tiles),
    areaM2: Math.round(Number(r.area)),
    mine: String(r.id) === meId,
    rank: Number(r.rank),
  }));
  return { leaders: ranked.filter((r) => r.rank <= 20), me: ranked.find((r) => r.mine) ?? null, totalRunners: Number(rows[0]?.runners ?? 0) };
}

export async function cellsInBounds(
  b: { minLng: number; minLat: number; maxLng: number; maxLat: number },
  meId: string,
  limit = 8000
) {
  const [x0, y0] = toCell(b.minLng, b.minLat);
  const [x1, y1] = toCell(b.maxLng, b.maxLat);
  const rows = await sql()`
    select ix, iy, owner_id from territory_cells
    where ix between ${x0} and ${x1} and iy between ${y0} and ${y1} limit ${limit}`;
  const ids = [...new Set(rows.map((r) => String(r.owner_id)))];
  const users = ids.length ? await sql()`
    select id, case when is_public or id = ${meId} then name else ${PRIVATE_NAME} end as name from users where id = any(${ids}::text[])` : [];
  const names = new Map(users.map((u) => [String(u.id), String(u.name)]));
  const owners = ids.map((id) => ({ userId: id, name: names.get(id) ?? 'Unknown', color: ownerColor(id), mine: id === meId }));
  const index = new Map(ids.map((id, i) => [id, i]));
  return {
    cellSize: CELL_DEG,
    owners,
    cells: rows.map((r) => [Number(r.ix), Number(r.iy), index.get(String(r.owner_id)) as number]),
    truncated: rows.length >= limit,
  };
}

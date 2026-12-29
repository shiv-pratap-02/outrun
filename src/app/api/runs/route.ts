import { createId, sql } from '@/server/db';
import { fail, handle, json, requireUser } from '@/server/http';
import { claimForRun, userTotals } from '@/server/territory';

export const dynamic = 'force-dynamic';

const MAX_RUNS_PER_DAY = 50; // enough for a phone that sends a week of waiting runs, too few to fill the database
const MAX_POINTS = 20000;

function mapRun(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    distanceMeters: Number(r.distance_meters),
    durationSeconds: Number(r.duration_seconds),
    avgPaceSecPerKm: Number(r.avg_pace_sec_per_km),
    calories: Number(r.calories),
    mapStyle: String(r.map_style),
    auraTheme: String(r.aura_theme),
    coordinates: r.coordinates as [number, number][],
    createdAt: new Date(r.created_at as string).toISOString(), // not String(): that drops the milliseconds
  };
}

export function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    if (!user) return fail('Unauthorized. Please sign in again.', 401);
    const id = new URL(req.url).searchParams.get('id');
    if (id) {
      const [row] = await sql()`select * from runs where id = ${id} and user_id = ${user.id}`;
      return row ? json({ run: mapRun(row) }) : fail('Run not found.', 404);
    }
    // No coordinates here: with every route included, the list outgrows Vercel's 4.5 MB response limit.
    // shortcut: at most 2,000 runs, over 5 years of daily runs. Load them in pages if someone gets there.
    const rows = await sql()`
      select id, user_id, title, distance_meters, duration_seconds, avg_pace_sec_per_km, calories, map_style, aura_theme, created_at
      from runs where user_id = ${user.id} order by created_at desc limit 2000`;
    return json({ runs: rows.map(mapRun) });
  });
}

export function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    if (!user) return fail('Unauthorized. Please sign in again.', 401);

    const b = await req.json().catch(() => ({}));
    const duration = Number(b.durationSeconds);
    const distance = Number(b.distanceMeters);
    if (!Number.isFinite(duration) || duration <= 0) return fail('Run duration must be greater than zero.', 400);
    if (!Number.isFinite(distance) || distance < 0) return fail('Run distance must be non-negative.', 400);

    const points: [number, number][] = Array.isArray(b.coordinates)
      ? b.coordinates
          .filter((p: unknown) => Array.isArray(p) && p.length >= 2 && Math.abs(Number(p[0])) <= 180 && Math.abs(Number(p[1])) <= 90)
          .map((p: number[]) => [Number(p[0]), Number(p[1])] as [number, number])
      : [];
    // A very long route keeps every 2nd or 3rd point, so its end isn't cut off
    const step = Math.ceil(points.length / MAX_POINTS);
    const coordinates = points.filter((_, i) => i % step === 0 || i === points.length - 1);

    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
    // The phone picks the id, so sending the same run again finds the saved one instead of adding a copy.
    const id = /^run_[a-z0-9]{8,40}$/.test(String(b.id)) ? String(b.id) : createId('run');
    // A run can arrive long after it was run, so it brings its own start time. It can't have ended in the future.
    const started = Date.parse(b.createdAt);
    const latestStart = Date.now() - duration * 1000;
    const createdAt = new Date(Number.isFinite(started) ? Math.min(started, latestStart) : latestStart).toISOString();
    // Counted and saved in one statement, so runs sent at the same moment can't slip past the limit. A run sent again doesn't count.
    const inserted = await sql()`
      with counted as (
        update users set
          runs_today = case when runs_today_from > now() - interval '1 day' then runs_today + 1 else 1 end,
          runs_today_from = case when runs_today_from > now() - interval '1 day' then runs_today_from else now() end
        where id = ${user.id} and not exists (select 1 from runs where id = ${id})
          and (runs_today_from is null or runs_today_from <= now() - interval '1 day' or runs_today < ${MAX_RUNS_PER_DAY})
        returning id
      )
      insert into runs (id, user_id, title, distance_meters, duration_seconds, avg_pace_sec_per_km, calories, map_style, aura_theme, coordinates, created_at)
      select ${id}, counted.id, ${String(b.title || 'Aura Run Session').trim().slice(0, 80)}, ${Math.round(distance)}::int,
             ${Math.round(duration)}::int, ${num(b.avgPaceSecPerKm)}::int, ${num(b.calories)}::int, ${String(b.mapStyle || 'dark').slice(0, 40)},
             ${String(b.auraTheme || 'indigo-cyan').slice(0, 40)}, ${JSON.stringify(coordinates)}::jsonb, ${createdAt}::timestamptz
      from counted
      on conflict (id) do nothing
      returning *`;
    const rows = inserted.length ? inserted : await sql()`select * from runs where id = ${id}`;
    if (!rows.length) return fail(`You've saved ${MAX_RUNS_PER_DAY} runs today. Please try again tomorrow.`, 429);
    if (rows[0].user_id !== user.id) return fail('This run id is already in use.', 409);

    // Claims use the saved run, so sending an id again can't bring a new route or date with it.
    const run = mapRun(rows[0]);
    const summary = await claimForRun(run, user.createdAt);
    const totals = await userTotals(user.id);
    return json({ run, territory: { ...summary, totalTiles: totals.tiles, totalAreaM2: totals.areaM2 } }, 201);
  });
}

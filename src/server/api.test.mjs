// The real API on a throwaway database. Run with: npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { signToken, verifyToken } from './auth.ts';

// The Neon driver talks to its database over fetch. These calls get their answers from a Postgres in memory.
const db = new PGlite();
test.after(() => db.close()); // left open, it ends the tests with an error
await db.exec('set max_parallel_workers_per_gather = 0'); // it has no helper processes and would wait for them forever
let outage = false;
const queries = [];
// Neon sends values as plain text and the driver converts them, so PGlite must not: text, numbers, dates, json, lists
const asText = Object.fromEntries([16, 20, 21, 23, 25, 114, 701, 1007, 1009, 1043, 1184, 1700, 3802].map((type) => [type, (v) => v]));
const texts = []; // numbers that were sent a code
const emails = (globalThis.emails = []); // filled by testSetup.mjs
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('https://verify.twilio.com/')) {
    const { To, Code } = Object.fromEntries(options.body);
    if (Code) return Response.json({ status: Code === '123456' ? 'approved' : 'pending' });
    texts.push(To);
    return Response.json({ status: 'pending' }, { status: To === '+910000000000' ? 400 : 201 });
  }
  if (outage) throw new Error('connect ECONNREFUSED db.localtest.invalid');
  const { query, params } = JSON.parse(options.body);
  queries.push(query);
  try {
    const r = await db.query(query, params, { rowMode: 'array', parsers: asText, serializers: asText });
    return Response.json({ command: '', rowCount: r.rows.length, fields: r.fields, rows: r.rows });
  } catch (e) {
    return Response.json({ message: e.message, code: e.code }, { status: 400 });
  }
};

const routes = {};
for (const path of ['auth/register', 'auth/login', 'auth/me', 'auth/phone', 'auth/reset', 'runs', 'territory', 'territory/leaderboard', 'health']) {
  routes[path] = await import(`../app/api/${path}/route.ts`);
}
async function call(method, path, { token, body } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const request = new Request(`http://test/api/${path}`, { method, headers, body: body && JSON.stringify(body) });
  const res = await routes[path.split('?')[0]][method](request);
  return { status: res.status, ...(await res.json()) };
}

const PASSWORD = 'long enough';
const signUp = (who, email = `${who}@example.test`, password = PASSWORD) => call('POST', 'auth/register', { body: { email, password } });
const saveProfile = (token, part) => call('PUT', 'auth/me', { token, body: { name: 'Someone', activities: [], isPublic: true, ...part } });
/** A runner with a public profile whose account is 30 days old. */
async function runner(name) {
  const { token, user } = await signUp(name);
  await saveProfile(token, { name });
  await db.query("update users set created_at = now() - interval '30 days' where id = $1", [user.id]);
  return { name, token };
}

const START = [81.63, 21.25];
const at = (x, y) => [START[0] + x / 103750, START[1] + y / 111320]; // metres east and north of START
const meters = (a, b) => Math.hypot((a[0] - b[0]) * 103750, (a[1] - b[1]) * 111320);
const line = (x0, x1, y) => Array.from({ length: Math.abs(x1 - x0) / 10 + 1 }, (_, i) => at(x0 + Math.sign(x1 - x0) * i * 10, y));
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
let ids = 0;
const run = (coordinates, startedAt, minutes = 20) => ({
  id: `run_test${String(++ids).padStart(8, '0')}`,
  title: 'Test run',
  distanceMeters: 3000,
  durationSeconds: minutes * 60,
  coordinates,
  createdAt: startedAt,
});
const save = async (who, body) => (await call('POST', 'runs', { token: who.token, body })).territory;
const won = (territory) => territory.claimed + territory.stolen;
async function tilesOf(owner, viewer, y) {
  const [minLng, minLat] = at(-1000, y - 1000);
  const [maxLng, maxLat] = at(4000, y + 1000);
  const d = await call('GET', `territory?${new URLSearchParams({ minLng, minLat, maxLng, maxLat })}`, { token: viewer.token });
  const index = d.owners.findIndex((o) => o.name === owner.name);
  return d.cells.filter((c) => c[2] === index).map(([ix, iy]) => [(ix + 0.5) * d.cellSize, (iy + 0.5) * d.cellSize]);
}

test('signing up and signing in', async () => {
  assert.equal((await signUp('sam')).status, 201);
  assert.equal((await signUp('sam')).status, 409);
  assert.equal((await signUp('shorty', 'shorty@example.test', '1234567')).status, 400);
  const signIn = (email, password) => call('POST', 'auth/login', { body: { email, password } });
  assert.equal((await signIn('sam@example.test', 'wrong password')).status, 401);
  assert.equal((await signIn('runner@shareaura.app', 'aura1234')).status, 401); // the public demo account
  const { status, token, user } = await signIn(' SAM@example.test ', PASSWORD);
  assert.equal(status, 200);
  assert.equal(user.password_hash ?? user.passwordHash, undefined);
  assert.equal((await call('GET', 'auth/me', { token })).user.onboarded, false);
});

test('the welcome answers are saved, and only the offered ones are accepted', async () => {
  const { token } = await signUp('wes');
  const answers = {
    name: 'Wes',
    avatar: `data:image/jpeg;base64,${Buffer.from('a picture').toString('base64')}`,
    gender: 'Prefer not to say',
    activities: ['Running', '5K/10K'],
    isPublic: false,
  };
  assert.equal((await saveProfile(token, answers)).status, 200);
  const { user } = await call('GET', 'auth/me', { token });
  assert.deepEqual(Object.fromEntries(Object.keys(answers).map((k) => [k, user[k]])), answers);
  assert.equal(user.onboarded, true);
  for (const bad of [
    { name: ' x ' },
    { name: 'x'.repeat(41) },
    { avatar: 'https://example.test/me.jpg' },
    { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { avatar: `data:image/jpeg;base64,${'A'.repeat(60_000)}` },
    { gender: 'x' },
    { activities: ['Running', 'x'] },
    { activities: 'Running' },
    { isPublic: 'no' },
  ]) {
    assert.equal((await saveProfile(token, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal((await call('PUT', 'auth/me', { token })).status, 400);
  assert.equal((await call('PUT', 'auth/me', { body: answers })).status, 401);
  assert.equal((await call('GET', 'auth/me', { token })).user.name, 'Wes');
});

test('a phone number counts only after the right code, and codes are limited', async (t) => {
  const { token, user } = await signUp('pia');
  const send = (body) => call('POST', 'auth/phone', { token, body });
  assert.equal((await send({ phone: '+919876543210' })).status, 503); // text messages aren't set up
  for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID']) process.env[key] = 'test';
  t.mock.method(console, 'error', () => {});

  assert.equal((await send({ phone: '9876543210' })).status, 400);
  const taps = await Promise.all([1, 2, 3].map(() => send({ phone: '+919876543210' })));
  assert.deepEqual(taps.map((r) => r.status).sort(), [200, 429, 429]);
  assert.equal(texts.length, 1);
  assert.equal((await send({ phone: '+919876543210', code: '000000' })).status, 400);
  assert.equal((await call('GET', 'auth/me', { token })).user.phone, null);
  assert.equal((await send({ phone: '+919876543210', code: '123456' })).status, 200);
  assert.equal((await call('GET', 'auth/me', { token })).user.phone, '+919876543210');

  const wait = (time) => db.query(`update users set phone_code_at = phone_code_at - interval '${time}' where id = $1`, [user.id]);
  for (let i = 2; i <= 5; i++) {
    await wait('31 seconds');
    assert.equal((await send({ phone: i === 2 ? '+910000000000' : '+919876543210' })).status, i === 2 ? 400 : 200);
  }
  await wait('1 hour');
  assert.equal((await send({ phone: '+919876543210' })).status, 429);
  await wait('1 day');
  assert.equal((await send({ phone: '+919876543210' })).status, 200);
});

test('a forgotten password can be replaced with a link that works once', async (t) => {
  const reset = (body) => call('POST', 'auth/reset', { body });
  const signIn = (password) => call('POST', 'auth/login', { body: { email: 'rae@example.test', password } });
  const { token: oldSignIn, user } = await signUp('rae');
  assert.equal((await reset({ email: 'rae@example.test' })).status, 503); // email isn't set up
  Object.assign(process.env, { MAIL_USER: 'app@example.test', MAIL_PASSWORD: 'abcd efgh' });
  assert.equal((await reset({ email: 'rae@example.test' })).status, 503); // the site's address isn't known
  process.env.VERCEL_PROJECT_PRODUCTION_URL = 'run.example.test';

  for (const nobody of ['nobody@example.test', 'runner@shareaura.app']) assert.equal((await reset({ email: nobody })).status, 200);
  assert.equal(emails.length, 0);
  await Promise.all([1, 2, 3].map(() => reset({ email: ' RAE@example.test ' })));
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to.address, 'rae@example.test');
  const linkIn = (email) => email.text.match(/https:\/\/run\.example\.test\/login#reset=(\S+)/)[1];
  const link = linkIn(emails[0]);

  const [id, expires, signature] = link.split('.');
  const other = (await signUp('roy')).user.id;
  for (const bad of ['', 'x', oldSignIn, `${other}.${expires}.${signature}`, `${id}.${Number(expires) + 9999}.${signature}`]) {
    assert.equal((await reset({ token: bad, password: 'brand new one' })).status, 400, bad);
  }
  assert.equal((await reset({ token: link, password: 'short' })).status, 400);
  assert.equal((await call('GET', 'auth/me', { token: link })).status, 401); // the link itself is no sign-in
  const twice = await Promise.all([1, 2].map(() => reset({ token: link, password: 'brand new one' })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await reset({ token: link, password: 'yet another one' })).status, 400);

  assert.equal((await call('GET', 'auth/me', { token: twice.find((r) => r.token).token })).user.id, user.id);
  assert.equal((await call('GET', 'auth/me', { token: oldSignIn })).status, 401); // other phones are signed out
  assert.deepEqual([(await signIn(PASSWORD)).status, (await signIn('brand new one')).status], [401, 200]);

  const wait = (time) => db.query(`update users set reset_email_at = reset_email_at - interval '${time}' where id = $1`, [user.id]);
  for (let i = 2; i <= 6; i++) {
    await wait('61 seconds');
    await reset({ email: 'rae@example.test' });
  }
  assert.equal(emails.length, 5);
  await wait('1 day');
  await reset({ email: 'rae@example.test' });
  assert.equal(emails.length, 6);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61 * 60_000 });
  assert.equal((await reset({ token: linkIn(emails[5]), password: 'brand new two' })).status, 400);
});

test('five sign-ups at once with one email make one account', async () => {
  const all = await Promise.all(Array.from({ length: 5 }, () => signUp('twin')));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
});

test('altered, expired and missing sign-ins are refused', async (t) => {
  const token = signToken({ id: 'usr_1', email: 'a@example.test', name: 'A' }, 'hash');
  assert.equal(verifyToken(token).sub, 'usr_1');
  const [head, body, signature] = token.split('.');
  const other = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), sub: 'usr_2' })).toString('base64url');
  assert.equal(verifyToken(`${head}.${other}.${signature}`), null);
  assert.equal((await call('GET', 'runs')).status, 401);
  const day = 24 * 3_600_000;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 89 * day });
  assert.equal(verifyToken(token).sub, 'usr_1');
  t.mock.timers.setTime(Date.now() + 2 * day);
  assert.equal(verifyToken(token), null);
});

test('production refuses a missing or example secret', () => {
  const good = process.env.AUTH_SECRET;
  for (const bad of ['', 'change-me']) {
    process.env.AUTH_SECRET = bad;
    assert.throws(() => signToken({ id: 'usr_1', email: '', name: '' }, 'hash'), /AUTH_SECRET/);
  }
  process.env.AUTH_SECRET = good;
});

test('sending the same run twice saves it once, and only its owner can open it', async () => {
  const [ann, ben] = [await runner('ann'), await runner('ben')];
  const mine = run(line(0, 3000, 0), hoursAgo(5));
  assert.ok(won(await save(ann, mine)) > 40);
  assert.equal(won(await save(ann, { ...mine, coordinates: line(0, 3000, 5000) })), 0);
  const { runs } = await call('GET', 'runs', { token: ann.token });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].createdAt, mine.createdAt);
  assert.equal('coordinates' in runs[0], false); // routes would make the list too big to load
  const open = (who) => call('GET', `runs?id=${mine.id}`, { token: who.token });
  assert.deepEqual((await open(ann)).run.coordinates, mine.coordinates);
  assert.equal((await open(ben)).status, 404);
  assert.notEqual((await call('POST', 'runs', { token: ben.token, body: mine })).status, 201);
});

test('a 100 km run keeps its whole route', async () => {
  const lee = await runner('lee');
  const route = Array.from({ length: 25_001 }, (_, i) => at(i * 4, 150000));
  const ultra = run(route, hoursAgo(30), 12 * 60);
  assert.ok(won(await save(lee, ultra)) > 2300); // about 2,500 tiles of 40 m, without the hidden ends
  const saved = (await call('GET', `runs?id=${ultra.id}`, { token: lee.token })).run.coordinates;
  assert.ok(saved.length <= 20_001);
  assert.deepEqual([saved[0], saved.at(-1)], [route[0], route.at(-1)]);
  assert.ok(saved.every((p, i) => !i || meters(p, saved[i - 1]) < 10));
});

test('a year of daily runs is all in the list, newest first', async () => {
  const { token } = await runner('uma');
  await db.exec("insert into runs (id, user_id, title, distance_meters, duration_seconds, created_at) select 'run_daily' || g, id, 'Day ' || g, 5000, 1800, now() - g * interval '1 day' from users, generate_series(1, 365) g where name = 'uma'");
  const { runs } = await call('GET', 'runs', { token });
  assert.deepEqual([runs.length, runs[0].title, runs.at(-1).title], [365, 'Day 1', 'Day 365']);
});

test('the leaderboard shows the top 20 and your own place', async () => {
  const vic = await runner('vic');
  // 25 runners far ahead of everyone else, with 5,001 to 5,025 tiles; the last two own the same number
  await db.exec(`insert into users (id, name, email, password_hash, is_public) select 'usr_top' || lpad(g::text, 2, '0'), 'Top ' || g, 'top' || g, '', true from generate_series(1, 26) g;
    insert into territory_cells (ix, iy, owner_id) select x, -g, 'usr_top' || lpad(g::text, 2, '0') from generate_series(1, 26) g, generate_series(1, 5000 + least(g, 25)) x`);
  const { leaders, me, totalRunners } = await call('GET', 'territory/leaderboard', { token: vic.token });
  assert.deepEqual(leaders.map((l) => l.name), ['Top 25', 'Top 26', ...Array.from({ length: 18 }, (_, i) => `Top ${24 - i}`)]);
  assert.deepEqual(leaders.map((l) => l.rank), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.deepEqual([leaders[0].tiles, leaders[2].tiles, me.name, me.tiles, me.mine], [5025, 5024, 'vic', 0, true]);
  const { rows } = await db.query("select count(*)::int n, (select count(*)::int from users u where (select count(*) from territory_cells where owner_id = u.id) > 0) ahead from users");
  assert.equal(totalRunners, rows[0].n);
  assert.ok(me.rank > rows[0].ahead && me.rank <= rows[0].n);
  await db.exec("delete from territory_cells where owner_id like 'usr_top%'; delete from users where id like 'usr_top%'");
});

test('an account can save 50 new runs a day', async () => {
  const [max, ned] = [await runner('max'), await runner('ned')];
  const runs = Array.from({ length: 55 }, (_, i) => run([], hoursAgo(i + 1)));
  const send = (who, body) => call('POST', 'runs', { token: who.token, body });
  const sent = await Promise.all(runs.map((r) => send(max, r)));
  assert.equal(sent.filter((r) => r.status === 201).length, 50);
  const late = sent.findIndex((r) => r.status !== 201);
  assert.equal(sent[late].status, 429);
  assert.equal((await send(max, runs[sent.findIndex((r) => r.status === 201)])).status, 201); // sent again, not a new run
  assert.equal((await send(ned, run([], hoursAgo(1)))).status, 201);
  await db.query("update users set runs_today_from = runs_today_from - interval '1 day' where name = 'max'");
  assert.equal((await send(max, runs[late])).status, 201);
});

test('a new server leaves a finished database alone and completes an older one', async () => {
  const startServer = async (n) => {
    queries.length = 0;
    await (await import(`./db.ts?server=${n}`)).ensureSchema();
    return queries.filter((q) => /^\s*(create|alter)/.test(q)).length;
  };
  assert.equal(await startServer(1), 0);
  await db.exec('alter table users drop column reset_emails, drop column reset_email_at');
  assert.ok((await startServer(2)) > 0);
  assert.equal(await startServer(3), 0);
  assert.equal((await call('POST', 'runs', { token: (await runner('oli')).token, body: run([], hoursAgo(1)) })).status, 201);
});

test('a tile belongs to the newest run, whenever that run arrives', async () => {
  const [cat, dan] = [await runner('cat'), await runner('dan')];
  const first = run(line(0, 3000, 10000), hoursAgo(50));
  const tiles = won(await save(cat, first));
  assert.equal((await save(dan, run(line(0, 3000, 10000), hoursAgo(40)))).stolen, tiles);
  assert.equal(won(await save(cat, first)), 0);
  assert.equal(won(await save(cat, run(line(0, 3000, 10000), hoursAgo(45)))), 0);
  assert.equal((await tilesOf(dan, cat, 10000)).length, tiles);
  const { leaders } = await call('GET', 'territory/leaderboard', { token: cat.token });
  assert.equal(leaders.find((l) => l.name === 'dan').tiles, tiles);
});

test('a private name is hidden from everyone else', async () => {
  const [hal, ivy] = [await runner('hal'), await runner('ivy')];
  await save(hal, run(line(0, 3000, 110000), hoursAgo(30)));
  await saveProfile(hal.token, { name: 'hal', isPublic: false });
  const names = async (viewer) => (await call('GET', 'territory/leaderboard', { token: viewer.token })).leaders.map((l) => l.name);
  assert.equal((await names(ivy)).includes('hal'), false);
  assert.equal((await names(hal)).includes('hal'), true);
  assert.equal((await tilesOf(hal, ivy, 110000)).length, 0);
  assert.ok((await tilesOf({ name: 'Private runner' }, ivy, 110000)).length > 30);
  assert.ok((await tilesOf(hal, hal, 110000)).length > 30);
});

test('deleting an account removes everything of that person and nothing else', async () => {
  const [jon, kim] = [await runner('jon'), await runner('kim')];
  const tiles = won(await save(jon, run(line(0, 3000, 130000), hoursAgo(30))));
  assert.ok(won(await save(kim, run(line(0, 3000, 140000), hoursAgo(30)))) > 0);
  const { id } = (await call('GET', 'auth/me', { token: jon.token })).user;
  const remove = (token, password) => call('DELETE', 'auth/me', { token, body: { password } });
  const left = async () => {
    const q = 'select (select count(*) from users where id = $1)::int u, (select count(*) from runs where user_id = $1)::int r, (select count(*) from territory_cells where owner_id = $1)::int t';
    return Object.values((await db.query(q, [id])).rows[0]);
  };

  assert.equal((await remove(jon.token, 'wrong password')).status, 403);
  assert.equal((await call('DELETE', 'auth/me', { token: jon.token })).status, 403);
  assert.equal((await remove(undefined, PASSWORD)).status, 401);
  assert.deepEqual(await left(), [1, 1, tiles]);

  assert.equal((await remove(jon.token, PASSWORD)).status, 200);
  assert.deepEqual(await left(), [0, 0, 0]);
  assert.equal((await call('GET', 'auth/me', { token: jon.token })).status, 401);
  assert.equal((await call('POST', 'auth/login', { body: { email: 'jon@example.test', password: PASSWORD } })).status, 401);
  assert.equal((await call('GET', 'runs', { token: kim.token })).runs.length, 1);
  assert.ok((await tilesOf(kim, kim, 140000)).length > 0);
  assert.equal((await save(kim, run(line(0, 3000, 130000), hoursAgo(20)))).claimed, tiles); // free again, not stolen
  assert.equal((await signUp('jon')).status, 201);
});

test('strangers see no tiles near the start or finish', async () => {
  const [eve, fay] = [await runner('eve'), await runner('fay')];
  for (const [i, end] of [3000, 2500, -900].entries()) await save(eve, run(line(0, end, 20000), hoursAgo(60 - i)));
  const visible = await tilesOf(eve, fay, 20000);
  assert.ok(visible.length > 30);
  for (const tile of visible) assert.ok(meters(tile, at(0, 20000)) > 180);
});

test('driving and fake runs win nothing', async () => {
  const gus = await runner('gus');
  const drive = await save(gus, run(line(0, 36000, 30000), hoursAgo(90), 60));
  assert.equal(won(drive), 0);
  assert.match(drive.note, /Too fast/);
  const scattered = Array.from({ length: 3000 }, (_, i) => at((i % 60) * 450, 40000 + Math.floor(i / 60) * 450));
  assert.equal(won(await save(gus, run(scattered, hoursAgo(80), 240))), 0);

  assert.ok(won(await save(gus, run(line(0, 3000, 70000), hoursAgo(70)))) > 0);
  const atTheSameTime = [1, 2, 3, 4].map((i) => save(gus, run(line(0, 3000, 70000 + i * 3000), hoursAgo(70))));
  assert.deepEqual((await Promise.all(atTheSameTime)).map(won), [0, 0, 0, 0]);
  assert.ok(won(await save(gus, run(line(0, 3000, 90000), new Date(Date.now() - 69 * 3_600_000).toISOString()))) > 0);

  const { token } = await signUp('newbie');
  assert.match((await save({ token }, run(line(0, 3000, 95000), hoursAgo(70)))).note, /older than your account/);
});

test('an outage is reported without giving away details', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal((await call('GET', 'health')).status, 200);
  outage = true;
  const [health, login] = [await call('GET', 'health'), await call('POST', 'auth/login', { body: { email: 'sam@example.test', password: PASSWORD } })];
  outage = false;
  assert.equal(health.status, 503);
  assert.equal(login.status, 500);
  assert.doesNotMatch(JSON.stringify([health, login]), /localtest|ECONN/);
});

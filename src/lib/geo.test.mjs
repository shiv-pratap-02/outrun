// Run with: npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { gpsStep, haversineMeters, nearRouteEnds, routeTiles, TERRITORY_CELL_DEG } from './geo.ts';

// Runs GPS fixes through gpsStep the way the tracking page does. Each fix: [metres east, accuracy], one per second.
const distance = (fixes) => {
  const [first, ...rest] = fixes.map(([x, accuracy], i) => ({
    point: [81.63 + x / 103750, 21.25],
    accuracy,
    timestamp: i * 1000,
  }));
  let last = { ...first, anchor: true };
  let total = 0;
  for (const fix of rest) {
    const step = gpsStep(last, fix);
    if (step === null) continue;
    last = { ...fix, anchor: step === 0 };
    total += step;
  }
  return total;
};
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= expected * 0.02, `${actual} is not close to ${expected}`);
const still = (n) => Array.from({ length: n }, () => [0, 6]);
const running = (n, accuracy) => Array.from({ length: n + 1 }, (_, i) => [i * 4, accuracy(i)]);

test('standing still after a poor first fix adds nothing', () => {
  assert.equal(distance([[70, 70], ...still(20)]), 0);
  assert.equal(distance([[70, 70], [45, 45], [25, 30], ...still(20)]), 0);
});

test('a normal run is counted in full, also when the accuracy jumps around', () => {
  near(distance(running(500, () => 6)), 2000);
  near(distance(running(500, (i) => (i % 2 ? 5 : 14))), 2000);
  near(distance(running(500, (i) => (i % 3 ? 44 : 12))), 2000);
});

test('one GPS spike adds nothing', () => {
  assert.equal(distance([[0, 6], [0, 6], [300, 6], ...still(5)]), 0);
});

test('tiles near home are never claimed, and what is missing does not point to the door', () => {
  const at = (x, y) => [81.63 + x / 103750, 21.25 + y / 111320];
  const middle = ([ix, iy]) => [(ix + 0.5) * TERRITORY_CELL_DEG, (iy + 0.5) * TERRITORY_CELL_DEG];
  const hiddenAreas = new Set();
  for (let i = 0; i < 100; i++) {
    const home = at((i % 10) * 4, Math.floor(i / 10) * 4); // 100 doors, 4 m apart
    const run = Array.from({ length: 401 }, (_, m) => [home[0] + (m * 5) / 103750, home[1]]); // 2 km east
    const tiles = routeTiles(run);
    assert.ok(tiles.length > 25);
    for (const tile of tiles) for (const end of [run[0], run[400]]) assert.ok(haversineMeters(middle(tile), end) > 180);
    const hidden = nearRouteEnds([home, home]);
    const [hx, hy] = home.map((d) => Math.floor(d / TERRITORY_CELL_DEG));
    let area = '';
    for (let x = hx - 25; x < hx + 25; x++) for (let y = hy - 25; y < hy + 25; y++) if (hidden(x, y)) area += `${x}:${y} `;
    hiddenAreas.add(area);
  }
  assert.ok(hiddenAreas.size <= 4, `${hiddenAreas.size} different areas`);
  assert.deepEqual(routeTiles([]), []);
});

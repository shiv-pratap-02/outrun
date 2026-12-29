// Run with: npm test (needs Node 22.18 or newer, which reads .ts files directly)
import assert from 'node:assert/strict';
import test from 'node:test';
import { isTooFast, routeLoops } from './loops.ts';

const HOME = [81.63, 21.25];
const at = (x, y) => [HOME[0] + x / 103750, HOME[1] + y / 111320]; // metres east and north of HOME
const line = (x0, y0, x1, y1, step = 5) => {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step);
  return Array.from({ length: n + 1 }, (_, i) => at(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n));
};
// A circle that starts and ends at its west edge (x, y).
const circle = (x, y, r, step = 5) => {
  const n = Math.ceil((2 * Math.PI * r) / step);
  return Array.from({ length: n + 1 }, (_, i) => at(x + r - r * Math.cos((i / n) * 2 * Math.PI), y + r * Math.sin((i / n) * 2 * Math.PI)));
};
const area = (loop) =>
  Math.abs(loop.reduce((sum, [x, y], i) => {
    const [x2, y2] = loop[(i + 1) % loop.length];
    return sum + ((x - HOME[0]) * (y2 - HOME[1]) - (x2 - HOME[0]) * (y - HOME[1])) * 103750 * 111320;
  }, 0)) / 2;
const areas = (route) => routeLoops(route).map(area);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < expected * 0.15, `${actual} is not close to ${expected}`);

test('a loop that finishes at its start is claimed once', () => {
  const found = areas(circle(0, 0, 500));
  near(found.reduce((a, b) => a + b, 0), Math.PI * 500 ** 2);
});

test('circling a park mid-run counts, without finishing where the run started', () => {
  const found = areas([...line(0, 0, 1000, 0), ...circle(1000, 0, 200)]);
  assert.equal(found.length, 1);
  near(found[0], Math.PI * 200 ** 2);
});

test('two parks and the big loop around them all count', () => {
  const route = [
    ...line(0, 0, 1000, 0), ...circle(1000, 0, 150), ...line(1000, 0, 2000, 0),
    ...line(2000, 0, 2000, -1500), ...line(2000, -1500, 0, -1500), ...line(0, -1500, 0, 0),
  ];
  const found = areas(route).sort((a, b) => b - a);
  near(found[0], 2000 * 1500);
  near(found[1], Math.PI * 150 ** 2);
});

test('there and back on one road encloses nothing worth claiming', () => {
  const total = areas([...line(0, 0, 1500, 0), ...line(1500, 8, 0, 8)]).reduce((a, b) => a + b, 0);
  assert.ok(total < 1500 * 10, `${total}`);
});

test('a few far-apart points are not a loop', () => {
  assert.deepEqual(routeLoops(circle(0, 0, 5000, 3900)), []);
});

test('empty and one-point routes are fine', () => {
  assert.deepEqual(routeLoops([]), []);
  assert.deepEqual(routeLoops([HOME]), []);
  assert.equal(isTooFast([], 1), false);
});

test('speed check allows running and refuses driving', () => {
  const tenKm = line(0, 0, 10000, 0);
  assert.equal(isTooFast(tenKm, 50 * 60), false);
  assert.equal(isTooFast(tenKm, 27 * 60), false); // close to the world record
  assert.equal(isTooFast(tenKm, 5 * 60), true);
  assert.equal(isTooFast(line(0, 0, 36000, 0), 60 * 60), true);
});

test('gaps in the trail: one ride mid-run is fine, points scattered over town are not', () => {
  assert.equal(isTooFast([...line(0, 0, 2000, 0), ...line(9000, 0, 11000, 0)], 20 * 60), false);
  assert.equal(isTooFast(Array.from({ length: 1000 }, (_, i) => at((i % 30) * 500, Math.floor(i / 30) * 500)), 20 * 60), true);
});

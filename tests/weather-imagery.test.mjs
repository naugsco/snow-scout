import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weatherTilePlan, sourceRow, MERCATOR_LIMIT } from '../js/weather-imagery.js';
const rad = degrees => degrees * Math.PI / 180;

test('world overview uses exactly four tiles and preserves Mercator coverage', () => {
  const p = weatherTilePlan();
  assert.equal(p.tiles.length, 4); assert.equal(p.level, 1);
  assert.deepEqual(p.tiles.map(t => [t.x, t.y]), [[0, 0], [1, 0], [0, 1], [1, 1]]);
  assert.ok(Math.abs(p.north - MERCATOR_LIMIT) < 1e-12);
  assert.equal(p.west, -Math.PI); assert.equal(p.east, Math.PI);
});
test('regional refinement stays within source zoom and request budgets', () => {
  const rectangle = { west: rad(-123.1), east: rad(-122.7), south: rad(49.9), north: rad(50.3) };
  const weather = weatherTilePlan(rectangle, 6), radar = weatherTilePlan(rectangle, 7, 4);
  assert.equal(weather.level, 6); assert.ok(weather.tiles.length <= 12);
  assert.equal(radar.level, 7); assert.ok(radar.tiles.length <= 4);
  assert.ok(weather.west <= rectangle.west && weather.east >= rectangle.east);
  assert.ok(weather.south <= rectangle.south && weather.north >= rectangle.north);
});
test('dateline views request wrapped tile coordinates and a crossing rectangle', () => {
  const p = weatherTilePlan({ west: rad(170), east: rad(-170), south: rad(-10), north: rad(10) }, 6);
  assert.ok(p.east > Math.PI); assert.ok(p.west > 0);
  assert.ok(p.tiles.every(t => t.x >= 0 && t.x < 2 ** p.level));
  assert.ok(p.tiles.some(t => t.x === 0));
  assert.ok(p.tiles.some(t => t.x === 2 ** p.level - 1));
});
test('geographic image rows are sampled at Mercator latitude, north-up', () => {
  const p = weatherTilePlan();
  assert.equal(sourceRow(p, 0, 256), 256);
  assert.ok(Math.abs(sourceRow(p, rad(60), 256) - 148.6846) < 0.01);
  assert.ok(sourceRow(p, rad(60), 256) < sourceRow(p, rad(30), 256));
  assert.ok(sourceRow(p, rad(30), 256) < sourceRow(p, rad(-30), 256));
  assert.equal(sourceRow(p, -MERCATOR_LIMIT, 256), 511);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createWeatherTileLoader } from '../js/weather-tile-loader.js';
const png = (control = 'max-age=60') => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png', 'cache-control': control } });

test('fresh cache hits bypass an exhausted rolling allowance; uncached requests wait', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const calls = [];
  const loader = createWeatherTileLoader({ limit: 1, fetchImpl: async url => { calls.push(url); return png(); } });
  t.after(() => loader.destroy());
  const first = await loader.load('a');
  const waiting = loader.load('b');
  assert.equal(await loader.load('a'), first);
  assert.deepEqual(calls, ['a']);
  t.mock.timers.tick(59999); await setImmediate(); assert.equal(calls.length, 1);
  t.mock.timers.tick(1); await waiting; assert.deepEqual(calls, ['a', 'b']);
});

test('OpenWeather pacing evenly spaces real requests and serves queued foreground work first', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const calls = [];
  const loader = createWeatherTileLoader({ spacingMs: 1600, limit: 40, fetchImpl: async url => { calls.push({ url, at: Date.now() }); return png('no-store'); } });
  t.after(() => loader.destroy());
  await loader.load('first'); await setImmediate();
  const background = loader.load('background', { priority: 2 });
  const foreground = loader.load('foreground');
  const abort = new AbortController();
  const cancelled = loader.load('stale-view', { signal: abort.signal });
  const rejected = assert.rejects(cancelled, { name: 'AbortError' }); abort.abort(); await rejected;
  t.mock.timers.tick(1599); await setImmediate(); assert.equal(calls.length, 1);
  t.mock.timers.tick(1); await foreground;
  t.mock.timers.tick(1600); await background;
  assert.deepEqual(calls, [{ url: 'first', at: 100000 }, { url: 'foreground', at: 101600 }, { url: 'background', at: 103200 }]);
});

test('shared in-flight tiles survive one consumer cancelling, without duplicate network calls', async t => {
  let release, calls = 0;
  const loader = createWeatherTileLoader({ fetchImpl: async () => { calls++; return new Promise(resolve => { release = () => resolve(png()); }); } });
  t.after(() => loader.destroy());
  const abort = new AbortController();
  const a = loader.load('same', { signal: abort.signal }), b = loader.load('same');
  const rejected = assert.rejects(a, { name: 'AbortError' }); abort.abort(); await rejected;
  release(); assert.equal((await b).size, 3); assert.equal(calls, 1);
});

test('no-store responses are never retained, cache bytes stay bounded, and HTTP failures are not retried', async t => {
  let calls = 0;
  const loader = createWeatherTileLoader({ maxBytes: 4, fetchImpl: async url => { calls++; return url === 'bad' ? new Response(null, { status: 429 }) : png(url === 'private' ? 'no-store' : 'max-age=60'); } });
  t.after(() => loader.destroy());
  const privateTile = await loader.load('private'); assert.equal(loader.freshUntil(privateTile), 0);
  await loader.load('private'); assert.equal(calls, 2);
  await loader.load('a'); await loader.load('b');
  assert.equal(loader.stats().cached, 1); assert.equal(loader.stats().bytes, 3);
  await loader.load('a'); assert.equal(calls, 5);
  await assert.rejects(loader.load('bad'), /HTTP 429/); assert.equal(calls, 6);
});

test('cache freshness honors Age and expired responses require a new request', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  let calls = 0;
  const loader = createWeatherTileLoader({ fetchImpl: async () => { calls++; const r = png('max-age=60'); r.headers.set('Age', '59'); return r; } });
  t.after(() => loader.destroy());
  const tile = await loader.load('tile'); assert.equal(loader.freshUntil(tile), 101000);
  await loader.load('tile'); assert.equal(calls, 1);
  t.mock.timers.tick(1000); await loader.load('tile'); assert.equal(calls, 2);
});

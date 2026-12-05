import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createWeatherLayers } from '../js/weather-layers.js';
let fixtureIndex = 0;
function event() { const listeners = new Set(); return { addEventListener(cb) { listeners.add(cb); return () => listeners.delete(cb); }, fire() { for (const cb of listeners) cb(); } }; }
function fixture({ base = `/api/weather-${++fixtureIndex}`, load = async () => new Blob(['png']), createLayers = createWeatherLayers } = {}) {
  const layers = [], requests = [];
  const now = Math.floor(Date.now() / 1000);
  globalThis.fetch = async url => url.endsWith('/status') ? Response.json({ enabled: true }) : Response.json({
    host: 'https://tilecache.rainviewer.com', radar: { past: Array.from({ length: 13 }, (_, i) => ({ time: now - (12 - i) * 600, path: `/radar/${i}` })) }
  });
  const loader = { promote() {}, cancelAll() {}, freshUntil: () => Date.now() + 60000, load(url, options) {
    requests.push(url);
    return new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException('cancelled', 'AbortError'));
      options.signal.addEventListener('abort', abort, { once: true });
      Promise.resolve(load(url, options)).then(resolve, reject).finally(() => options.signal.removeEventListener('abort', abort));
    });
  } };
  const viewer = { scene: { globe: { tilesLoaded: false, ellipsoid: {} }, requestRender() {} }, camera: {
    rectangle: null, computeViewRectangle() { return this.rectangle; }, moveStart: event(), moveEnd: event()
  }, imageryLayers: {
    addImageryProvider(provider) { const layer = { provider }; layers.push(layer); return layer; },
    remove(layer, destroy) { const index = layers.indexOf(layer); assert.ok(index >= 0); assert.equal(destroy, true); layers.splice(index, 1); }
  } };
  return { layers, requests, viewer, weather: createLayers(viewer, { weatherApiBase: base, loaders: { radar: loader, weather: loader },
    compose: async (plan, blobs) => ({ plan, blob: new Blob(blobs) }), imageProvider: async (image, credit) => ({ image, credit }) }) };
}

test('overviews cost four tiles; a warm radar loop reuses complete images with bounded display layers', async t => {
  const f = fixture(); t.after(() => f.weather.destroy());
  await f.weather.addLayer('radar'); assert.equal(f.requests.length, 4); assert.equal(f.weather.getRadarFrameIndex(), 12);
  for (let index = 0; index < 13; index++) { await f.weather.showRadarFrame(index); assert.equal(f.weather.getRadarFrameIndex(), index); assert.equal(f.layers.length, 1); }
  const cold = f.requests.length; assert.equal(cold, 52);
  for (let index = 0; index < 13; index++) await f.weather.showRadarFrame(index);
  assert.equal(f.requests.length, cold);
  f.weather.setLayerOpacity(0.3); assert.equal(f.layers[0].alpha, 0.3);
});

test('buffering keeps the complete old frame and its timestamp until the new frame is ready', async t => {
  const releases = [];
  const f = fixture({ load: url => url.includes('/radar/0/') ? new Promise(resolve => releases.push(() => resolve(new Blob(['png'])))) : new Blob(['png']) });
  t.after(() => f.weather.destroy()); await f.weather.addLayer('radar');
  const old = f.layers[0], pending = f.weather.showRadarFrame(0);
  await setImmediate(); assert.equal(f.weather.getRadarFrameIndex(), 12); assert.equal(f.layers[0], old);
  assert.match(f.weather.getWeatherStatus(), /Buffering/); assert.equal(releases.length, 4);
  releases.forEach(release => release()); await pending;
  assert.equal(f.weather.getRadarFrameIndex(), 0); assert.notEqual(f.layers[0], old); assert.equal(f.layers.length, 1);
});

test('rendered radar frames expire with their source tiles instead of extending freshness', async t => {
  let now = Date.now(); t.mock.method(Date, 'now', () => now);
  const f = fixture(); t.after(() => f.weather.destroy());
  await f.weather.addLayer('radar'); await f.weather.showRadarFrame(0);
  assert.equal(f.requests.length, 8);
  await f.weather.showRadarFrame(12); assert.equal(f.requests.length, 8);
  now += 60001; await f.weather.showRadarFrame(0); assert.equal(f.requests.length, 12);
});

test('radar playback advances independently of incomplete terrain and other weather layers', async t => {
  let tick; t.mock.method(globalThis, 'setInterval', cb => { tick = cb; return 1; }); t.mock.method(globalThis, 'clearInterval', () => {});
  const f = fixture({ load: url => url.includes('/tiles/temp_new') ? new Promise(() => {}) : new Blob(['png']) });
  t.after(() => f.weather.destroy()); await f.weather.addLayer('radar');
  const temperature = f.weather.addLayer('temp'); await setImmediate();
  f.weather.startRadarAnimation(); await setImmediate(); tick(); await setImmediate();
  assert.equal(f.viewer.scene.globe.tilesLoaded, false); assert.equal(f.weather.getRadarFrameIndex(), 0);
  assert.equal(f.weather.getLayerStatus('temp'), 'loading');
  for (let i = 0; i < 15; i++) { tick(); await setImmediate(); }
  assert.equal(f.weather.getRadarFrameIndex(), 2);
  const requests = f.requests.length; tick(); await setImmediate(); assert.equal(f.requests.length, requests);
  f.weather.removeLayer('temp'); await temperature;
});

test('maps keep independent selections and duplicate layer activation shares one overview', async t => {
  const a = fixture(), b = fixture(); t.after(() => { a.weather.destroy(); b.weather.destroy(); });
  await Promise.all([a.weather.addLayer('clouds'), a.weather.addLayer('clouds')]);
  assert.equal(a.requests.length, 4); assert.equal(a.layers.length, 1); assert.equal(b.layers.length, 0);
  await a.weather.addLayer('precipitation'); assert.equal(a.layers.length, 2);
  assert.match(a.weather.getWeatherStatus(), /Static weather maps/);
  await a.weather.toggleLayer('clouds'); assert.deepEqual([...a.weather.getActiveLayerIds()], ['precipitation']);
});

test('a warm overview continues playing while a new radar region is still buffering', async t => {
  let tick; t.mock.method(globalThis, 'setInterval', cb => { tick = cb; return 1; }); t.mock.method(globalThis, 'clearInterval', () => {});
  const f = fixture({ load: url => url.includes('/512/1/') ? new Blob(['png']) : new Promise(() => {}) });
  t.after(() => f.weather.destroy()); await f.weather.addLayer('radar');
  for (let i = 0; i < 13; i++) await f.weather.showRadarFrame(i);
  f.weather.startRadarAnimation(); await setImmediate();
  f.viewer.camera.rectangle = { west: -2.15, east: -2.14, south: 0.87, north: 0.88 };
  f.viewer.camera.moveEnd.fire(); await setImmediate();
  assert.match(f.weather.getWeatherStatus(), /refining region/);
  const before = f.weather.getRadarFrameIndex(); tick(); await setImmediate();
  assert.equal(f.weather.getRadarFrameIndex(), (before + 1) % 13);
  assert.match(f.weather.getWeatherStatus(), /refining region/);
});

test('cancelling a pending overview prevents it appearing after removal or teardown', async () => {
  const releases = [];
  const f = fixture({ load: () => new Promise(resolve => releases.push(resolve)) });
  const pending = f.weather.addLayer('clouds'); await setImmediate();
  assert.equal(f.requests.length, 4); f.weather.destroy();
  releases.forEach(release => release(new Blob(['png']))); await pending;
  assert.equal(f.layers.length, 0); await assert.rejects(f.weather.addLayer('radar'), /closed/);
});

test('regional refinement preserves the overview and cancels stale view work', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture({ load: url => url.includes('/6/') ? new Promise(() => {}) : new Blob(['png']) });
  t.after(() => f.weather.destroy()); await f.weather.addLayer('clouds'); const overview = f.layers[0];
  f.viewer.camera.rectangle = { west: -2.15, east: -2.14, south: 0.87, north: 0.88 };
  f.viewer.camera.moveEnd.fire(); t.mock.timers.tick(500); await setImmediate();
  assert.equal(f.weather.getLayerStatus('clouds'), 'refining'); assert.equal(f.layers[0], overview); assert.equal(overview.show, true);
  f.viewer.camera.moveStart.fire(); await setImmediate();
  assert.equal(f.weather.getLayerStatus('clouds'), 'ready'); assert.equal(f.layers[0], overview);
});

test('a controlled tile failure stops OpenWeather across maps without stopping radar', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const base = `/api/shared-${++fixtureIndex}`;
  const a = fixture({ base, load: url => { if (url.includes('/tiles/') && url.includes('/6/')) throw new Error('HTTP 429'); return new Blob(['png']); } }), b = fixture({ base });
  t.after(() => { a.weather.destroy(); b.weather.destroy(); });
  await a.weather.addLayer('radar'); await a.weather.addLayer('clouds'); await b.weather.addLayer('temp');
  let message; a.weather.setOnLayerError(value => { message = value; });
  a.viewer.camera.rectangle = { west: -2.15, east: -2.14, south: 0.87, north: 0.88 };
  a.viewer.camera.moveEnd.fire(); t.mock.timers.tick(500); await setImmediate();
  assert.equal(a.weather.isLayerActive('clouds'), false); assert.equal(b.weather.isLayerActive('temp'), false);
  assert.equal(a.weather.isLayerActive('radar'), true); assert.match(message, /requests stopped/);
  await assert.rejects(b.weather.addLayer('clouds'), /paused/);
});

test('unconfigured or disabled services surface errors without contacting direct OpenWeather', async t => {
  const f = fixture(); t.after(() => f.weather.destroy());
  globalThis.fetch = async () => new Response(null, { status: 401 });
  await assert.rejects(f.weather.addLayer('temp'), /weather service/); assert.equal(f.requests.length, 0); assert.equal(f.layers.length, 0);
  const w = createWeatherLayers({}, { weatherApiBase: null });
  await assert.rejects(w.addLayer('clouds'), /Direct OpenWeather access is disabled/); w.destroy();
});

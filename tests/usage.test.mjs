import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.mjs';
import { parseUsage, createUsageStore, UsageCounter, DAILY_BATCH_LIMIT } from '../worker/usage.mjs';
import { validUsage, USAGE_ENDPOINT, MAX_ENTRIES, MAX_COUNT } from '../js/usage-events.js';
import { createUsageTally, bindUsageTracking, resortSlug } from '../js/usage.js';

// Durable Object-style SQL executor backed by Node's built-in SQLite.
function fakeSql() {
  const db = new DatabaseSync(':memory:');
  return { exec(query, ...bindings) {
    const statement = db.prepare(query);
    const rows = /^\s*SELECT/i.test(query) ? statement.all(...bindings) : (statement.run(...bindings), []);
    return { toArray: () => rows.map((row) => ({ ...row })) };
  } };
}

test('only the listed words, resort slugs and region codes are allowed', () => {
  for (const [event, value] of [['resort', 'whistler-blackcomb'], ['tab', 'trail-map'], ['region', 'north-america:British Columbia'],
    ['region', 'alps'], ['pass', 'favorites'], ['sort', 'forecast72h'], ['search', 'used'], ['trip', 'home_airport'],
    ['weather', 'radar'], ['tool', 'explore_3d']]) assert.equal(validUsage(event, value), true, `${event} ${value}`);
  for (const [event, value] of [['resort', 'Whistler'], ['resort', 'a'.repeat(61)], ['tab', 'settings'], ['region', 'north-america:<b>'],
    ['pass', 'gold'], ['sort', 'forecast 72h'], ['search', 'whistler'], ['tool', 'admin'], ['toString', 'x'], ['__proto__', 'x'],
    ['resort', 5], [null, 'used']]) assert.equal(validUsage(event, value), false, `${event} ${value}`);
});

test('the page adds counts up and sends them as one batch', () => {
  const sent = [];
  const tally = createUsageTally((url, body) => sent.push([url, JSON.parse(body)]));
  tally.flush();
  assert.equal(sent.length, 0, 'nothing to send, no request');
  assert.equal(tally.count('resort', 'vail'), true);
  tally.count('resort', 'vail');
  tally.count('tab', 'forecast');
  assert.equal(tally.count('search', 'what someone typed'), false);
  tally.flush();
  assert.deepEqual(sent, [[USAGE_ENDPOINT, { events: [['resort', 'vail', 2], ['tab', 'forecast', 1]] }]]);
  tally.flush();
  assert.equal(sent.length, 1, 'the counts were cleared');

  for (let i = 0; i < MAX_COUNT + 10; i++) tally.count('tool', 'theme');
  for (let i = 0; i < MAX_ENTRIES + 5; i++) tally.count('resort', `resort-${i}`);
  tally.flush();
  const { events } = sent[1][1];
  assert.equal(events.length, MAX_ENTRIES);
  assert.deepEqual(events[0], ['tool', 'theme', MAX_COUNT]);
  assert.equal(resortSlug({ name: 'Whistler Blackcomb' }), 'whistler-blackcomb');
});

// A stand-in for document: listeners by type, and elements that answer closest().
function page() {
  const listeners = {}, capture = {};
  const target = { addEventListener: (type, fn, options) => { (listeners[type] ??= []).push(fn); capture[type] = options === true || options?.capture === true; } };
  return { doc: { ...target, visibilityState: 'visible' }, win: { ...target }, listeners, capture };
}
const element = (selectors, props = {}) => ({ ...props, closest: (selector) => (selectors.includes(selector) ? element(selectors, props) : null) });

test('clicks, searches and trip steps are counted, and sent when the page is hidden or left', () => {
  const sent = [];
  const tally = createUsageTally((url, body) => sent.push(JSON.parse(body).events));
  const { doc, win, listeners, capture } = page();
  bindUsageTracking(tally, { doc, win });
  // The theme toggle replaces its icon while handling the click; a bubbling
  // listener then finds the icon detached and misses it (seen in the browser).
  assert.equal(capture.click, true, 'clicks are seen in the capture phase');
  const click = (target) => listeners.click.forEach((fn) => fn({ target }));
  const change = (target) => listeners.change.forEach((fn) => fn({ target }));
  click(element(['#tv-toggle']));
  click(element(['.weather-layer-btn'], { dataset: { layer: 'clouds' } }));
  click(element(['#detail-mountain']));
  click(element([]));
  change({ id: 'search-input', value: 'whistler' });
  change({ id: 'search-input', value: '   ' });
  change({ id: 'airport-input', value: 'YVR' });
  change({ id: 'airport-input', value: 'YV' });
  const inForm = (props) => ({ ...props, closest: (selector) => (selector === '.travel-form' ? {} : null) });
  change(inForm({ name: 'origin', value: 'SEA' }));
  change(inForm({ name: 'departure', value: '2026-12-20' }));
  change(inForm({ name: 'adults', value: '2' }));
  doc.visibilityState = 'hidden';
  listeners.visibilitychange.forEach((fn) => fn());
  assert.deepEqual(sent, [[
    ['tool', 'tv_mode', 1], ['weather', 'clouds', 1], ['tool', 'explore_3d', 1], ['search', 'used', 1],
    ['trip', 'home_airport', 1], ['trip', 'origin', 1], ['trip', 'dates', 1],
  ]]);
  assert.ok(!JSON.stringify(sent).includes('whistler') && !JSON.stringify(sent).includes('YVR'), 'typed text and airport codes are never sent');
  click(element(['.preview-compare']));
  listeners.pagehide.forEach((fn) => fn());
  assert.deepEqual(sent[1], [['tool', 'compare_add', 1]]);
});

test('usage batches are strictly validated', () => {
  assert.deepEqual(parseUsage('{"events":[["resort","vail",2],["tab","forecast",1]]}'), [
    { event: 'resort', value: 'vail', count: 2 }, { event: 'tab', value: 'forecast', count: 1 }]);
  const many = JSON.stringify({ events: Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => ['resort', `r-${i}`, 1]) });
  for (const bad of ['', 'nope', 'null', '{}', '{"events":[]}', '{"events":[["resort","vail"]]}',
    '{"events":[["resort","vail",0]]}', `{"events":[["resort","vail",${MAX_COUNT + 1}]]}`, '{"events":[["resort","vail",1.5]]}',
    '{"events":[["search","whistler",1]]}', '{"events":[["resort","vail",1],["resort","vail",1]]}',
    '{"events":[["resort","vail",1],["tool","admin",1]]}', many, 'x'.repeat(5000)]) assert.equal(parseUsage(bad), null, bad.slice(0, 80));
});

test('store adds batches up per day and enforces the daily batch cap', () => {
  let now = Date.parse('2026-12-08T10:00:00Z');
  const store = createUsageStore(fakeSql(), () => now);
  assert.equal(store.record([{ event: 'resort', value: 'vail', count: 2 }]), true);
  store.record([{ event: 'resort', value: 'vail', count: 3 }, { event: 'tab', value: 'travel', count: 1 }]);
  now += 86400000;
  store.record([{ event: 'resort', value: 'vail', count: 1 }]);
  const summary = store.summary(2);
  assert.equal(summary.since, '2026-12-08');
  assert.deepEqual(summary.rows.map((r) => [r.day, r.event, r.value, r.count]), [
    ['2026-12-09', 'resort', 'vail', 1], ['2026-12-08', 'resort', 'vail', 5], ['2026-12-08', 'tab', 'travel', 1]]);
  assert.deepEqual(summary.batches, [{ day: '2026-12-09', count: 1 }, { day: '2026-12-08', count: 2 }]);
  assert.equal(store.summary(1).rows.length, 1);
  assert.throws(() => store.summary(0));
  const sql = fakeSql();
  const capped = createUsageStore(sql, () => now);
  sql.exec('INSERT INTO daily_batches (day, count) VALUES (?, ?)', '2026-12-09', DAILY_BATCH_LIMIT);
  assert.equal(capped.record([{ event: 'resort', value: 'vail', count: 1 }]), false);
  assert.equal(capped.summary(1).rows.length, 0);
});

test('worker takes batches only from the site and protects the summary with the stats token', async () => {
  const counter = new UsageCounter({ storage: { sql: fakeSql() } });
  const env = { CLICK_STATS_TOKEN: 'x'.repeat(40), USAGE_COUNTER: { idFromName: (n) => n, get: () => ({ fetch: (r) => counter.fetch(r) }) } };
  // Exactly what the page's tally sends.
  let body;
  const tally = createUsageTally((url, text) => { body = text; });
  tally.count('resort', 'vail'); tally.count('pass', 'ikon'); tally.flush();
  const post = (origin, text = body, length = String(new TextEncoder().encode(text).length)) => worker.fetch(new Request('https://w/api/usage', { method: 'POST', body: text,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Content-Length': length, ...(origin ? { Origin: origin } : {}) } }), env);
  const accepted = await post('https://snowscout.ski');
  assert.equal(accepted.status, 204);
  assert.equal(accepted.headers.get('Access-Control-Allow-Origin'), 'https://snowscout.ski');
  assert.equal((await post('https://evil.example')).status, 403);
  assert.equal((await post(null)).status, 403);
  assert.equal((await post('https://snowscout.ski', '{"events":[["tool","admin",1]]}')).status, 400);
  assert.equal((await post('https://snowscout.ski', body, '5000')).status, 413);
  assert.equal((await worker.fetch(new Request('https://w/api/usage', { headers: { Origin: 'https://snowscout.ski' } }), env)).status, 405);
  const summary = (auth) => worker.fetch(new Request('https://w/api/usage/summary?days=7', { headers: auth ? { Authorization: auth } : {} }), env);
  assert.equal((await summary()).status, 401);
  assert.equal((await summary(`Bearer ${'y'.repeat(40)}`)).status, 401);
  const ok = await summary(`Bearer ${'x'.repeat(40)}`);
  assert.equal(ok.status, 200);
  const json = await ok.json();
  assert.deepEqual(json.rows.map((r) => [r.event, r.value, r.count]).sort(), [['pass', 'ikon', 1], ['resort', 'vail', 1]]);
  assert.equal(json.batches[0].count, 1);
});

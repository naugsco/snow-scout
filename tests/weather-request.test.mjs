import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fetchWeatherJson } from '../scripts/weather-request.mjs';
import { fetchForecast, refreshForecasts, seasonCheckUrl } from '../scripts/fetch_resort_forecasts.mjs';
import { refreshWindowStart } from '../js/resort-refresh-window.mjs';
import { weatherUrl, forecastMatchesLocation } from '../js/weather-data.js';
import { resorts } from '../js/resorts.js';

function requestSequence(outcomes) {
  const calls = [], delays = [], warnings = [];
  return { calls, delays, warnings, options: {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      const outcome = outcomes.shift();
      if (outcome instanceof Error) throw outcome;
      assert.ok(outcome, 'unexpected extra request');
      return outcome;
    },
    wait: async ms => { delays.push(ms); },
    onRetry: message => { warnings.push(message); }
  } };
}

test('transient weather HTTP errors get one delayed retry of the identical request', async () => {
  for (const status of [502, 503, 504]) {
    const first = new Response('upstream unavailable', { status });
    const sequence = requestSequence([first, Response.json({ snowfall: 0 })]);
    assert.deepEqual(await fetchWeatherJson('https://example.com/weather', sequence.options), { snowfall: 0 });
    assert.equal(first.body.locked, false);
    assert.equal(first.bodyUsed, true);
    assert.equal(sequence.calls.length, 2);
    assert.equal(sequence.calls[0].url, sequence.calls[1].url);
    assert.ok(sequence.calls.every(call => call.options.signal instanceof AbortSignal));
    assert.deepEqual(sequence.delays, [1000]);
    assert.match(sequence.warnings[0], new RegExp(`HTTP ${status}`));
  }
});

test('connection resets and timeouts retry once; final errors remain explicit', async () => {
  for (const error of [
    new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }),
    new DOMException('Timed out', 'TimeoutError')
  ]) {
    const sequence = requestSequence([error, error]);
    await assert.rejects(fetchWeatherJson('https://example.com/weather', sequence.options), /Weather request failed/);
    assert.equal(sequence.calls.length, 2);
    assert.deepEqual(sequence.delays, [1000]);
  }
  const sequence = requestSequence([new Response('', { status: 502 }), new Response('', { status: 503 })]);
  await assert.rejects(fetchWeatherJson('https://example.com/weather', sequence.options), /HTTP 503/);
  assert.equal(sequence.calls.length, 2);
});

test('quota/auth/request/certificate errors and invalid JSON never cause retries', async () => {
  for (const status of [400, 401, 403, 404, 429, 500]) {
    const sequence = requestSequence([new Response('', { status })]);
    await assert.rejects(fetchWeatherJson('https://example.com/weather', sequence.options), new RegExp(`HTTP ${status}`));
    assert.equal(sequence.calls.length, 1);
    assert.deepEqual(sequence.delays, []);
  }
  for (const outcome of [
    new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } }),
    new DOMException('Cancelled', 'AbortError'),
    new Response('invalid JSON')
  ]) {
    const sequence = requestSequence([outcome]);
    await assert.rejects(fetchWeatherJson('https://example.com/weather', sequence.options));
    assert.equal(sequence.calls.length, 1);
    assert.deepEqual(sequence.delays, []);
  }
});

function weatherFixture() {
  const asOf = Math.floor(Date.now() / 3600000) * 3600;
  const times = Array.from({ length: 721 }, (_, i) => asOf + (i - 336) * 3600);
  const midnight = Math.floor(asOf / 86400) * 86400;
  const daily = Array.from({ length: 30 }, (_, i) => midnight + (i - 14) * 86400);
  return {
    utc_offset_seconds: 0, timezone: 'GMT', elevation: 2500,
    hourly_units: { snowfall: 'cm', temperature_2m: '°F', snow_depth: 'm', rain: 'mm', showers: 'mm', wind_speed_10m: 'mp/h', wind_gusts_10m: 'mp/h' },
    hourly: { time: times, snowfall: times.map(() => 1), temperature_2m: times.map(() => 20), snow_depth: times.map(() => 0.5),
      rain: times.map(() => 0), showers: times.map(() => 0), wind_speed_10m: times.map(() => 10), wind_gusts_10m: times.map(() => 20) },
    daily_units: { snowfall_sum: 'cm' },
    daily: { time: daily, snowfall_sum: daily.map(() => 24), temperature_2m_max: daily.map(() => 25),
      temperature_2m_min: daily.map(() => 15), weather_code: daily.map(() => 71) }
  };
}

test('Heavenly and Northstar recover from a 502 without changing terrain coordinates or weather validation', async () => {
  for (const name of ['Heavenly', 'Northstar']) {
    const resort = resorts.find(resort => resort.name === name);
    const sequence = requestSequence([new Response('', { status: 502 }), Response.json(weatherFixture())]);
    const result = await fetchForecast(resort, sequence.options);
    assert.equal(result.status, 'ok');
    assert.equal(result.forecast72h, 28.35);
    assert.equal(result.dailyTime.length, 16);
    assert.equal(result.snowPreservation.status, 'ok');
    assert.equal(forecastMatchesLocation(resort, result), true);
    assert.ok(sequence.calls.every(call => call.url === weatherUrl(resort)));
  }
  const bad = requestSequence([Response.json({})]);
  await assert.rejects(fetchForecast(resorts[0], bad.options), /units/);
  assert.equal(bad.calls.length, 1);
});

function seasonFixture(now) {
  const time = Array.from({ length: 93 }, (_, i) => new Date(now + (i - 92) * 86400000).toISOString().slice(0, 10));
  return Response.json({ daily_units: { snowfall_sum: 'cm' }, daily: { time, snowfall_sum: time.map(() => 1) } });
}

async function snapshotPath(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'snow-scout-forecast-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'resort-forecasts.json');
}

test('forecast refresh reuses a same-day season check, refreshes it on the next UTC day and skips a published window', async t => {
  const outputPath = await snapshotPath(t);
  const now = Date.now();
  const resort = resorts[0];
  const seasonUrl = seasonCheckUrl(resort);
  const options = { outputPath, allResorts: new Map([['first', resort]]), pause: async () => {} };
  const initial = requestSequence([Response.json(weatherFixture()), seasonFixture(now)]);
  await refreshForecasts({ ...options, now, requestOptions: initial.options });
  assert.deepEqual(initial.calls.map(call => call.url), [weatherUrl(resort), seasonUrl]);
  const previous = JSON.parse(await readFile(outputPath, 'utf8'));
  const sameDay = requestSequence([Response.json(weatherFixture())]);
  await refreshForecasts({ ...options, now, requestOptions: sameDay.options });
  assert.deepEqual(sameDay.calls.map(call => call.url), [weatherUrl(resort)]);
  assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')).resorts.first.seasonCheck, previous.resorts.first.seasonCheck);

  const nextDay = now + 86400000;
  const later = requestSequence([Response.json(weatherFixture()), seasonFixture(nextDay)]);
  await refreshForecasts({ ...options, now: nextDay, requestOptions: later.options });
  assert.deepEqual(later.calls.map(call => call.url), [weatherUrl(resort), seasonUrl]);
  const published = { ...previous, generatedAt: new Date(refreshWindowStart(now)).toISOString() };
  await writeFile(outputPath, JSON.stringify(published));
  const duplicate = requestSequence([]);
  assert.equal(await refreshForecasts({ ...options, now, checkRefreshWindow: true, requestOptions: duplicate.options }), false);
  assert.equal(duplicate.calls.length, 0);
  assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')), published);
});

test('forecast and season check 429s abort the entire refresh and preserve the snapshot byte for byte', async t => {
  const outputPath = await snapshotPath(t);
  const original = '{ "generatedAt": "2026-12-01T12:00:00Z", "resorts": {} }\n';
  await writeFile(outputPath, original);
  const options = { outputPath, allResorts: new Map([['first', resorts[0]], ['second', resorts[1]]]), pause: async () => {} };
  for (const stage of ['forecast', 'season', 'second-resort']) {
    const rateLimit = new Response('rate limited', { status: 429, headers: { 'Retry-After': '300', 'X-RateLimit-Window': '86400' } });
    const responses = [];
    if (stage !== 'forecast') responses.push(Response.json(weatherFixture()));
    if (stage === 'second-resort') responses.push(seasonFixture(Date.now()));
    responses.push(rateLimit);
    const expectedCalls = responses.length;
    const sequence = requestSequence(responses);
    await assert.rejects(refreshForecasts({ ...options, requestOptions: sequence.options }), /HTTP 429.*Retry-After=300.*X-RateLimit-Window=86400/);
    assert.equal(sequence.calls.length, expectedCalls);
    assert.equal(await readFile(outputPath, 'utf8'), original);
  }
});

test('an unavailable season check is attempted again on the next UTC day', async t => {
  const outputPath = await snapshotPath(t);
  const now = Date.now();
  const options = { outputPath, allResorts: new Map([['first', resorts[0]]]), pause: async () => {} };
  const failedCheck = requestSequence([Response.json(weatherFixture()), new Response(null, { status: 404 })]);
  await refreshForecasts({ ...options, now, requestOptions: failedCheck.options });
  assert.equal(failedCheck.calls.length, 2);

  const sameDay = requestSequence([Response.json(weatherFixture())]);
  await refreshForecasts({ ...options, now, requestOptions: sameDay.options });
  assert.equal(sameDay.calls.length, 1);
  const nextDay = now + 86400000;
  const later = requestSequence([Response.json(weatherFixture()), seasonFixture(nextDay)]);
  await refreshForecasts({ ...options, now: nextDay, requestOptions: later.options });
  assert.equal(later.calls.length, 2);
});

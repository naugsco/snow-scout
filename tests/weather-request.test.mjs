import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchWeatherJson } from '../scripts/weather-request.mjs';
import { fetchForecast } from '../scripts/fetch_resort_forecasts.mjs';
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

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { zonedTimestamp } from '../scripts/source-time.mjs';
import { parseAltaPayload, parseMtnfeedPayload, parsePowdrPayload, parseReportPalPayload, parseMcTerrain, parseAbasinTerrain, parseKillingtonTerrain, parseJacksonHoleTerrain, parseRevelstokeTerrain, visibleHtml, parseSugarBowlConditions, parseSugarBowlTerrain, parseSierraConditions, parseBanffSunshineConditions, parseBanffSunshineTerrain } from '../scripts/resort-parsers.mjs';
import { reportTimestamp, parseSingleDepth, applyWeatherFallback, collectEntry, parseVailTerrain } from '../scripts/fetch_resort_conditions.mjs';
import { normalizeConditionMetrics, assessConditions } from '../js/condition-data.js';
import { chooseConditions } from '../js/condition-selection.js';
const fixture = async name => JSON.parse(await readFile(new URL(`./fixtures/source-repair/${name}.json`, import.meta.url), 'utf8'));

test('provider wall clocks resolve in the actual resort timezone, including DST, and ambiguous times are rejected', () => {
  assert.equal(zonedTimestamp('2026-10-21 14:00:00', 'America/Denver'), '2026-10-21T20:00:00.000Z');
  assert.equal(zonedTimestamp('2026-01-21 14:00:00', 'America/Denver'), '2026-01-21T21:00:00.000Z');
  assert.equal(zonedTimestamp('2026-11-01 01:30:00', 'America/Denver'), null);
  assert.equal(zonedTimestamp('2026-03-08 02:30:00', 'America/Denver'), null);
});

test('Alta uses its full dated observation, not the display-only 02:00 pm label', async () => {
  const parsed = parseAltaPayload(await fixture('alta'), 'America/Denver');
  assert.equal(parsed.snowReportedAt, '2026-10-21T20:00:00.000Z');
  assert.equal(parsed.metrics.snow24h, 0);
  assert.equal(parsed.metrics.runsOpen, 0);
  assert.equal(parsed.metrics.runsTotal, 118);
  assert.equal(parsed.metrics.tempF, 51.7);
});

test('Mtnfeed terrain has a separate clock from an old snow report and combined destinations include every mountain', async () => {
  const parsed = parseMtnfeedPayload(await fixture('big-bear-mountain'), { parseTime: reportTimestamp, parseDepth: parseSingleDepth, expectedCount: 3 });
  assert.equal(parsed.componentReports.length, 3);
  assert.equal(parsed.metrics.runsTotal, 89);
  assert.equal(parsed.metrics.runsOpen, 0);
  assert.equal(parsed.metrics.groomedRuns, 0);
  assert.equal(parsed.terrainReportedAt.slice(0, 10), '2026-10-21');
  assert.equal(parsed.snowReportedAt.slice(0, 10), '2026-04-01');
  assert.throws(() => parseMtnfeedPayload(awaitless(), { expectedCount: 3 }), /incomplete/);
  function awaitless() { return { Resorts: [{ Name: 'One', SnowReport: {} }] }; }
});

test('POWDR preserves current winter terrain when its separate snow report is old; summer trails are excluded', async () => {
  const parsed = parsePowdrPayload(await fixture('snowbird-snow'), await fixture('snowbird-trails'), 'America/Denver');
  assert.equal(parsed.snowReportedAt, '2026-10-20T15:00:00.000Z');
  assert.equal(parsed.terrainTimestampKind, 'checked');
  assert.equal(parsed.metrics.runsTotal, 1); // One winter trail in this response excerpt.
  assert.equal(parsed.metrics.runsOpen, 0);
  assert.equal(parsed.metrics.groomedRuns, 0);
});

test('ReportPal reads winter resortwide totals, explicit inch fields, and excludes summer facilities', async () => {
  const payload = await fixture('big-sky');
  payload.summer = { areas: { area: [{ trails: { trail: [{ status: 'Open', groomed: true }] } }] } };
  const parsed = parseReportPalPayload(payload);
  assert.equal(parsed.metrics.runsTotal, 319);
  assert.equal(parsed.metrics.runsOpen, 0);
  assert.equal(parsed.metrics.groomedRuns, 0);
  assert.equal(parsed.metrics.baseDepth, 1);
  assert.equal(parsed.metrics.snow72h, 0);
  assert.equal(parsed.terrainTimestampKind, 'checked');
});

test('Snowbasin and Sun Valley use published winter summaries; legend and closed-run grooming icons add no open groomed runs', async () => {
  const basin = parseMcTerrain(await readFile(new URL('./fixtures/source-repair/snowbasin-reportUrl.html', import.meta.url), 'utf8'));
  const valley = parseMcTerrain(await readFile(new URL('./fixtures/source-repair/sun-valley-reportUrl.html', import.meta.url), 'utf8'));
  assert.deepEqual(basin, { runsOpen: 0, runsTotal: 115, groomedRuns: 0 });
  assert.deepEqual(valley, { runsOpen: 0, runsTotal: 131, groomedRuns: 0 });
});

test('Sun Valley reads both winter counts through access alerts and rejects an incomplete combined report', () => {
  const bald = '<p>Trails Open</p><p class="mc__alert">Mountain access closed until opening day.</p><p>0 / 109</p>';
  const dollar = '<p>Trails Open</p><p class="mc__alert">Access alert</p><p>0 / 22</p>';
  assert.deepEqual(parseMcTerrain(bald + dollar + '<p>Biking Trails 2 / 7</p>', 2),
    { runsOpen: 0, runsTotal: 131, groomedRuns: 0 });
  assert.throws(() => parseMcTerrain(bald, 2), /incomplete/);
});

test('Killington uses the dedicated winter summary and excludes sidebar counts, parks, and uphill trails', () => {
  const html = '<aside>Open Trails 99/99</aside><h2 id="mountain-status">Mountain Status</h2>'
    + '<p>Open Lifts 2/19 Open Trails 3/155 Groomed 3/3 Open Terrain Parks 1/7 Open Uphill Trails 0/5</p><h2>All Lifts</h2>';
  assert.deepEqual(parseKillingtonTerrain(html), { runsOpen: 3, runsTotal: 155, liftsOpen: 2, liftsTotal: 19, groomedRuns: 3 });
  assert.equal(parseKillingtonTerrain(html.replace('Groomed 3/3', 'Groomed 3/155')).groomedRuns, null);
  assert.throws(() => parseKillingtonTerrain(html.replace('Open Trails 3/155', 'Open Bike Trails 3/155')), /no open trail summary/i);
});

test('Kirkwood accepts the text-based run summary when the dated feed has no trail rows', () => {
  const feed = '<script>FR.TerrainStatusFeed = {"Date":"2026-11-19T16:00:00Z","IsSuccessful":true,"GroomingAreas":[{"Trails":[]}]};</script>';
  const summary = '<div class="terrain_summary__tab_main" data-terrain-status-id="runs">'
    + '<div class="terrain_summary__tab_main__text" tabindex="0"><div>'
    + '<span class="c118__number1--v1">0</span><span class="c118__number2--v1">/ 84</span></div></div></div>';
  assert.deepEqual(parseVailTerrain(feed + summary), {
    metrics: { runsOpen: 0, runsTotal: 84, groomedRuns: 0 },
    terrainReportedAt: '2026-11-19T16:00:00.000Z'
  });
  assert.equal(parseVailTerrain(feed + `<!--${summary}-->`).metrics.runsOpen, null);
});

test('Jackson Hole reconciles grooming with open ski rows and ages terrain from last modification', async t => {
  const payload = {
    lastModified: new Date(Date.now() - 25 * 3600000).toISOString(), respTimestamp: new Date().toISOString(),
    trailStatus: { totalTrails: 130, openTrails: 1, groomedTrails: 30 }, liftStatus: { openLifts: 1, totalLifts: 13 },
    trails: {
      open: { trailType: 'DOWNHILL_SKIING', openingStatus: 'OPEN', groomingStatus: 'Groomed AM' },
      closed: { trailType: 'DOWNHILL_SKIING', openingStatus: 'CLOSED', groomingStatus: 'Groomed PM' }
    }
  };
  assert.deepEqual(parseJacksonHoleTerrain(payload), { runsOpen: 1, runsTotal: 130, groomedRuns: 1, liftsOpen: 1, liftsTotal: 13 });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(payload)));
  const entry = { name: 'Jackson Hole', adapter: 'jacksonhole', feedUrl: 'https://example.com/terrain.json' };
  const stale = await collectEntry(entry);
  assert.equal(stale.terrainStatus, 'stale');
  assert.equal(stale.metrics.runsOpen, null);
  payload.lastModified = payload.respTimestamp;
  const current = await collectEntry(entry);
  assert.equal(current.terrainStatus, 'ready');
  assert.equal(current.metrics.groomedRuns, 1);
});

test('Revelstoke counts unique open runs independently of lifts and preserves the date of a stale report', async t => {
  const row = (name, status) => `<tr><td class="run-name">${name}</td><td><span class="run-status run-status--${status}"></span></td></tr>`;
  const html = '<div class="lifts-runs__timestamp"><strong>2026-10-28 10:48:05</strong></div>'
    + '<span class="lift-status lift-status--closed"></span>'
    + row('Burn Down', 'open') + row('Chopper', 'open') + row('Chopper', 'open') + row('Blow Down', 'closed');
  assert.deepEqual(parseRevelstokeTerrain(html, 'America/Vancouver'), {
    terrainReportedAt: '2026-10-28T17:48:05.000Z', metrics: { runsOpen: 2 }
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(html));
  const report = await collectEntry({ name: 'Revelstoke', adapter: 'revelstoke',
    terrainUrl: 'https://example.com/lifts-grooming', timezone: 'America/Vancouver' });
  assert.equal(report.terrainStatus, 'stale');
  assert.equal(report.metrics.runsOpen, null);
  assert.match(report.issues.join(' '), /2 open runs on October 28, 2026/);
});

test('A-Basin associates counts with following labels, not the next lift count; commented old HTML is ignored', () => {
  const html = '<p>0 /147 Open Runs 0 /9 Open Lifts</p><!-- 24/57 Open Runs -->';
  assert.deepEqual(parseAbasinTerrain(html), { runsOpen: 0, runsTotal: 147, groomedRuns: null, liftsOpen: 0, liftsTotal: 9 });
  assert.equal(visibleHtml('<!-- archived 36 inch base --><p>Current</p>'), '<p>Current</p>');
});

test('explicit model failover fills weather only and preserves primary failure and independent official terrain', () => {
  const now = new Date('2026-10-21T21:30:00Z');
  const primary = { status: 'ok', adapter: 'vail', resort: 'Heavenly', checkedAt: now.toISOString(), snowStatus: 'stale', terrainStatus: 'ready', snowReportedAt: '2026-06-23T22:23:00Z', terrainReportedAt: now.toISOString(), metrics: normalizeConditionMetrics({ runsOpen: 0, runsTotal: 111, groomedRuns: 0 }).metrics, sources: { conditions: 'https://example.com/report' } };
  const forecast = { status: 'ok', updatedAt: now.toISOString(), dailyTime: ['2026-10-21','2026-10-22','2026-10-23'], dailySnowfall: [0,0,0], utcOffsetSeconds: -25200, forecast72h: 1, periodEnd: '2026-10-24T21:00:00Z', recentConditionsAt: '2026-10-21T21:00:00Z', recentConditions: { snow24h: 0, snow48h: 0, snow72h: 0, tempF: 40 }, apiUrl: 'https://api.open-meteo.com/v1/forecast' };
  const result = applyWeatherFallback(primary, forecast, now);
  assert.equal(result.primarySnowStatus, 'stale');
  assert.equal(result.officialSnowReportedAt, primary.snowReportedAt);
  assert.equal(result.snowSourceKind, 'model');
  assert.equal(result.metrics.snow24h, 0);
  assert.equal(result.metrics.runsTotal, 111);
  assert.equal(result.metrics.runsOpen, 0);
  assert.equal(result.terrainStatus, 'ready');
  assert.equal(assessConditions(result, now.toISOString(), now).snowStatus, 'ready');
  const expired = applyWeatherFallback(primary, { ...forecast, updatedAt: '2026-10-20T00:00:00Z' }, now);
  assert.equal(expired.snowStatus, 'stale');
  assert.equal(expired.metrics.snow24h, null);
});

test('an invalid grooming count does not erase valid independent open-run counts', () => {
  const result = normalizeConditionMetrics({ runsOpen: 0, runsTotal: 115, groomedRuns: 18 });
  assert.equal(result.metrics.runsOpen, 0);
  assert.equal(result.metrics.runsTotal, 115);
  assert.equal(result.metrics.groomedRuns, null);
  assert.match(result.issues[0], /groom/);
});

test('Blue Mountain’s current feed-render time cannot renew weeks-old positive ski states', async () => {
  const payload = await fixture('blue-mountain');
  const parsed = parseMtnfeedPayload(payload, { parseTime: reportTimestamp, parseDepth: parseSingleDepth, expectedCount: 1, now: new Date('2026-10-21T21:30:00Z') });
  assert.equal(payload.Resorts[0].SnowReport.TotalOpenTrails, 38);
  assert.equal(parsed.terrainStatus, 'unverified');
  assert.equal(parsed.metrics.runsOpen, null);
  assert.equal(parsed.metrics.groomedRuns, null);
  assert.match(parsed.issues[0], /winter report/);
});

test('a report expiring in an open browser switches to fresh modeled weather and keeps independent terrain', () => {
  const now = new Date('2026-10-21T21:30:00Z');
  const primary = { status: 'ok', adapter: 'vail', checkedAt: now.toISOString(), snowReportedAt: '2026-10-20T21:29:00Z', terrainReportedAt: now.toISOString(), terrainTimestampKind: 'checked', snowStatus: 'ready', terrainStatus: 'ready', metrics: { snow24h: 5, snow48h: 7, snow72h: 8, runsOpen: 0, runsTotal: 111 }, issues: ['Resort report provenance retained.'] };
  const forecast = { status: 'ok', updatedAt: now.toISOString(), dailyTime: ['2026-10-21','2026-10-22','2026-10-23'], dailySnowfall: [0,0,0], utcOffsetSeconds: -25200, forecast72h: 1, periodEnd: '2026-10-24T21:00:00Z', recentConditionsAt: '2026-10-21T21:00:00Z', recentConditions: { snow24h: 0, snow48h: 1, snow72h: 2, tempF: 40 } };
  const selected = chooseConditions(primary, now.toISOString(), forecast, now);
  assert.equal(selected.snowSourceKind, 'model');
  assert.equal(selected.primarySnowStatus, 'stale');
  assert.deepEqual([selected.metrics.snow24h, selected.metrics.snow48h, selected.metrics.snow72h], [0,1,2]);
  assert.equal(selected.metrics.runsOpen, 0);
  assert.ok(selected.issues.includes('Resort report provenance retained.'));
  const expired = chooseConditions(primary, now.toISOString(), { ...forecast, updatedAt: '2026-10-20T00:00:00Z' }, now);
  assert.equal(expired.snowStatus, 'stale');
  assert.equal(expired.metrics.snow24h, null);
});

test('long-lived provider configuration is allowed while an expired cached observation is rejected', async () => {
  const originalFetch = globalThis.fetch;
  const payload = await fixture('mammoth-mountain');
  let feedAge = '0';
  globalThis.fetch = async url => {
    const config = String(url).includes('resorts/');
    return { ok: true, headers: new Headers({ age: config ? '90000' : feedAge }), json: async () => config ? { bearerToken: 'fixture', resortIds: [1] } : payload };
  };
  try {
    const entry = { name: 'Mammoth', adapter: 'mtnfeed', resortPath: 'fixture' };
    const usable = await collectEntry(entry);
    assert.notEqual(usable.status, 'error');
    feedAge = '90000';
    const expired = await collectEntry(entry);
    assert.equal(expired.status, 'error');
    assert.match(expired.error, /expired cached response/);
    assert.doesNotMatch(expired.error, /bearerToken|fixture&/);
  } finally { globalThis.fetch = originalFetch; }
});

test('an active summer feed never supplies ski-run counts and generated terrain snapshots expire after eight hours', async () => {
  const parsed = parseMtnfeedPayload(await fixture('mammoth-mountain'), { parseTime: reportTimestamp, parseDepth: parseSingleDepth, expectedCount: 1, winter: false });
  assert.equal(parsed.terrainStatus, 'unavailable');
  assert.equal(parsed.metrics.runsOpen, null);
  assert.equal(parsed.metrics.runsTotal, null);
  const now = new Date('2026-10-21T21:30:00Z');
  const assessed = assessConditions({ status: 'ok', checkedAt: now.toISOString(), terrainTimestampKind: 'feed', terrainStatus: 'ready', terrainReportedAt: '2026-10-21T12:00:00Z', metrics: { runsOpen: 0, runsTotal: 42 } }, now.toISOString(), now);
  assert.equal(assessed.terrainStatus, 'stale');
  assert.equal(assessed.metrics.runsOpen, null);
});

test('Mtnfeed open grooming excludes closed groomed trails and requires complete explicit trail flags', () => {
  const now = new Date('2026-10-21T21:30:00Z');
  const resort = { Name: 'Winter mountain', LastUpdate: now.toISOString(), SnowReport: { LastUpdate: now.toISOString(), TotalOpenTrails: 2, TotalTrails: 3, GroomedTrails: 2 }, MountainAreas: [{ Trails: [
    { StatusEnglish: 'open', Grooming: 'Yes', UpdateDate: now.toISOString() },
    { StatusEnglish: 'open', Grooming: 'No', UpdateDate: now.toISOString() },
    { StatusEnglish: 'closed', Grooming: 'Yes', UpdateDate: now.toISOString() }
  ] }] };
  const parse = () => parseMtnfeedPayload({ Resorts: [resort] }, { parseTime: reportTimestamp, parseDepth: parseSingleDepth, expectedCount: 1, now });
  assert.equal(parse().metrics.groomedRuns, 1);
  resort.MountainAreas[0].Trails[0].Grooming = '--';
  assert.equal(parse().metrics.groomedRuns, null);
});

const sugarBowlField = (id, value) => `<span class="refresh_001 refresh_html" data-update-id="${id}">${value}</span>`;
const sugarBowlPage = (clock) => ['<div>Last Updated:  ' + sugarBowlField('conditions_last_update', clock) + '</div>',
  '<!-- ' + sugarBowlField('conditions_snowdepth_summit', '99') + ' -->',
  sugarBowlField('conditions_snowdepth_summit', '36'), sugarBowlField('conditions_snowdepth_base', '33'),
  sugarBowlField('conditions_snow_24hr_summit', '12'), sugarBowlField('conditions_snow_24hr_base', '9'),
  sugarBowlField('conditions_temp_summit', '12'), sugarBowlField('conditions_temp_base', '18'),
  sugarBowlField('conditions_snow_ytd_summit', '107'), sugarBowlField('conditions_snow_ytd_base', '72')].join('\n');

test('Sugar Bowl reports the summit point with its dated report clock, ignoring commented HTML', async t => {
  assert.deepEqual(parseSugarBowlConditions(sugarBowlPage('11/20/2026 03:33 PM'), 'America/Los_Angeles'), {
    snowReportedAt: '2026-11-20T23:33:00.000Z', sourceUpdatedText: '11/20/2026 03:33 PM',
    metrics: { snow24h: 12, baseDepth: 36, tempF: 12 }, seasonTotalInches: 107,
    note: 'Summit (8,383 ft) values from the official Sugar Bowl conditions page.'
  });
  assert.throws(() => parseSugarBowlConditions(sugarBowlPage(''), 'America/Los_Angeles'), /no valid report timestamp/);
  assert.throws(() => parseSugarBowlConditions(sugarBowlField('conditions_last_update', '11/20/2026 03:33 PM'), 'America/Los_Angeles'), /no conditions_snow_24hr_summit field/);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-21T01:00:00Z') });
  t.mock.method(globalThis, 'fetch', async () => new Response(sugarBowlPage('11/20/2026 03:33 PM')));
  const report = await collectEntry({ name: 'Sugar Bowl', adapter: 'sugarbowl', conditionsUrl: 'https://example.com/conditions', timezone: 'America/Los_Angeles' });
  assert.equal(report.snowSourceKind, 'reported');
  assert.equal(report.snowStatus, 'ready');
  assert.equal(report.metrics.baseDepth, 36);
  assert.equal(report.terrainStatus, 'unavailable');
});

test('Banff Sunshine reports the Upper Mountain base converted from cm, not the mid-mountain settled base', () => {
  const card = (label, cm) => `<div class="copy"><h4>${label}</h4><div class="snow-stats"><div><div class="lh-1 weather-data"><span class="value">\n${cm}\n</span>\n<span class="t-label unit">\ncm\n</span></div></div></div></div>`;
  const page = (clock, upper) => `<section class="snow"><h2>Current Conditions</h2><p class="timestamp">\n${clock}\n</p>`
    + `<div class="snow-group upper"><h3 class="snow-group-title"><span class="wi wi-snow"></span>\nUpper Mountain Snow Report</h3>${upper}</div>`
    + `<div class="snow-group mid"><h3 class="snow-group-title"><span></span>Mid Mountain Snow Report</h3>${card('7 Days', 17)}${card('Settled Base', 28)}</div></section>`;
  const parsed = parseBanffSunshineConditions(page('Updated: Friday, November 20th, 2026 7:01 PM', card('7 Day', 19) + card('Base', 38) + card('Cumulative', 63)), 'America/Edmonton');
  // Offset comes from the runtime's tz database (versions disagree on Alberta in 2026); test the wall clock.
  assert.equal(parsed.snowReportedAt, zonedTimestamp('2026-11-20 19:01', 'America/Edmonton'));
  assert.ok(parsed.snowReportedAt);
  assert.deepEqual(parsed.metrics, { baseDepth: 14.96 });
  assert.equal(parsed.seasonTotalInches, 24.8, 'Upper Mountain cumulative, not mid');
  assert.throws(() => parseBanffSunshineConditions(page('', card('Base', 38)), 'America/Edmonton'), /no valid report timestamp/);
  assert.throws(() => parseBanffSunshineConditions(page('Updated: Friday, November 20th, 2026 7:01 PM', card('7 Day', 19)), 'America/Edmonton'), /no base depth/);
});

test('season totals are collected from feeds, kept apart from recent-snow fallback, and screened against the model', async () => {
  const { screenSeasonSnowfall } = await import('../scripts/fetch_resort_conditions.mjs');
  const { parseSeasonCheck } = await import('../scripts/fetch_resort_forecasts.mjs');
  const report = (season) => ({ Name: 'M', LastUpdate: '2026-11-20T15:42:50-0800', SnowReport: { LastUpdate: '2026-11-20T15:42:50-0800', SeasonTotalIn: season, AllMountain: {}, SnowBaseRangeIn: '--' } });
  const opts = { parseTime: (v) => reportTimestamp(v), parseDepth: parseSingleDepth, now: Date.parse('2026-11-21T00:00:00Z') };
  assert.equal(parseMtnfeedPayload({ Resorts: [report('56')] }, opts).seasonTotalInches, 56);
  assert.equal(parseMtnfeedPayload({ Resorts: [report('--')] }, opts).seasonTotalInches, null);
  assert.equal(parseMtnfeedPayload({ Resorts: [{ ...report('20'), Name: 'X' }, { ...report('21'), Name: 'Y' }] }, opts).seasonTotalInches, null, 'combined mountains must agree');
  const withTotal = (inches) => ({ issues: [], seasonSnowfall: { inches, reportedAt: '2026-11-19T15:48:00Z', source: 'resort' } });
  const check = { seasonCheck: { snowfallInches: 0.3, from: '2026-08-21' } };
  const leftover = screenSeasonSnowfall(withTotal(145), check);
  assert.equal(leftover.seasonSnowfall, undefined);
  assert.match(leftover.issues.join(' '), /145" withheld: far above the model's 0.3" since 2026-08-21/);
  assert.equal(screenSeasonSnowfall(withTotal(5), check).seasonSnowfall.inches, 5);
  assert.equal(screenSeasonSnowfall(withTotal(5), {}).seasonSnowfall, undefined, 'no check, no publication');
  const days = Array.from({ length: 93 }, (_, i) => new Date(Date.UTC(2026, 7, 21 + i)).toISOString().slice(0, 10));
  const parsed = parseSeasonCheck({ daily_units: { snowfall_sum: 'cm' }, daily: { time: days, snowfall_sum: days.map(() => 2.54) } }, 'u');
  assert.deepEqual([parsed.snowfallInches, parsed.from, parsed.through], [92, '2026-08-21', '2026-11-20']);
  assert.throws(() => parseSeasonCheck({ daily_units: { snowfall_sum: 'cm' }, daily: { time: days, snowfall_sum: days.map((_, i) => i === 5 ? null : 1) } }, 'u'), /incomplete/);
});

const sierraPage = (clock) => `<p>24 Hour Snowfall</p><p>Summit</p><p>Base</p>
<p>12 Hour</p><p>1&#8243;</p><p>0&#8243;</p><p>24 Hour</p><p>6&#8243;</p><p>4&#8243;</p><p>48 Hour</p><p>9&#8243;</p><p>7&#8243;</p>
<p>7-Day</p><p>13&#8243;</p><p>13&#8243;</p><p>Depth</p><p>37&#8243;</p><p>26&#8243;</p><p>YTD</p><p>79&#8243;</p><p>74&#8243;</p>
<p>27°</p><p>High</p><p>34°</p><p>Lifts Open</p><p><strong><em>7</em></strong><span>/14</span></p>
<p>Runs Open</p><p>41</p><span>/50</span><p>Runs Groomed</p><p>23</p><span>/50</span><p>${clock}</p><p>Snow Reporter&#8217;s Message</p>`;
test('Sierra-at-Tahoe reports the summit column with its dated report clock', () => {
  const parsed = parseSierraConditions(sierraPage('Thu Dec 24, 2026 7:00 AM'), 'America/Los_Angeles');
  assert.equal(parsed.snowReportedAt, '2026-12-24T15:00:00.000Z');
  assert.deepEqual(parsed.metrics, { snow24h: 6, snow48h: 9, baseDepth: 37, tempF: 27, liftsOpen: 7, liftsTotal: 14, runsOpen: 41, runsTotal: 50, groomedRuns: 23 });
  assert.equal(parsed.seasonTotalInches, 79);
  assert.throws(() => parseSierraConditions(sierraPage(''), 'America/Los_Angeles'), /no valid report timestamp/);
  assert.throws(() => parseSierraConditions('<p>Closed for the season</p>', 'America/Los_Angeles'), /no snowfall table/);
});


test('Mtnfeed accepts current dated winter summaries with unchanged trail states, not old counts renewed by feed render', () => {
  const now = Date.parse('2026-12-31T19:00:00Z');
  const date = hours => new Date(now - hours * 3600000).toISOString();
  const mountain = (name, summaryAge = 4, changeAge = 72, feedAge = 1) => ({
    Name: name, LastUpdate: date(feedAge), SnowReport: { LastUpdate: date(summaryAge), TotalOpenTrails: 1, TotalTrails: 2 },
    MountainAreas: [{ Trails: [{ StatusEnglish: 'open', Grooming: 'Yes', UpdateDate: date(changeAge) }, { StatusEnglish: 'closed', Grooming: 'No', UpdateDate: date(changeAge) }] }]
  });
  const parse = (Resorts, winter = true) => parseMtnfeedPayload({ Resorts }, { parseTime: reportTimestamp, parseDepth: parseSingleDepth, expectedCount: Resorts.length, winter, now });
  const current = parse([mountain('A'), mountain('B', 6, 48)]);
  assert.equal(current.metrics.runsOpen, 2);
  assert.equal(current.metrics.runsTotal, 4);
  assert.equal(current.metrics.groomedRuns, null, 'old row grooming is not inferred');
  assert.equal(current.terrainReportedAt, date(6), 'oldest daily summary, not the rendering clock');
  assert.equal(current.terrainTimestampKind, 'reported');
  for (const bad of [mountain('B', 25), mountain('B', 4, 169), mountain('B', 4, 72, 9)]) {
    const parsed = parse([mountain('A'), bad]);
    assert.equal(parsed.terrainStatus, 'unverified');
    assert.equal(parsed.metrics.runsOpen, null, 'one invalid member prevents partial totals');
  }
  const summer = parse([mountain('A')], false);
  assert.equal(summer.metrics.runsOpen, null);
  const checkedAt = date(0);
  const later = assessConditions({ ...current, status: 'ok', checkedAt }, checkedAt, now + 19 * 3600000);
  assert.equal(later.terrainStatus, 'stale');
  assert.equal(later.metrics.runsOpen, null);
});

test('Sugar Bowl uses dated visible mountain summary, not snow-only fields or grooming totals', () => {
  const terrain = `<div id="mountain_summary_01_03"><div class="headline_02 b2"><span data-update-id="conditions_number_openruns">49</span><span>/105</span></div><div>Trails Open</div></div>`;
  const page = sugarBowlPage('12/31/2026 10:50 AM') + '<!-- 99/105 Trails Open -->' + '<p>7 /11 Lifts Open</p>' + terrain;
  const result = parseSugarBowlTerrain(page, 'America/Los_Angeles');
  assert.deepEqual(result.metrics, { runsOpen: 49, runsTotal: 105, liftsOpen: 7, liftsTotal: 11 });
  assert.equal(result.terrainReportedAt, '2026-12-31T18:50:00.000Z');
  assert.equal(parseSugarBowlTerrain(page.replace('Trails Open</div>', 'Summer Trails</div>'), 'America/Los_Angeles').terrainStatus, 'unavailable');
  assert.equal(parseSugarBowlTerrain(page.replace('>49</span>', '>106</span>'), 'America/Los_Angeles').terrainStatus, 'unavailable');
});

test('Sunshine extracts only visible current winter status rings and keeps terrain independent of snow failure', async t => {
  const ring = (open, total, label) => `<figure class="total"><div><div class="value">${open}</div><div class="total">of ${total}</div></div><figcaption>${label} Open</figcaption></figure>`;
  const now = Date.parse('2026-12-31T19:00:00Z');
  const page = `<!-- ${ring(999, 999, 'trails')} -->` + ring(12, 12, 'lifts') + ring(103, 139, 'trails');
  const result = parseBanffSunshineTerrain(page, now);
  assert.deepEqual(result.metrics, { runsOpen: 103, runsTotal: 139, liftsOpen: 12, liftsTotal: 12 });
  assert.equal(result.terrainTimestampKind, 'checked');
  assert.equal(parseBanffSunshineTerrain(ring(140, 139, 'trails'), now).terrainStatus, 'unavailable');
  assert.equal(parseBanffSunshineTerrain(ring(1, 2, 'biking trails'), now).terrainStatus, 'unavailable');
  t.mock.timers.enable({ apis: ['Date'], now });
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/terrain') ? new Response(page) : new Response('missing report', { status: 404 }));
  const report = await collectEntry({ name: 'Sunshine', adapter: 'banffsunshine', conditionsUrl: 'https://example.com/snow', terrainUrl: 'https://example.com/terrain', timezone: 'America/Edmonton' });
  assert.equal(report.terrainStatus, 'ready');
  assert.equal(report.metrics.runsOpen, 103);
  assert.equal(report.snowStatus, 'error');
});

test('lift percentage coverage rejects missing, malformed, impossible or stale pairs',async()=>{
 const {hasLiftPercentage}=await import('../scripts/resort-parsers.mjs');
 const r=(o,t,status='ready')=>({terrainStatus:status,metrics:{liftsOpen:o,liftsTotal:t}});
 assert.ok(hasLiftPercentage(r(0,10)));assert.ok(hasLiftPercentage(r(7,10)));
 for(const a of [r(null,10),r(0,null),r(0,0),r(-1,10),r(11,10),r(1.2,10),r(1,10,'stale'),r(0,10,'seasonally-unavailable')])assert.equal(hasLiftPercentage(a),false);
});
test('Killington actual area/card reconciliation never substitutes scheduled lift counts',()=>{
 const card=st=>`<div class="item lift-card lift-row" data-lift-status="${st}"></div>`;
 const html='<h2 id="mountain-status">Mountain Status</h2>Scheduled Lifts 2/3 Open Trails 10/15<h2>Areas</h2><span class="meta-pill">Lifts 1/2</span><span class="meta-pill">Lifts 0/1</span>'+card('open')+card('expected')+card('closed');
 assert.equal(parseKillingtonTerrain(html).liftsOpen,1);assert.equal(parseKillingtonTerrain(html).liftsTotal,3);
 assert.equal(parseKillingtonTerrain(html.replace('data-lift-status="open"','data-lift-status="unknown"')).liftsOpen,null);
});

test('POWDR full public lift roster excludes summer and tube lifts; expected is not running',async()=>{
 const {parsePowdrLifts}=await import('../scripts/resort-parsers.mjs');const now=Date.now();
 const row=(id,status,season='winter',name=id)=>({id,name,status,season,type:'quad',updated:Math.floor(now/1000)});
 const rows=[row('chair','open'),row('tram','expected','all'),row('bike','open','summer'),row('tube','open','winter','Tubing Hill')];
 assert.deepEqual(parsePowdrLifts(rows,now),{liftsOpen:1,liftsTotal:2});
 assert.deepEqual(parsePowdrLifts([...rows,rows[0]],now),{});
 assert.deepEqual(parsePowdrLifts(rows.map(r=>({...r,updated:r.updated-2*86400})),now),{});
});

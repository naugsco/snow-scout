import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadAllResorts } from '../scripts/fetch_resort_conditions.mjs';
import { normalizeConditionMetrics, isFresh, REPORT_MAX_AGE_MS, TERRAIN_KEYS } from '../js/condition-data.js';
import { forecastIsCurrent } from '../js/weather-data.js';

const read = async (name) => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), 'utf8'));

test('published condition snapshot covers every canonical resort and contains no unverified numeric conditions', async () => {
  const data = await read('resort-conditions');
  assert.equal(data.schemaVersion, 2);
  assert.deepEqual(Object.keys(data.resorts).sort(), [...loadAllResorts().keys()].sort());
  for (const [key, entry] of Object.entries(data.resorts)) {
    assert.deepEqual(normalizeConditionMetrics(entry.metrics).metrics, { liftsTotal:null,pisteKmOpen:null,pisteKmTotal:null,...entry.metrics }, key);
    for (const [status, stamp, fields] of [
      [entry.snowStatus, entry.snowReportedAt, ['snow24h', 'snow48h', 'snow72h', 'daysSinceSnow', 'baseDepth', 'tempF']],
      [entry.terrainStatus, entry.terrainReportedAt, TERRAIN_KEYS]
    ]) {
      if (status !== 'ready') assert.ok(fields.every(field => entry.metrics[field] == null), key);
      else assert.ok(isFresh(stamp, (fields[0] === 'snow24h' ? entry.snowSourceKind === 'model' || entry.adapter === 'open-meteo' : ['checked', 'feed'].includes(entry.terrainTimestampKind)) ? 8 * 3600000 : REPORT_MAX_AGE_MS, Date.parse(entry.checkedAt)), key);
    }
    if (entry.adapter === 'open-meteo') {
      assert.equal(entry.metrics.runsOpen, null, key);
      assert.equal(entry.metrics.runsTotal, null, key);
      assert.equal(entry.metrics.groomedRuns, null, key);
    }
    if(entry.snowfallReconstruction) {
      assert.equal(entry.snowSourceKind,'reported',key);
      assert.equal(entry.snowStatus,'ready',key);
      assert.equal(entry.snowfallReconstruction.method,'official-report-day-sum',key);
      for(const [field,w] of Object.entries(entry.snowfallReconstruction.windows)){
        assert.ok(['snow48h','snow72h'].includes(field),key);
        assert.equal(w.inches,entry.metrics[field],key);
        assert.equal(w.reportDays.length,Number(field.slice(4,-1))/24,key);
        assert.ok(Math.abs(w.seasonCounterTo-w.seasonCounterFrom-w.inches)<.011,key);
        assert.equal(w.toReportAt,entry.snowReportedAt,key);
        assert.ok(Date.parse(w.fromReportAt)<Date.parse(w.toReportAt),key);
      }
    }
    for (const url of Object.values(entry.sources || {})) {
      if (!url) continue;
      assert.ok(![...new URL(url).searchParams.keys()].some(key => /token|secret|auth/i.test(key)), key);
    }
  }
});

test('published forecast snapshot accounts for all resorts and dates every successful forecast', async () => {
  const data = await read('resort-forecasts');
  assert.equal(data.schemaVersion, 2);
  assert.deepEqual(Object.keys(data.resorts).sort(), [...loadAllResorts().keys()].sort());
  for (const [key, forecast] of Object.entries(data.resorts)) {
    if (forecast.status === 'error') { assert.ok(forecast.error && forecast.checkedAt, key); continue; }
    assert.ok(forecastIsCurrent(forecast, Date.parse(forecast.updatedAt)), key);
    assert.ok(forecast.recentConditions && forecast.recentConditionsAt, key);
    assert.equal(forecast.dailyTime.length, forecast.dailySnowfall.length, key);
    assert.equal(forecast.dailyTime.length, 16, key);
    assert.ok(forecast.dailySnowfall.every(n => n === null || Number.isFinite(n) && n >= 0), key);
    assert.equal(Date.parse(forecast.periodEnd) - Date.parse(forecast.periodStart), 72 * 3600000, key);
    if(forecast.remainingToday?.status==='ok') {
      const remaining=forecast.remainingToday;
      assert.equal(remaining.date,forecast.dailyTime[0],key);
      assert.equal(remaining.start,forecast.periodStart,key);
      assert.ok(remaining.hourlySnowfallInches.length>0&&remaining.hourlySnowfallInches.length<=24,key);
      assert.ok(remaining.hourlySnowfallInches.every(value=>value===null||(Number.isFinite(value)&&value>=0)),key);
    }
    const preservation=forecast.snowPreservation;
    if (preservation) {
      assert.equal(preservation.version,1,key);
      if (preservation.status === 'unavailable') assert.ok(preservation.reason,key);
      else {
        assert.equal(preservation.status,'ok',key);
        assert.equal(preservation.hours,336,key);
        assert.equal(preservation.asOf,forecast.periodStart,key);
        assert.equal(Date.parse(preservation.asOf)-Date.parse(preservation.windowStart),336*3600000,key);
        assert.ok(preservation.creditInches>=0&&preservation.creditInches<=preservation.snowfallInches,key);
        assert.equal(preservation.lastSnowAt===null,preservation.snowfallInches===0,key);
      }
    }
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRefreshSchedule } from '../worker/refresh-schedule.mjs';
import worker from '../worker/index.mjs';
import { readFile } from 'node:fs/promises';

const now = Date.parse('2026-12-02T12:47:00Z');
const env = { GITHUB_REFRESH_TOKEN: 'test-only-token' };
const run = (ageMinutes, extra = {}) => ({ id: 123, status: 'completed', conclusion: 'success',
  created_at: new Date(now - (ageMinutes + 3) * 60000).toISOString(),
  updated_at: new Date(now - ageMinutes * 60000).toISOString(), ...extra });
function api(runs, dispatchStatus = 204) {
  const calls = [];
  return { calls, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return url.includes('/runs?') ? Response.json({ workflow_runs: runs }) : new Response(null, { status: dispatchStatus });
  } };
}

test('independent timer dispatches only the fixed refresh workflow on main when overdue', async () => {
  const mock = api([run(90)]);
  assert.deepEqual(await runRefreshSchedule(env, { ...mock, now }), { status: 'dispatched' });
  assert.equal(mock.calls.length, 2);
  const dispatch = mock.calls[1];
  assert.equal(dispatch.url, 'https://api.github.com/repos/naugsco/snow-scout/actions/workflows/fetch-conditions.yml/dispatches');
  assert.equal(dispatch.options.method, 'POST');
  assert.deepEqual(JSON.parse(dispatch.options.body), { ref: 'main', inputs: { backup: 'true' } });
  assert.equal(dispatch.options.headers.Authorization, 'Bearer test-only-token');
  assert.ok(mock.calls.every(call => call.options.redirect === 'manual'));
  assert.ok(mock.calls.every(call => call.options.signal instanceof AbortSignal));
});

test('recent successful native/manual runs and active runs suppress duplicate dispatches', async () => {
  for (const [runs, status] of [
    [[run(30)], 'already-attempted'],
    [[run(5, { conclusion: 'failure' })], 'already-attempted'],
    [[run(46)], 'already-attempted'],
    [[run(5, { status: 'queued', conclusion: null }), run(120)], 'already-running'],
    [[run(5, { status: 'in_progress', conclusion: null }), run(120)], 'already-running']
  ]) {
    const mock = api(runs);
    assert.equal((await runRefreshSchedule(env, { ...mock, now })).status, status);
    assert.equal(mock.calls.length, 1);
  }
  for (const runs of [[], [run(48, { conclusion: 'failure' })], [run(60)]]) {
    assert.equal((await runRefreshSchedule(env, { ...api(runs), now })).status, 'dispatched');
  }
});

test('missing credentials, stuck runs, API/schema failures and failed dispatches surface errors', async () => {
  await assert.rejects(runRefreshSchedule({}, { fetchImpl() { assert.fail('must not request'); } }), /GITHUB_REFRESH_TOKEN/);
  await assert.rejects(runRefreshSchedule(env, { ...api([run(90, { status: 'queued' })]), now }), /more than one hour/);
  for (const status of [301, 302, 307, 401, 403, 429, 502]) {
    await assert.rejects(runRefreshSchedule(env, { fetchImpl: async () => new Response(null, { status }), now }), new RegExp(`HTTP ${status}`));
  }
  for (const payload of [{}, { workflow_runs: [{}] }, { workflow_runs: 'bad' }]) {
    await assert.rejects(runRefreshSchedule(env, { fetchImpl: async () => Response.json(payload), now }), /invalid GitHub/);
  }
  await assert.rejects(runRefreshSchedule(env, { ...api([], 403), now }), /dispatch failed \(HTTP 403\)/);
  await assert.rejects(runRefreshSchedule(env, { ...api([], 302), now }), /dispatch failed \(HTTP 302\)/);
  await assert.rejects(worker.scheduled({}, {}), /GITHUB_REFRESH_TOKEN/);
});

test('primary and backup use the same two-hour UTC windows with no public dispatch route', async () => {
  const config = JSON.parse(await readFile(new URL('../worker/wrangler.jsonc', import.meta.url)));
  assert.deepEqual(config.triggers.crons, ['47 */2 * * *']);
  const workflow = await readFile(new URL('../.github/workflows/fetch-conditions.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes("cron: '17 */2 * * *'"));
  assert.equal(config.vars.OPENWEATHER_ENABLED, 'true');
  assert.equal((await worker.fetch(new Request('https://worker/api/refresh', { method: 'POST' }), env)).status, 405);
});

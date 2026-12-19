import { refreshWindowStart } from '../js/resort-refresh-window.mjs';

// Fixed repository/workflow: the secret needs only Actions read/write on snow-scout.
const WORKFLOW = 'https://api.github.com/repos/naugsco/snow-scout/actions/workflows/fetch-conditions.yml';
const STUCK_MS = 60 * 60 * 1000;

export async function runRefreshSchedule(env, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!env.GITHUB_REFRESH_TOKEN) throw new Error('GITHUB_REFRESH_TOKEN is required for scheduled refreshes.');
  const headers = {
    'Authorization': `Bearer ${env.GITHUB_REFRESH_TOKEN}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'SnowScoutRefreshScheduler/1.0'
  };
  const response = await fetchImpl(`${WORKFLOW}/runs?branch=main&per_page=5`, {
    // Older Workers compatibility dates do not support redirect: 'error'.
    // Return redirects without following them; the status check below rejects them.
    headers, redirect: 'manual', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Refresh schedule could not read GitHub runs (HTTP ${response.status}).`);
  const { workflow_runs: runs } = await response.json();
  if (!Array.isArray(runs) || runs.some(run => !Number.isFinite(Date.parse(run.created_at))
      || !Number.isFinite(Date.parse(run.updated_at)) || typeof run.status !== 'string')) {
    throw new Error('Refresh schedule received invalid GitHub run metadata.');
  }
  // A native scheduled/manual run may already be collecting data. Do not add duplicates.
  const active = runs.find(run => run.status !== 'completed');
  if (active) {
    if (now - Date.parse(active.created_at) > STUCK_MS) throw new Error('A refresh run has been pending/active for more than one hour.');
    return { status: 'already-running', runId: active.id };
  }
  const windowStart = refreshWindowStart(now);
  // Back up missed runs. A failed attempt can indicate a provider cooldown.
  const attempted = runs.find(run => Date.parse(run.created_at) >= windowStart
    || Date.parse(run.updated_at) >= windowStart);
  if (attempted) return { status: 'already-attempted', runId: attempted.id };

  const dispatched = await fetchImpl(`${WORKFLOW}/dispatches`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { backup: 'true' } }), redirect: 'manual', signal: AbortSignal.timeout(15000)
  });
  if (dispatched.status !== 204) throw new Error(`Refresh schedule dispatch failed (HTTP ${dispatched.status}).`);
  return { status: 'dispatched' };
}

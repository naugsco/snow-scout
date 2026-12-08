// Site usage counter. Stores only aggregate counts per UTC day, event and
// value (see js/usage-events.js for the words allowed): no IP address, cookie,
// user agent, typed text or visitor id. The page sends one batch per visit.
import { MAX_BODY_BYTES, MAX_ENTRIES, MAX_COUNT, validUsage } from '../js/usage-events.js';

export { MAX_BODY_BYTES };
// Batches per UTC day. Real traffic is far below this; it bounds what forged
// requests can add and how much work the Durable Object does in a day.
export const DAILY_BATCH_LIMIT = 5000;
const MAX_SUMMARY_DAYS = 365;

// Returns the batch's entries, or null if anything in it is not allowed.
export function parseUsage(text) {
  if (typeof text !== 'string' || text.length > MAX_BODY_BYTES) return null;
  let body;
  try { body = JSON.parse(text); } catch { return null; }
  const events = body?.events;
  if (!Array.isArray(events) || !events.length || events.length > MAX_ENTRIES) return null;
  const seen = new Set();
  const entries = [];
  for (const entry of events) {
    if (!Array.isArray(entry) || entry.length !== 3) return null;
    const [event, value, count] = entry;
    if (!validUsage(event, value) || !Number.isInteger(count) || count < 1 || count > MAX_COUNT) return null;
    const key = `${event}\n${value}`;
    if (seen.has(key)) return null;
    seen.add(key);
    entries.push({ event, value, count });
  }
  return entries;
}

export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Storage logic over a SQL executor with Durable Object semantics:
// exec(query, ...bindings) returns a cursor with toArray().
export function createUsageStore(sql, now = Date.now) {
  sql.exec(`CREATE TABLE IF NOT EXISTS usage (
    day TEXT NOT NULL, event TEXT NOT NULL, value TEXT NOT NULL,
    count INTEGER NOT NULL, PRIMARY KEY (day, event, value))`);
  sql.exec('CREATE TABLE IF NOT EXISTS daily_batches (day TEXT PRIMARY KEY, count INTEGER NOT NULL)');
  return {
    record(entries) {
      const day = utcDay(now());
      const [row] = sql.exec('SELECT count FROM daily_batches WHERE day = ?', day).toArray();
      if (row && row.count >= DAILY_BATCH_LIMIT) return false;
      sql.exec(`INSERT INTO daily_batches (day, count) VALUES (?, 1)
        ON CONFLICT(day) DO UPDATE SET count = count + 1`, day);
      for (const { event, value, count } of entries) {
        sql.exec(`INSERT INTO usage (day, event, value, count) VALUES (?, ?, ?, ?)
          ON CONFLICT(day, event, value) DO UPDATE SET count = count + excluded.count`, day, event, value, count);
      }
      return true;
    },
    summary(days) {
      if (!Number.isInteger(days) || days < 1 || days > MAX_SUMMARY_DAYS) throw new Error(`days must be 1–${MAX_SUMMARY_DAYS}.`);
      const since = utcDay(now() - (days - 1) * 86400000);
      const rows = sql.exec(`SELECT day, event, value, count FROM usage
        WHERE day >= ? ORDER BY day DESC, event, count DESC, value`, since).toArray();
      // A batch is sent each time a visitor hides or leaves the page.
      const batches = sql.exec('SELECT day, count FROM daily_batches WHERE day >= ? ORDER BY day DESC', since).toArray();
      return { since, days, rows, batches };
    },
  };
}

export class UsageCounter {
  constructor(ctx) {
    this.store = createUsageStore(ctx.storage.sql);
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/api/usage') {
      const entries = parseUsage(await request.text());
      if (!entries) return new Response('Invalid usage batch.', { status: 400 });
      return new Response(null, { status: this.store.record(entries) ? 204 : 429 });
    }
    if (request.method === 'GET' && url.pathname === '/api/usage/summary') {
      const days = Number(url.searchParams.get('days') || 30);
      try {
        return Response.json(this.store.summary(days), { headers: { 'Cache-Control': 'no-store' } });
      } catch (error) {
        return Response.json({ error: error.message }, { status: 400 });
      }
    }
    return new Response('Not found.', { status: 404 });
  }
}

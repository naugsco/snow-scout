// One scheduler per provider/account in this document. Cache hits never reserve
// a provider request; only response freshness permits retained tile bytes.
export function createWeatherTileLoader({ spacingMs = 0, limit = 90, concurrency = 4,
  maxBytes = 16 * 1024 * 1024, maxEntries = 256, fetchImpl = (...args) => fetch(...args) } = {}) {
  const cache = new Map(), freshness = new WeakMap(), pending = new Map(), queue = [], starts = [];
  let bytes = 0, active = 0, nextAt = 0, timer = null, closed = false;
  const aborted = () => new DOMException('Weather request cancelled.', 'AbortError');
  function forget(key) { const entry = cache.get(key); if (entry) { bytes -= entry.blob.size; cache.delete(key); } }
  function cacheBlob(url, blob, headers) {
    const control = headers.get('cache-control') || '';
    const age = /(?:^|,)\s*max-age=(\d+)/i.exec(control);
    if (!age || /(?:no-store|no-cache)/i.test(control)) return;
    const lifetime = Math.max(0, Number(age[1]) - Number(headers.get('age') || 0));
    if (!Number.isFinite(lifetime) || !lifetime) return;
    const expires = Date.now() + lifetime * 1000;
    freshness.set(blob, expires);
    if (blob.size > maxBytes) return;
    forget(url); cache.set(url, { blob, expires }); bytes += blob.size;
    while (bytes > maxBytes || cache.size > maxEntries) forget(cache.keys().next().value);
  }
  function finish(job, error, blob) {
    // Remove before resolving: a no-store consumer may immediately request the
    // same URL again, and must not join an already-settled job.
    if (pending.get(job.url) === job) pending.delete(job.url);
    for (const waiter of job.waiters) {
      waiter.signal?.removeEventListener('abort', waiter.abort);
      if (error) waiter.reject(error); else waiter.resolve(blob);
    }
    job.waiters.clear();
  }
  function pump() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (closed || active >= concurrency || !queue.length) return;
    const now = Date.now();
    while (starts.length && starts[0] <= now - 60000) starts.shift();
    const delay = Math.max(0, nextAt - now, starts.length >= limit ? starts[0] + 60000 - now : 0);
    if (delay) { timer = setTimeout(pump, delay); return; }
    queue.sort((a, b) => a.priority - b.priority);
    const job = queue.shift();
    if (!job.waiters.size) { pump(); return; }
    job.started = true; active++; starts.push(now); nextAt = now + spacingMs;
    (async () => {
      const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(8000)]);
      const response = await fetchImpl(job.url, { signal, redirect: 'manual' });
      if (!response.ok) {
        const error = new Error(`Weather tiles unavailable (HTTP ${response.status}).`);
        error.status = response.status; throw error;
      }
      if (!response.headers.get('content-type')?.startsWith('image/')) throw new Error('Weather provider returned an invalid tile.');
      const blob = await response.blob();
      if (!blob.size || blob.size > 2 * 1024 * 1024) throw new Error('Weather provider returned an invalid tile size.');
      cacheBlob(job.url, blob, response.headers);
      return blob;
    })().then(blob => finish(job, null, blob), error => finish(job, error)).finally(() => {
      if (pending.get(job.url) === job) pending.delete(job.url);
      active--; pump();
    });
    pump();
  }
  function load(url, { signal, priority = 0 } = {}) {
    if (closed || signal?.aborted) return Promise.reject(aborted());
    const entry = cache.get(url);
    if (entry && entry.expires > Date.now()) {
      cache.delete(url); cache.set(url, entry);
      return Promise.resolve(entry.blob);
    }
    forget(url);
    let job = pending.get(url);
    if (!job) {
      job = { url, priority, waiters: new Set(), controller: new AbortController(), started: false };
      pending.set(url, job); queue.push(job);
    }
    job.priority = Math.min(job.priority, priority);
    const promise = new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, abort: null };
      waiter.abort = () => {
        job.waiters.delete(waiter); signal.removeEventListener('abort', waiter.abort); reject(aborted());
        if (!job.waiters.size) {
          if (pending.get(url) === job) pending.delete(url);
          const index = queue.indexOf(job); if (index >= 0) queue.splice(index, 1);
          job.controller.abort(); pump();
        }
      };
      job.waiters.add(waiter); signal?.addEventListener('abort', waiter.abort, { once: true });
    });
    pump(); return promise;
  }
  function cancelAll(error) {
    for (const job of pending.values()) { finish(job, error); job.controller.abort(); }
    pending.clear(); queue.length = 0;
    if (timer) { clearTimeout(timer); timer = null; }
  }
  return { load, cancelAll, freshUntil: blob => freshness.get(blob) || 0,
    promote(url, priority) { const job = pending.get(url); if (job) job.priority = Math.min(job.priority, priority); },
    stats: () => ({ cached: cache.size, bytes, queued: queue.length, active, recentRequests: starts.length }),
    destroy() { closed = true; cancelAll(aborted()); cache.clear(); bytes = 0; }
  };
}

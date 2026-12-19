// Server-side collection only. Retry one transient failure; never substitute old data.
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);
const TRANSIENT_HTTP = new Set([502, 503, 504]);

export class WeatherRateLimitError extends Error {
  constructor(headers) {
    const details = ['Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Window', 'X-RateLimit-Reset']
      .map(name => [name, headers.get(name)])
      .filter(([, value]) => value !== null)
      .map(([name, value]) => `${name}=${value}`)
      .join(', ');
    super(`Open-Meteo rate limit (HTTP 429)${details ? `: ${details}` : '.'}`);
  }
}

export async function fetchWeatherJson(url, {
  fetchImpl = fetch,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  onRetry = message => console.warn(message)
} = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
    } catch (error) {
      const code = error.cause?.code || error.code;
      if (attempt === 0 && (TRANSIENT_CODES.has(code) || error.name === 'TimeoutError')) {
        onRetry(`Weather request ${code || error.name}; retrying once in 1 second.`);
        await wait(1000);
        continue;
      }
      throw new Error(`Weather request failed: ${error.message}${code ? ` (${code})` : ''}`, { cause: error });
    }
    if (!response.ok) {
      if (response.status === 429) {
        const error = new WeatherRateLimitError(response.headers);
        try {
          await response.body?.cancel();
        } catch (cause) {
          error.cause = cause;
        }
        throw error;
      }
      await response.body?.cancel();
      if (attempt === 0 && TRANSIENT_HTTP.has(response.status)) {
        onRetry(`Weather request HTTP ${response.status}; retrying once in 1 second.`);
        await wait(1000);
        continue;
      }
      throw new Error(`Weather request failed (HTTP ${response.status}).`);
    }
    // Invalid JSON or schema is not a transient connection failure.
    return response.json();
  }
}

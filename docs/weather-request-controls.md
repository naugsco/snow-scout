# OpenWeather request controls

Implemented Nov 6, 2026. This supersedes the uncontrolled direct-tile path described in the incident audit.

## Request path and limits

Browser overlays now use only a configured weather gateway. `js/weather-config.js` defaults to `apiBase: null` in the static artifact, so Pages makes no OpenWeather tile requests. No browser module reads the old `data/config.json` key or includes an appid parameter. Local `server/travel-server.mjs` supplies `/api/weather` as the public gateway path; the key stays in its server environment.

`server/weather-tiles.mjs` owns a rolling 60-second budget of at most 45 upstream attempts across all supported layers and clients served by that gateway instance. Failed attempts count. Concurrent identical tile requests share one promise. Coordinates/layers are allowlisted and restricted to zoom 0–6. Every upstream call uses an 8-second timeout and refuses redirects. Errors do not expose upstream URLs, response bodies or keys.

The service starts paused unless both `OPENWEATHER_ENABLED=true` and `OPENWEATHER_API_KEY` are set. An explicitly enabled process waits 60 seconds after startup before sending requests, draining the preceding process's rate window. HTTP 429 pauses all upstream layers for at least 15 minutes and honors longer Retry-After values. HTTP 401/403 holds the circuit open until service reconfiguration/restart. Connection, response/body and other provider errors cause at least a one-minute pause. There are no automatic upstream retries. Successful responses are not persisted or given new caching freshness; a permitted caching policy is still to be agreed with the provider.

A Cesium tile error disables retry and removes every OpenWeather layer in the current document, including other map viewers sharing the gateway. Those viewers stop requesting images until page reload. Radar remains independent. The gateway enforces the budget across separate tabs even though browser pause state is document-scoped.

## Deployment boundary

The bundled gateway is still loopback-only for local development. Do not remove those safeguards or expose it publicly without the production backend rollout. Use exactly one gateway process per key. Multiple independent processes, other apps using the key, or old browser tabs still running old direct-tile code are outside this limiter. A multi-instance deployment must use a central atomic limiter/circuit store. A restart cannot guarantee preservation of long provider cooldowns across processes; leave the service explicitly disabled during an account suspension and until the provider confirms restoration.

The public static site cannot enable these overlays without a deployed controlled backend. Production hosting/origin controls, persistent global circuit state and caching license review remain required before enabling shared public access. No service was deployed and no account subscription was changed.

## Safe local operation

The preview is running on port 4176 with OpenWeather paused. Clicking Clouds, Precip or Temp reports that state without contacting OpenWeather. Existing Open-Meteo forecasts and RainViewer radar have separate request paths.

Close/reload old maps and tabs, especially generic static previews, so their previously loaded JavaScript cannot continue direct calls. This change cannot unblock a suspended provider account by itself.

Only after the account is restored, use the existing git-ignored `.env.travel` (permission 600) and privately set OPENWEATHER_API_KEY plus OPENWEATHER_ENABLED=true. Do not copy a real key into example files, public config or chat. Stop any generic static server serving the repository root before creating a secret file. Run the existing Node env-file preview command, wait the one-minute warmup, then explicitly reopen a weather layer. For production, use the backend host's secret store. The former local JSON key is ignored by this implementation.

## Verification

77 Node tests and 13 Python tests passed. Tests cover a 55-request burst admitting only 45 upstream calls, 60-second rolling recovery, cross-layer in-flight deduplication, default pause/startup delay, long Retry-After, auth rejection, malformed responses, connection errors, invalid coordinates, secret redaction, shared-viewer shutdown without disabling radar, static no-direct-access behavior, and actual localhost HTTP routes. All OpenWeather responses were mocked: no blocked-key probe was made.

Browser: opening the globe and selecting Clouds showed the paused-service message; Radar remained selected/available. Screenshot: output/travel-build-qa/weather-paused.png. No real-key success path was exercised during the block. Syntax, packaging and diff checks passed.

## Production deployment — Nov 6

Supersedes the local-only deployment boundary above: Cloudflare Worker `snow-scout-weather` is live at https://snow-scout-weather.nick-naugle.workers.dev . The GitHub Pages client is configured to use its `/api/weather` path. Production uses the fixed SQLite Durable Object `openweather-account-v1`, storing rolling request reservations before upstream calls and persisting quota/auth cooldowns. Worker instances share this account object. Storage failure stops requests. CORS accepts the existing GitHub Pages origin; no local-server security restrictions were removed.

OPENWEATHER_ENABLED remains false. No subscription upgrade was made. Automatic approval review rejected importing the local API key into Cloudflare without specific user approval; the backend was deployed without a credential. This does not prevent the backend/status route or frontend connection from working. Full credential/activation/reset instructions are in worker/README.md. Actual OpenWeather tile requests remain untested until account restoration and explicit activation.

## Overlay recovery — December 4, 2026

Nick reported the OpenWeather account restored and approved publishing and
deployment. `OPENWEATHER_ENABLED=true` and reset ID `restored-20261204` activate
the existing private credential after a one-minute warmup. The same durable
account object preserves its 45/minute budget and provider cooldowns.

The tile gateway also used `redirect:'error'`, which the Workers runtime rejects
before making a request. It now uses `redirect:'manual'` and rejects every
non-success response without following redirects. A local workerd check with
fake credentials and mocked outbound responses reproduced the old failure with
zero upstream calls, then verified image success and refusal of 301/302/303/307/308
responses. The installed workerd supports compatibility dates through September
22, so this check used `2026-09-22`; production remains on `2026-11-06`.

RainViewer is independent. Live static radar loaded, but playback exceeded its
rate limit: a failed tile returned HTTP 429, `Retry-After:60`, and usage 1052 in
the current minute. Missing CORS headers on that error made the browser report
a CORS failure. Radar now uses 512px tiles, limits tile attempts to 90 per rolling
minute shared across this document's viewers, and waits for visible globe tiles
to finish loading before advancing playback. Cesium scheduler deferrals release
their reservation. A provider error stops radar playback and removes that radar
layer, disables retries, and requires an explicit retry after a minute. Radar
metadata bypasses the browser cache; the extra world-tile validation probe is
removed. The existing three-frame imagery-layer cache stays bounded.

Playback can pause while tiles wait for the budget. Separate tabs/devices using
the same public IP are outside this document's limiter. RainViewer documents a
100/IP/minute allowance; the observed endpoint currently advertised 500.
Reference: https://www.rainviewer.com/api/transition-faq.html.

Verification: 162 Node tests and 20 Python tests passed, public packaging and
Worker dry-run succeeded. In the packaged browser preview, radar frames advanced
for several minutes without the original tile/CORS errors. After activation,
real Clouds, Precipitation and Temperature tiles each returned HTTP 200 with a
nonempty PNG through the production gateway from the live site origin.

The activated Worker version is `4bb7d7d4-29b5-454b-9618-6631568d79a6`.
Live status reports enabled=true and persistentQuota=true. Opening Clouds on
the unpaced globe immediately exceeded the gateway's 45/minute allowance,
causing local HTTP 429 responses and the browser's stop-on-error hold. The
browser now spaces OpenWeather tile attempts at least 1,600ms apart across layers
and viewers using the gateway (at most 38 attempts in a rolling minute). A first
40/minute burst limiter still failed at minute boundaries because requests reached
the backend after their browser reservation time; evenly spacing them avoids
that burst. Excess tiles defer through Cesium; the scheduler's own deferrals do
not consume the next request slot. Provider errors still stop requests. Tiles
load gradually, especially for multiple simultaneous layers; other users/tabs
remain outside this document budget and are governed by the durable account limit.

The complete globe Clouds layer loaded with 109 successful tile requests and no
overlay error under even spacing. On the deployed mountain page, Clouds,
Precipitation and Temperature remained active with every observed gateway tile
returning HTTP 200. Its weather launcher overlapped Radar while the panel was
open; the mountain stylesheet now hides that launcher until the panel closes.
Normal clicks then activated all four overlays, including Radar, without an
overlay error. The panel's close control restores the launcher.

## Buffered loading and playback — December 4, 2026

Supersedes the terrain-driven tile loading and global `globe.tilesLoaded` playback
gate above. Weather now assembles a four-tile, zoom-1 world overview into one
geographic image. Cesium's `SingleTileImageryProvider.fromUrl` decodes that image
before display, so terrain detail cannot multiply weather requests. Clouds,
Precipitation and Temperature remain static weather maps; the timeline only
changes observed RainViewer radar frames.

After the camera stops for 500ms, visible-region refinement selects at most 12
OpenWeather tiles (source zoom capped at 6). The complete overview stays visible
until its regional replacement is decoded. Camera movement cancels queued work
for obsolete regions. Mosaics are resampled from Web Mercator into WGS84 latitude
rows, including wrapped dateline coordinates. Stretching a Mercator PNG directly
onto a geographic rectangle would misalign weather with the map.

Radar prepares complete frame images at a view-appropriate resolution, using at
most four source tiles per frame and source zoom capped at 7. Playback buffers
the observed timeline independently of terrain and other overlays. A missing
frame holds the last complete image and timestamp while reporting buffering.
A warm global timeline keeps playing while a sharper regional timeline loads.
Prepared frames replace predecessors in the same imagery stack position.
Scrubbing, layer removal and teardown cannot attach an image after cancellation.

The document-wide radar loader allows at most 90 attempts per rolling minute,
up to four in flight and at least 100ms between admissions. Cache hits precede
quota reservation. Retained blobs require an explicit, unexpired HTTP `max-age`,
reduced by `Age`; `no-store`/`no-cache` responses are not retained. The source LRU
is capped at 256 entries/16 MiB. Per-viewer rendered radar images are capped at
32 entries/8 MiB. This is an in-memory cache, without persistence or an invented
provider freshness TTL. Composed frames inherit the earliest source-tile expiry.
RainViewer recommends caching in its API documentation:
https://www.rainviewer.com/api.html.

OpenWeather still spaces real requests at least 1,600ms apart and uses a smaller
40/minute browser allowance shared per gateway/document. The backend remains
the fixed durable 45/minute account limiter with the same error holds. No shared
OpenWeather cache or subscription change is introduced. The gateway's `no-store`
policy is preserved and the client tile loader retains no response cache; only
active overview/detail images are held for display. Other visitors and tabs
remain governed by the account-wide backend allowance.

Live-provider preview: Radar first display measured 1.58s and Clouds overview
5.25s in that run. A complete radar timeline used 52 requests (13 frames × four
tiles). Two complete loops advanced at approximately 1,200ms/frame even while
Clouds and Precipitation loaded (four requests each). A subsequent warm loop
issued zero additional radar requests. No provider errors were observed.
Synthetic pixel checks verified the geographic mosaic at northern, equatorial
and southern latitudes; unit checks cover dateline wrapping and request bounds.
These are measured preview results, not guaranteed network timings.

The full suite passes 172 JavaScript and 20 Python tests. Public packaging
includes the new modules automatically through the existing JS allowlist.

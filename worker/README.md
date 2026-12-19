# Snow Scout weather backend

Production: https://snow-scout-weather.nick-naugle.workers.dev

## Independent resort refresh timer

Activated December 3, 2026 in **nick.naugle@gmail.com's account**
(`7b101566461676467044e9fdcd02b36b`), not the separate `naugs.co@gmail.com`
account. `GITHUB_REFRESH_TOKEN` is an encrypted production secret, limited to
Actions read/write on `naugsco/snow-scout`; renew it before **March 3, 2027**.
Production Worker version: `8d989c78-4022-4b7a-a802-cce4fbe519f9`.
A cloud-hosted scheduled-handler test using the stored secret dispatched
[refresh run 47163299309](https://github.com/naugsco/snow-scout/actions/runs/47163299309).
This verifies a real cloud-to-GitHub dispatch separately from the hourly Cron
registration; it is not a claim that a natural hourly tick was observed.

`fetch-conditions.yml` is scheduled for minute 17 of every even UTC hour.
`refresh-schedule.mjs` checks at minute 47 and dispatches only if the window
has no refresh attempt and no collection is queued or running. A failed
attempt also suppresses backup dispatch for that window. The workflow checks
the published snapshot again after acquiring its concurrency slot.
Runs pending/active for over an hour, invalid API
responses, missing credentials and dispatch failures raise errors in the Cron
invocation. The collection job has a 20-minute runtime limit; the separate
archive job can hold their shared data queue for up to 30 minutes.

This provides an independent trigger, not a guarantee of GitHub runner or
weather-provider uptime. GitHub's scheduled events had 8–24 hour gaps in the
December 2 diagnosis, while workflow dispatch started promptly. Changing only
the native cron expression would not address those missed events.

**Credential setup and renewal:**

1. Create a fine-grained GitHub personal access token owned by `naugsco`, limited
   to the `snow-scout` repository, with **Actions: read and write** (Metadata read
   is implicit). Choose an expiry and arrange renewal before it expires. No
   Contents permission or access to other repositories is needed. Token setup:
   https://github.com/settings/personal-access-tokens/new
2. On Nick's Mac, use Wrangler's private interactive prompt (never paste a token
   into a chat, command argument, frontend file or committed config):

   ```sh
   node /Users/nnaugle/Sites/nicknaugle/node_modules/wrangler/bin/wrangler.js secret put GITHUB_REFRESH_TOKEN --config worker/wrangler.jsonc
   ```

3. Publish the repository changes, then deploy using the command below. Confirm
   secret **names only** with `wrangler secret list --config worker/wrangler.jsonc`.
   Cron propagation can take up to 15 minutes. Watch a real scheduled invocation
   with `wrangler tail --config worker/wrangler.jsonc` and check that an overdue
   refresh produces a `workflow_dispatch` Actions run and then a successful Pages
   deployment. An existing native/manual attempt should log `already-attempted`.
4. Check live `data/resort-forecasts.json` and `data/resort-conditions.json`
   timestamps and coverage, including Heavenly and Northstar. A green workflow
   can still contain per-resort provider failures; read the forecast summary and
   source-health artifact. The forecast/season-check requests retry one transient
   502/503/504 or connection/timeout error after one second; quota, auth,
   certificate, JSON and schema failures are not retried. A 429 stops the
   workflow before publication and logs rate-limit headers when supplied.
   The season snowfall check is reused across refreshes for the same UTC day
   and terrain location. Failure never renews an old report or invents
   weather/terrain values.

The token is used only by the scheduled handler, against a fixed GitHub API
repository/workflow URL. There is no public HTTP dispatch endpoint. Do not
upload Nick's broad local `gh` login credential as a substitute. To disable the
independent timer, remove `triggers.crons` and deploy; the native GitHub schedule
remains available.

Runtime gotcha: the Worker's `2026-11-06` compatibility date rejects Fetch
`redirect: 'error'` without an additional compatibility flag, although Node's
tests accept it. The scheduler uses `redirect: 'manual'` and rejects every
non-success HTTP status, so credentials are never followed to a redirect
destination. Verify changes with Wrangler's cloud-hosted runtime as well as
Node tests. `wrangler dev --remote --test-scheduled --config worker/wrangler.jsonc`
uses the stored secret without exposing its value; invoking `/__scheduled`
can dispatch a real refresh. The SQLite warning from remote development does
not affect this handler, which never calls the weather or click Durable Objects.

References: [GitHub schedule limitations](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows),
[workflow dispatch permissions](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event),
[Cloudflare Cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

This is a dedicated Cloudflare Worker on Nick's existing account. It leaves the GitHub Pages frontend in place. All weather requests use one SQLite-backed Durable Object named `openweather-account-v1`, which persists the account's rolling reservations and circuit-breaker state before upstream calls. Storage errors fail closed. A single object serializes state changes across all Worker instances/tabs/visitors; code restarts retain quota and cooldown state. Successful tile bytes are not persisted. The Worker is configured for the existing Free plan; no subscription upgrade was made.

The runtime's `redirect:'manual'` rule also applies to `server/weather-tiles.mjs`,
fixed December 4. `redirect:'error'` caused weather tiles to fail before contacting
the provider. The gateway rejects 3xx responses and preserves the existing
cooldown, quota and credential controls. Runtime verification with fake
credentials and mocked upstream responses is in `docs/weather-request-controls.md`.
Deployed December 4 as version `a7869025-4a3a-474d-aaf2-94e282cfd7d2`.
Post-deploy health/status checks passed; OpenWeather was disabled at that point and the
minute-47 resort refresh Cron remains registered.

## Public routes

- GET `/health`: backend health/version, no upstream calls.
- GET `/api/weather/status`: enabled/paused status, retry time and quota policy, no upstream calls.
- GET `/api/weather/tiles/{layer}/{z}/{x}/{y}.png`: controlled tile path, requires the frontend Origin; returns 503 while paused.
- CORS allows `https://snowscout.ski`, `https://www.snowscout.ski`, and `https://naugsco.github.io`. Arbitrary paths, origins, methods and tile coordinates are rejected. Origin is an integration boundary, not user authentication; the durable quota remains the upstream safety control.
- POST `/api/clicks` and `/api/usage`, from the site's Origin only; GET `/api/clicks/summary` and `/api/usage/summary?days=N` with `Authorization: Bearer <CLICK_STATS_TOKEN>`.

## Site usage counter

`usage.mjs` (Durable Object `UsageCounter`, migration v3, object name `usage-v1`) keeps
counts per UTC day of the events in `js/usage-events.js`: resorts opened, resort tabs,
region/pass/metric filters, searches (count only, never the text), trip-planning steps,
weather layers and tools. The page (`js/usage.js`) adds counts up and sends one batch with
`sendBeacon` when the visitor hides or leaves it, so a visit costs about one request. A
batch holding any word not in `usage-events.js` is refused whole, so **deploy the Worker
before publishing a site change that adds a new word**. No IP address, cookie, user agent,
URL or visitor id is stored. The counter allows at most 5,000 batches per UTC day, which
limits what forged requests could add. The summary
uses the same read-only token as the click summary. The Snow Scout dashboard
(`~/Sites/snowscout-dashboard`) reads it. Deployed December 8, 2026 (UTC) as version
`99034174-3bf6-4b55-8384-293a35a755a6` (`/health` version `20261208-usage`), before the site change.
The live checks passed: an invalid batch from the site Origin got 400 from the Durable Object, another
Origin got 403, and the summary needs the token.

## Deployment

Wrangler 4.132.0 used locally. From this repository run `node /Users/nnaugle/Sites/nicknaugle/node_modules/wrangler/bin/wrangler.js deploy --config worker/wrangler.jsonc` on Nick's Mac, or `npx wrangler deploy --config worker/wrangler.jsonc` with an authenticated installation elsewhere. The configuration includes a one-time SQLite Durable Object migration. No custom domain is required.

The committed `js/weather-config.js` contains only the public gateway URL. Local previews override it with their local gateway URL. GitHub Pages deployment remains its existing push-to-main workflow.

## Credentials and activation

On December 4, Nick reported that the OpenWeather account was restored and
authorized publishing/deployment. `OPENWEATHER_ENABLED` is now `true`, and
`OPENWEATHER_CIRCUIT_RESET_ID` is `restored-20261204`. The existing
`OPENWEATHER_API_KEY` remains in the private Worker secret store, installed with
Nick's November 6 approval. Activation preserves the same durable account object,
45/minute budget and provider cooldowns; resetting the auth hold adds a one-minute
warmup. Activated Worker version: `4bb7d7d4-29b5-454b-9618-6631568d79a6`.

For future credential updates, supply OPENWEATHER_API_KEY through Cloudflare's private Worker secret store. Never place it in Wrangler vars, frontend files, GitHub or logs. Keep OPENWEATHER_ENABLED=false until the provider account is restored. When ready, explicitly change it to true and deploy. Do not probe the blocked key to see whether it works.

Authentication failures persist across restarts. After fixing rejected credentials, change OPENWEATHER_CIRCUIT_RESET_ID to a new operator-controlled value and deploy. This clears the permanent auth flag but preserves request reservations and any longer quota cooldown; a one-minute warmup applies. Do not change the durable account object's name to clear a limit.

## Verification

Live `/health` and `/api/weather/status` verified after activation; status reports
enabled=true and persistentQuota=true. Real Clouds, Precipitation and Temperature
tiles each returned HTTP 200 and nonempty PNGs through the gateway from the live
site origin. Automated tests cover persistent quota/cooldowns, storage failures,
origins, routing, browser pacing and provider errors. The browser admits at most
38 OpenWeather tile attempts per rolling minute across this document's viewers,
spaced at least 1,600ms apart to avoid minute-boundary bursts;
the durable backend still caps all visitors together at 45/minute. Large views
and simultaneous layers load gradually. See `docs/weather-request-controls.md`.

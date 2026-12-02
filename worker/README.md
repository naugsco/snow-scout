# Snow Scout weather backend

Production: https://snow-scout-weather.nick-naugle.workers.dev

## Independent resort refresh timer

`refresh-schedule.mjs` dispatches `fetch-conditions.yml` on `main` at minute 47
of every UTC hour. The native GitHub minute-17 schedule stays enabled. The
Worker skips dispatch when a collection is queued/running or a successful run
finished within 50 minutes. Runs pending/active for over an hour, invalid API
responses, missing credentials and dispatch failures raise errors in the Cron
invocation. The collection job has a 20-minute runtime limit; the separate
archive job can hold their shared data queue for up to 30 minutes.

This provides an independent trigger, not a guarantee of GitHub runner or
weather-provider uptime. GitHub's scheduled events had 8–24 hour gaps in the
December 2 diagnosis, while workflow dispatch started promptly. Changing only
the native cron expression would not address those missed events.

**Activation requires a new private secret before deploying the Worker:**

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
   deployment. A recent native/manual run should log `recent-success` instead.
4. Check live `data/resort-forecasts.json` and `data/resort-conditions.json`
   timestamps and coverage, including Heavenly and Northstar. A green workflow
   can still contain per-resort provider failures; read the forecast summary and
   source-health artifact. The forecast/season-check requests retry one transient
   502/503/504 or connection/timeout error after one second; quota, auth,
   certificate, JSON and schema failures are not retried. Failure never renews
   an old report or invents weather/terrain values.

The token is used only by the scheduled handler, against a fixed GitHub API
repository/workflow URL. There is no public HTTP dispatch endpoint. Do not
upload Nick's broad local `gh` login credential as a substitute. To disable the
independent timer, remove `triggers.crons` and deploy; the native GitHub schedule
remains available.

References: [GitHub schedule limitations](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows),
[workflow dispatch permissions](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event),
[Cloudflare Cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

This is a dedicated Cloudflare Worker on Nick's existing account. It leaves the GitHub Pages frontend in place. All weather requests use one SQLite-backed Durable Object named `openweather-account-v1`, which persists the account's rolling reservations and circuit-breaker state before upstream calls. Storage errors fail closed. A single object serializes state changes across all Worker instances/tabs/visitors; code restarts retain quota and cooldown state. Successful tile bytes are not persisted. The Worker is configured for the existing Free plan; no subscription upgrade was made.

## Public routes

- GET `/health`: backend health/version, no upstream calls.
- GET `/api/weather/status`: enabled/paused status, retry time and quota policy, no upstream calls.
- GET `/api/weather/tiles/{layer}/{z}/{x}/{y}.png`: controlled tile path, requires the frontend Origin; returns 503 while paused.
- CORS allows only `https://naugsco.github.io`. Arbitrary paths, origins, methods and tile coordinates are rejected. Origin is an integration boundary, not user authentication; the durable quota remains the upstream safety control.

## Deployment

Wrangler 4.132.0 used locally. From this repository run `node /Users/nnaugle/Sites/nicknaugle/node_modules/wrangler/bin/wrangler.js deploy --config worker/wrangler.jsonc` on Nick's Mac, or `npx wrangler deploy --config worker/wrangler.jsonc` with an authenticated installation elsewhere. The configuration includes a one-time SQLite Durable Object migration. No custom domain is required.

The committed `js/weather-config.js` contains only the public gateway URL. Local previews override it with their local gateway URL. GitHub Pages deployment remains its existing push-to-main workflow.

## Credentials and activation

OPENWEATHER_ENABLED remains the string `false` in Wrangler vars. On Nov 6, Nick explicitly approved transferring the existing local OpenWeather credential to Cloudflare. OPENWEATHER_API_KEY was uploaded to the private Worker secret store and its presence verified by name only. Live status still reports enabled=false; no provider request was made.

For future credential updates, supply OPENWEATHER_API_KEY through Cloudflare's private Worker secret store. Never place it in Wrangler vars, frontend files, GitHub or logs. Keep OPENWEATHER_ENABLED=false until the provider account is restored. When ready, explicitly change it to true and deploy. Do not probe the blocked key to see whether it works.

Authentication failures persist across restarts. After fixing rejected credentials, change OPENWEATHER_CIRCUIT_RESET_ID to a new operator-controlled value and deploy. This clears the permanent auth flag but preserves request reservations and any longer quota cooldown; a one-minute warmup applies. Do not change the durable account object's name to clear a limit.

## Verification

Live `/health` and `/api/weather/status` verified; status reports enabled=false and persistentQuota=true. Automated tests exercise persistence across new gateway instances, failed storage, allowed/denied origins, worker routing, budget and provider errors using mocks. No successful real-key tile request is claimed while the service is intentionally paused.

# Resort source repair and reliability report

Checked 2026-12-25T03:09:28.550Z. All counts describe this collection, not a historical uptime guarantee.

## How collection works

The hourly GitHub workflow fetches one Open-Meteo weather response per destination, then attempts each configured official source. The official collectors read embedded JSON, provider JSON APIs, or a scoped visible winter report. A stale or failed snowfall report can use the same fresh weather response as an explicitly labeled model estimate. Model weather never supplies terrain or grooming counts. Hourly weather uses approximately 2,520 API requests per day for 106 destinations. Historical backfill is capped at 1,200 weighted calls per six-hour run to leave current-weather capacity on the evaluation tier. The browser reloads snapshots every 15 minutes and checks expiration every minute. A 1–3 hour old forecast is still a forecast issued at its recorded time, not a current mountain measurement.

## Coverage after repair

| Category | Destinations |
| --- | --- |
| Official report connections configured | 66/106 |
| Current resort-reported recent conditions | 39/106 |
| Explicit model alternatives for recent conditions | 67/106 |
| Current official winter terrain snapshots | 59/106 |
| Current model forecasts | 105/106 |

| Field | Available destinations |
| --- | --- |
| snow24h | 105/106 |
| snow48h | 102/106 |
| snow72h | 86/106 |
| baseDepth | 97/106 |
| tempF | 106/106 |
| runsOpen | 59/106 |
| runsTotal | 58/106 |
| groomedRuns | 38/106 |

## Diagnoses and repairs

- Alta: the full `conditions.dated_at` was ignored in favor of a time-only display label. The collector now resolves the full timestamp in America/Denver and collects the published temperature and operation totals.
- Mtnfeed/Alterra: snow reports and terrain share a response but have different clocks. Terrain now uses the current feed snapshot, not the date of a separate old snowfall report. Big Bear combines all three requested mountains, with completeness and duplicate checks; snow is a point value only when component reports agree.
- Palisades: the static winter configuration returned HTTP 401 while the official website publishes a different summer configuration. The collector now follows the official page’s active configuration and public token rotation. A summer-only feed with no winter inventory is unavailable, rather than zero ski runs.
- Boyne/ReportPal: nine resorts had no official connector. The collector now reads the same structured JSON endpoint used by their official websites. Winter facilities are separated from summer biking and hiking. Explicit inch fields avoid metric-unit mistakes.
- Snowbasin/Sun Valley: the collector reads explicit winter trail summaries and excludes grooming legends and closed trails. At Sun Valley it reads both Bald and Dollar Mountain and handles access alerts between the heading and the count.
- POWDR: naive report times lacked a timezone, and old snow-report dates suppressed healthy trail data. Full dates now resolve in each verified resort timezone; winter trail status is independently checked. Summer and hidden trail records are excluded.
- A-Basin: the old count pattern ran past the run label and captured the lift count. The repaired count pattern returns the explicit 0/147 run summary. Undated snow is not promoted into a fresh observation.
- Telluride: the old scrape included commented-out report HTML, and the page-render timestamp does not establish when snowfall was measured. The connector uses the live visible trail summary and keeps undated snow as unverified.
- Killington: the collector reads the Mountain Status section of the official lift and trail page, which reports winter alpine runs separately from uphill routes and terrain parks. Summer trail summaries do not qualify.
- Jackson Hole: the official winter map uses a public JSON feed. Terrain ages from the feed modification time. Grooming is counted only on runs confirmed open.
- Revelstoke: the collector counts distinct runs on the official lifts and grooming table independently of lift status. Stale counts are retained only as a dated note. The table does not provide a resort-wide run total.
- Blue Mountain: a fresh generated feed contained 38 open trail states last changed weeks earlier. Positive skiing access now requires current dated winter evidence; the generated feed clock cannot renew old states. Closed/expected and summer trails are never turned into open ski runs.
- Fourteen Vail-owned small-resort terrain feeds explicitly return IsSuccessful=false. That is an upstream/offseason failure, not a missing JSON parser. Their weather remains available as labeled model estimates; ski operations remain unavailable without another verified source.
- Transient connection resets and HTTP 502/503/504 get one bounded retry. Authentication failures, invalid certificates, and missing schemas are surfaced. No retry fabricates a response or renews an old observation date.

## Which sources are reliable for which purpose?

| Source | Suitable use | Material limit |
| --- | --- | --- |
| Official live terrain JSON / current winter tables | Published run counts, closures, open groomed trails | Some sites stop winter feeds in summer; states are checked snapshots, not continuous telemetry. |
| Resort-dated snow reports | Resort measurements at a stated time and reporting point | May stop updating offseason. Some fields/periods are never reported; grouped destinations can have different measurements. |
| Open-Meteo | Consistent global forecasts and labeled recent-weather estimates | Model output at the selected ski-terrain sample/elevation, not resort observations, grooming, or open terrain. Broad destinations still have one sample. Free endpoint has no uptime guarantee; commercial use needs an appropriate plan. |
| OnTheSnow / Mountain News partner API | A candidate licensed global source for snow and operating data | Paid, API-key access; exact coverage, timestamps, grooming fields and redistribution terms need a quote for this catalog. |
| Skiresort Service International XML | Another candidate global snow/operation feed | Commercial access; some destinations describe slopes in km instead of run counts. Need a field-level coverage check. |
| SnoCountry | Candidate licensed resort conditions feed, particularly North America | A purchased key is needed; international coverage is separately licensed. Public demonstration access is not production coverage. |

Provider documentation: [Open-Meteo reliability and licensing](https://open-meteo.com/en/pricing), [Mountain News partner API](https://partner.docs.onthesnow.com/), [Skiresort XML interface](https://www.skiresort-service.com/en/content/interface), [SnoCountry developer guide](https://feeds.snocountry.net/legacy-docs.php).

## Remaining work needed for complete global coverage

The unconnected destinations still need verified official adapters or a licensed feed. Weather models cannot recover ski operations or grooming. A provider quote should use the complete 106-destination catalog and explicitly ask about grouped resorts, 24/48/72-hour measurements, report timestamps, open runs versus piste km, open groomed runs, seasonal closure status, allowed refresh frequency, and commercial redistribution. No paid service has been purchased or contacted. Neither scrape-based nor licensed feeds can promise every field at every resort at all times; the UI must continue to show the source, time and unavailable state.

Collection is scheduled hourly; GitHub Actions schedules are best-effort, not a continuous-data service guarantee. The local code is repaired; scheduled collection changes take effect only after these changes are published to the default branch with Actions enabled. The existing Pages deployment is triggered after the data workflow.

## Every destination

| Resort | Collector | Resort snow report | Displayed recent conditions | Winter terrain | Remaining gaps / issues |
| --- | --- | --- | --- | --- | --- |
| Vail | vail | ready | ready (reported) | ready | snow72h |
| Beaver Creek | vail | ready | ready (reported) | ready | snow72h; Resort season total 70" withheld: far above the model's 10.5" since 2026-09-24; likely last season's counter. |
| Breckenridge | vail | ready | ready (reported) | ready | snow72h; groomedRuns |
| Keystone | vail | ready | ready (reported) | ready | snow72h; groomedRuns; Resort season total 71" withheld: far above the model's 14.6" since 2026-09-24; likely last season's counter. |
| Crested Butte | vail | ready | ready (reported) | ready | snow72h; groomedRuns; Resort season total 62" withheld: far above the model's 7.7" since 2026-09-24; likely last season's counter. |
| Park City | vail | ready | ready (reported) | ready | snow72h; groomedRuns |
| Kirkwood | vail | ready | ready (reported) | ready | snow72h; groomedRuns |
| Heavenly | vail | ready | ready (reported) | ready | snow72h; groomedRuns |
| Northstar | vail | stale | ready (model) | ready | groomedRuns; Snow report stale: Updated December 23, 2026 at 6:18 AM PST. |
| Stowe | vail | ready | ready (reported) | ready | snow72h |
| Okemo | vail | stale | ready (model) | ready | Snow report stale: Updated December 22, 2026 at 8:39 AM EST. |
| Mount Sunapee | vail | stale | ready (model) | ready | Snow report stale: Updated December 23, 2026 at 9:32 AM EST. |
| Stevens Pass | vail | ready | ready (reported) | ready | snow72h |
| Whistler Blackcomb | vail | ready | ready (reported) | ready | snow72h; groomedRuns |
| Afton Alps | vail | ready | ready (reported) | ready | snow72h |
| Mt. Brighton | vail | stale | ready (model) | ready | Snow report stale: Updated December 22, 2026 at 9:47 AM EST. |
| Wilmot Mountain | vail | stale | ready (model) | ready | Snow report stale: Updated December 19, 2026 at 7:41 AM CST. |
| Attitash | vail | stale | ready (model) | ready | Snow report stale: Updated December 23, 2026 at 3:46 PM EST. |
| Wildcat Mountain | vail | stale | ready (model) | ready | groomedRuns; Snow report stale: Updated December 21, 2026 at 6:00 PM EST. |
| Crotched Mountain | vail | stale | ready (model) | ready | Snow report stale: Updated December 23, 2026 at 5:46 AM EST. |
| Hunter Mountain | vail | ready | ready (reported) | ready | snow72h |
| Mount Snow | vail | ready | ready (reported) | ready | snow72h; groomedRuns |
| Jack Frost / Big Boulder | vail | stale | ready (model) | ready | Snow report stale: Updated July 29, 2026 at 4:21 PM EDT. |
| Roundtop Mountain | vail | stale | ready (model) | ready | Snow report stale: Updated December 21, 2026 at 8:10 AM EST. |
| Liberty Mountain | vail | ready | ready (reported) | ready | snow72h |
| Whitetail Resort | vail | stale | ready (model) | ready | Snow report stale: Updated February 23, 2026 at 1:55 PM EST. |
| Seven Springs | vail | stale | ready (model) | ready | Snow report stale: Updated June 23, 2026 at 6:23 PM EDT. |
| Hidden Valley | vail | stale | ready (model) | ready | Snow report stale: Updated December 23, 2026 at 8:15 AM EST. |
| Laurel Mountain | vail | stale | ready (model) | ready | Snow report stale: Updated December 18, 2026 at 4:29 PM EST. |
| Perisher | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Falls Creek | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Hotham | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Hakuba Valley | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Rusutsu | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Andermatt-Sedrun | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Verbier (4 Vallées) | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Crans-Montana | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Les 3 Vallées | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Paradiski | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Tignes | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Val d'Isère | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Telluride | telluride | unverified | ready (model) | ready | groomedRuns; Snow report unverified: no verified report timestamp. |
| Aspen Snowmass | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Steamboat | mtnfeed | ready | ready (reported) | unverified | baseDepth; runsOpen; runsTotal; groomedRuns; Positive ski-run counts have no current dated winter report and trail-state evidence; a feed-render timestamp cannot renew old summer/winter states. Terrain report unverified. |
| Winter Park | mtnfeed | ready | ready (reported) | ready | baseDepth; Resort season total 76" withheld: far above the model's 13.6" since 2026-09-24; likely last season's counter. |
| Copper Mountain | powdr | ready | ready (reported) | ready |  |
| Eldora | powdr | ready | ready (reported) | ready |  |
| Arapahoe Basin | abasin | error | ready (model) | error | runsOpen; runsTotal; groomedRuns; Official source failed: Official page has no run-status summary. Official page has no run-status summary. |
| Big Sky | reportpal | ready | ready (reported) | ready |  |
| Jackson Hole | jacksonhole | unverified | ready (model) | ready | Snow report unverified: no verified report timestamp. |
| Alta | alta | ready | ready (reported) | ready | snow48h; snow72h; groomedRuns |
| Snowbird | powdr | ready | ready (reported) | ready |  |
| Deer Valley | mtnfeed | ready | ready (reported) | ready | groomedRuns |
| Brighton Resort | reportpal | ready | ready (reported) | ready |  |
| Solitude | mtnfeed | ready | ready (reported) | unverified | runsOpen; runsTotal; groomedRuns; Positive ski-run counts have no current dated winter report and trail-state evidence; a feed-render timestamp cannot renew old summer/winter states. Terrain report unverified. |
| Mammoth Mountain | mtnfeed | ready | ready (reported) | unverified | baseDepth; runsOpen; runsTotal; groomedRuns; Positive ski-run counts have no current dated winter report and trail-state evidence; a feed-render timestamp cannot renew old summer/winter states. Terrain report unverified. |
| June Mountain | mtnfeed | ready | ready (reported) | ready |  |
| Big Bear Mountain | mtnfeed | ready | ready (reported) | unverified | snow72h; baseDepth; runsOpen; runsTotal; groomedRuns; Positive ski-run counts have no current dated winter report and trail-state evidence; a feed-render timestamp cannot renew old summer/winter states. Terrain report unverified. |
| Palisades Tahoe | mtnfeed | ready | ready (reported) | ready | snow48h; baseDepth |
| Killington | killington | unverified | ready (model) | ready | groomedRuns; Snow report unverified: no verified report timestamp. |
| Sugarbush | mtnfeed | ready | ready (reported) | ready | baseDepth |
| Stratton | mtnfeed | ready | ready (reported) | ready |  |
| Tremblant | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Blue Mountain (Ontario) | mtnfeed | stale | ready (model) | ready | Snow report stale: 2026-12-22T16:35:23-0500. |
| SkiBig3 (Banff) | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Revelstoke | revelstoke | unverified | ready (model) | ready | runsTotal; groomedRuns; Snow report unverified: no verified report timestamp. |
| Cypress Mountain | reportpal | unavailable | ready (model) | ready | groomedRuns; Open groomed count exceeds open runs; grooming value withheld. Snow report unavailable: 2026-12-24T23:00:49Z. |
| Red Mountain | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Sun Peaks | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Crystal Mountain | mtnfeed | ready | ready (reported) | ready | baseDepth; groomedRuns |
| The Summit at Snoqualmie | reportpal | unavailable | ready (model) | ready | Snow report unavailable: 2026-12-25T02:25:29Z. |
| Loon Mountain | reportpal | unavailable | ready (model) | ready | Snow report unavailable: 2026-12-24T19:47:05Z. |
| Sugarloaf | reportpal | ready | ready (reported) | ready |  |
| Sunday River | reportpal | ready | ready (reported) | ready |  |
| Boyne Highlands | reportpal | unavailable | ready (model) | ready | Snow report unavailable: 2026-12-24T15:38:00Z. |
| Boyne Mountain | reportpal | unavailable | ready (model) | ready | Snow report unavailable: 2026-12-24T22:53:30Z. |
| Taos | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Snowshoe | mtnfeed | ready | ready (reported) | ready | baseDepth; groomedRuns |
| Windham Mountain | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Chamonix (Mont Blanc) | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Zermatt | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| St. Moritz (Diavolezza) | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Kitzbühel | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Lech Zürs am Arlberg | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Dolomiti Superski | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Thredbo | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Niseko United | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Lotte Arai | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Valle Nevado | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Panorama | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Schweitzer | mtnfeed | ready | ready (reported) | ready | baseDepth; groomedRuns |
| Sun Valley | snowbasin | unverified | ready (model) | ready | groomedRuns; Snow report unverified: no verified report timestamp. |
| Snowbasin | snowbasin | unverified | ready (model) | ready | groomedRuns; Snow report unverified: no verified report timestamp. |
| Grand Targhee | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Sugar Bowl | sugarbowl | ready | ready (reported) | unavailable | snow48h; snow72h; runsOpen; runsTotal; groomedRuns; Terrain report unavailable. |
| Whiteface | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Banff Sunshine | banffsunshine | ready | ready (reported) | unavailable | snow24h; snow48h; snow72h; runsOpen; runsTotal; groomedRuns; Terrain report unavailable. |
| Bromont | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Lake Louise | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Le Massif de Charlevoix | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Marmot Basin | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Megève | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Mt Buller | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Coronet Peak | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| The Remarkables | open-meteo | not-configured | ready (model) | unavailable | runsOpen; runsTotal; groomedRuns |
| Sierra-at-Tahoe | sierra | ready | ready (reported) | ready | snow72h |

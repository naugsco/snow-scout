# Terrain coverage roadmap — 40 model-only destinations

**Baseline Dec 31, 2026:** 59/106 live terrain reports before the seven source repairs. The repaired collector returned valid terrain for all seven in a live source probe (66/106 potential coverage). The remaining 40 lack an official terrain connection; they are not 40 failing jobs. Prioritize current winter regions, then southern hemisphere before its next season. Targets are coverage goals, not promises of operational data availability.

## Wave 1 — 14 North American destinations (target 80/106)

| Destination | Source discovery / implementation |
| --- | --- |
| Aspen Snowmass | [Official four-mountain report](https://www.aspensnowmass.com/four-mountains/snow-report); reconcile Aspen Mountain, Snowmass, Highlands, Buttermilk with each dated trail report. All-or-nothing aggregate, never one mountain's totals. |
| Tremblant | [Official report](https://www.tremblant.ca/mountain-village/mountain-report); inspect embedded provider data, distinguish ski/ride-school-only, touring and general public runs. |
| Lake Louise | [Dedicated reports site](https://reports.skilouise.com/); reconcile run/lift rows and scope; use actual report clock rather than homepage announcement. |
| Sun Peaks | [Official alpine lift/trail status](https://www.sunpeaksresort.com/ski-ride/weather-conditions-cams/lifts-trail-status); separate alpine from Nordic, hiking, parks; reconciled grooming if flags qualify. |
| Panorama | [Official current conditions](https://www.panoramaresort.com/panorama-today/multiuse-trail-conditions); verify winter alpine summary rather than a multiuse trail section. |
| Red Mountain | [Official dispatch report](https://www.redresort.com/report/); capture current widget data; distinguish public lift-served runs and cat-access terrain. |
| Grand Targhee | [Official lifts/trails report](https://www.grandtarghee.com/mountain/reports-hours/lifts-trails-report); separate ski runs from uphill and Nordic, retain status and date. |
| Marmot Basin | [Official trail/lift status](https://www.skimarmot.com/mountain/trail-map-lift-status/); count named runs across mountain areas without double-counting. |
| Windham Mountain | [Official report](https://www.windhammountainclub.com/mountain-report/); use current trail status, not hours or planned openings. |
| Whiteface | [Official conditions](https://whiteface.com/mountain/conditions/); check automated access (direct fetch returned 403 in initial probe); parse explicit skiing rows if permitted, not anticipated openings. |
| Bromont | [Official detailed conditions](https://www.bromontmontagne.com/conditions-detaillees/); handle French/English day/night operations, exclude uphill/other activities. Do not convert percentage of skiable acres to runs. |
| Le Massif de Charlevoix | [Official lifts/trails/grooming](https://www.lemassif.com/en/the-mountain/winter/lifts-trails-grooming); distinguish open ski trails from alpine touring. |
| Taos | [Official resort site](https://www.skitaos.com/); discover current winter report/widget or licensed source; public operator's current run endpoint not verified yet. |
| SkiBig3 (Banff) | [Official three-area report](https://www.skibig3.com/snow-conditions/); only build a composite after Sunshine, Lake Louise and Norquay have independently verified non-overlapping totals. Do not use the combined destination as a separate resort when counting physical mountains. |

Suggested release order: Aspen, Tremblant, Lake Louise, Sun Peaks, Panorama, Red (reuse structured data or visible tables); Grand Targhee, Marmot, Windham, Whiteface, Bromont and Le Massif; Taos and SkiBig3 last because the endpoint/composite needs extra verification. The links above are source-discovery evidence, not claims that a compatible automated parser already exists.

### Phase One implementation — January 1, 2027

All 14 canonical destinations now have a source configuration and parser; automated live probes returned 12 verified operation reports before deployment. Whiteface's main and linked print report both returned HTTP 403 to the collector. Tremblant returned an automated-access challenge page (HTTP 200 without report content). Their fail-closed adapters are based on the public official report structure and are covered by tests; do not publish numeric data unless the normal scheduled collector can obtain and validate the actual source. A published provider documents a Tremblant MTN.XML route, but the required server environment is not public in that documentation; licensed/authorized access remains a separate step.

| Verified live source | Current open / total at first live probe (Dec 31 local / Jan 1 UTC) | Source scope |
| --- | --- | --- |
| Aspen Snowmass | 300 / 363 | Four separately dated official JSON member reports, all required |
| Lake Louise | 108 / unavailable | Official dated operations headline; no live total published |
| Sun Peaks | 136 / 144 | Alpine trail report, not Nordic |
| Panorama | 110 / 138 | Official dated winter daily report |
| Red Mountain | 97 / 103 | Unique lift-served runs, excludes cat-access terrain |
| Grand Targhee | 85 / 95 | Winter alpine overview |
| Marmot Basin | 54 / 94 | All four named alpine trail areas |
| Windham Mountain | 18 / 54 | Dated official trail status |
| Bromont | 10 / 95 | Daytime operating inventory; night counts separate |
| Le Massif | 14 / 53 | Winter alpine report |
| Taos | 52 / 120 | Official full-resort conditions, not smaller map subset |
| SkiBig3 | 255 / unavailable | Three independent sources; missing Lake Louise denominator withheld |

Counts above are a timestamped diagnostic example, not permanent values or a promise of availability. No static terrain total, weather model, or unauthenticated search snippet substitutes for live operations. Snowfall remains independently modeled for these terrain-only integrations. Production coverage and additional source errors are published in [source health](https://snowscout.ski/data/resort-source-health.json). Monitor normal refreshes and investigate blocked sources without weakening validation.

## Wave 2 — 4 Japan destinations (target 84/106)

| Destination | Source approach |
| --- | --- |
| Hakuba Valley | [Official valley weather/lift status](https://www.hakubavalley.com/en/weather_en/); require complete member-resort data, keep actual local update times; qualitative course availability is not a run count. |
| Niseko United | [Official four-area lift status](https://www.niseko.ne.jp/en/niseko-lift-status/); reconcile all four areas, night operations and course reports. Lift counts alone must not imply trail counts. |
| Rusutsu | [Official resort](https://rusutsu.com/en/); locate winter lift/course status with explicit local times; verify different status meanings. |
| Lotte Arai | [Official property](https://app.lottehotel.com/arai-resort/en/); locate trail/avalanche-area report; exclude closed/off-piste zones and touring. |

Build a reused Japanese/English status normalizer (closed, suspended, planned, open, unknown); timestamps in Asia/Tokyo. Preserve closed vs unknown.

### Phase Two implementation — January 1, 2027

All four destinations now have official source configurations. Two publish exact current run counts; the other two publish explicitly labeled lift-service reports only. The source-health audit separately reports all current terrain connections, destinations with live run counts, and lift-only connections. The dashboard continues to count missing run reports even when a lift report is available; the resort details and comparisons show reported operating lift services.

| Destination | Verified first live probe (Jan 1 JST) | Source scope |
| --- | --- | --- |
| Rusutsu | 32 / 37 runs fully open; 15 lift services | [Official operations page](https://rusutsu.com/en/lift-and-trail-status/) uses [public JSON](https://rusutsu.com/assets/partial/ajax/trail-and-lift/get-front.php). All 50 status sections reconcile to the 37 named alpine runs on the official map; only entirely open runs count, separately reported parks excluded. |
| Lotte Arai | 1 / 14 courses fully open; 1 lift service | [Official slope guide](https://www.lottehotel.com/arai-resort/en/snow/slopes-guide) uses public read-only Course and Gondola & Lift list operations. All 14 designated courses and five lifts required, separate freeriding zones excluded. The public prerendered page proved stale; use the dated public live lists instead. |
| Hakuba Valley | 53 operating lift services; runs unavailable | [Official valley member detail pages](https://www.hakubavalley.com/en/weather_en/) contain ten individually dated lift rosters, but only qualitative course availability. All ten required; night/sunrise duplicates, partial gondola segment, and sightseeing-only services withheld. Grouped operator rows count once. |
| Niseko United | 20 operating lift services; runs unavailable | [Grand Hirafu's official winter status page](https://www.grand-hirafu.jp/snow/status/) server-renders lift rosters for all four member areas. Slowed operations count, hold and closure do not. Separate official Hanazono and Hirafu current course tables exist; current complete Annupuri and Village course inventories were not verified. Do not publish a partial count as the entire network. |

Counts are a timestamped validation example, not permanent availability. Arai and Rusutsu use actual report timestamps; Hakuba uses the oldest member report. Niseko uses a checked snapshot corroborated by the current dated winter page, not the unrelated snow clock as a terrain report time. All local clocks resolve in Asia/Tokyo. Grooming remains unavailable until verified. To complete run-count coverage, locate authoritative current alpine course inventories across all ten Hakuba resorts and all four Niseko resorts, or use an authorized licensed equivalent. Do not convert qualitative course availability, lift count, or separate freeriding areas into run totals.


## Wave 3 — 14 European destinations (target 98/106)

| Destination | Source approach |
| --- | --- |
| Andermatt-Sedrun | [Official network](https://www.andermatt-sedrun-disentis.ch/en/): define inclusion/exclusion of Disentis, count unique winter runs. |
| Verbier (4 Vallées) | [Official destination](https://www.verbier.ch/en/): use lift operator's full 4 Vallées operations, not just Verbier. |
| Crans-Montana | [Official destination](https://www.crans-montana.ch/en/): discover operator report; only alpine routes. |
| Les 3 Vallées | [Official ski area](https://www.les3vallees.com/en/): all connected areas, unique run IDs. |
| Paradiski | [La Plagne](https://en.la-plagne.com/) and other Paradiski area operators: ensure complete scope including Les Arcs/Peisey-Vallandry. |
| Tignes | [Official resort](https://en.tignes.net/): Tignes-only scope; avoid duplicating shared Tignes–Val d’Isère network. |
| Val d'Isère | [Official resort](https://www.valdisere.com/en/): use its own sector counts, not combined Tignes network. |
| Chamonix (Mont Blanc) | Official Compagnie du Mont-Blanc resort-area operations; determine scope before aggregating distinct nonconnected mountains. |
| Zermatt | [Official destination](https://zermatt.swiss/en/): confirm whether Cervinia is included; separate lift/route status from km of slopes. |
| St. Moritz (Diavolezza) | Diavolezza-specific operator report, not all Engadin/St. Moritz or the railway. |
| Kitzbühel | [Official destination](https://www.kitzbuehel.com/en/): KitzSki area operations and scope. |
| Lech Zürs am Arlberg | [Official destination](https://www.lechzuers.com/en/): constrain to represented sectors instead of all Ski Arlberg if scope differs. |
| Dolomiti Superski | [Official network](https://www.dolomitisuperski.com/en/): large composite; only publish run counts if every relevant sector supplies unique counts. |
| Megève | [Official destination](https://www.megeve-tourisme.fr/en/): define Megève vs wider Évasion Mont-Blanc network before integrating. |

Do a common provider/API inventory first. Many European reports publish open kilometres or percentage of pistes instead of count. Add explicitly typed optional `pisteKmOpen`, `pisteKmTotal` (and separately lift totals) with UI labels and units; never convert km to runs or use percentage as a run count. Reuse a multilingual status/units adapter. A resort with only verified km or lifts can display those fields but must not count as run-count coverage. Keep the actual source link and coverage scope.

### Phase Three implementation — January 1, 2027

13 of 14 new official source configurations returned validated operation reports in two live probes. Dolomiti Superski's official full-area report returned HTTP 403, including its alternate official host; it remains unavailable without an accessible authorized source. Local conditions were mostly before opening hours, so reported zero **open now** or pending report states do not mean a resort is closed for the day. Forecast/preparation/hold states never become open runs. Piste-distance and lifts are not proxies for run counts.

| Destination | First verified report (around 06:14 CET, Jan 1) | Scope |
| --- | --- | --- |
| Andermatt-Sedrun | 92.3/103.3 km, 20/21 lifts | [Swiss Tourism local-partner report](https://snow.myswitzerland.com/snow_reports/andermatt-oberalp-sedrun-111/), Andermatt–Oberalp–Sedrun only, not Disentis. |
| Verbier (4 Vallées) | 1/89 alpine runs, 1/66 lifts | [Operator dated four-area subreports](https://verbier4vallees.ch/en/useful-information/live-information-winter); excludes yellow itineraries and connection-only routes. |
| Crans-Montana | 84.9/141.1 km, 10/24 lifts | [Swiss Tourism partner report](https://snow.myswitzerland.com/snow_reports/crans-montana-142/); alpine distance, not village return runs or Nordic. |
| Les 3 Vallées | 0/158 lifts; run count withheld during forecasts | [Official detail tables](https://www.les3vallees.com/en/live/lifts-and-trails-opening); headline includes forecast openings and differs in inventory scope from detailed rows. Use actual states and publish headline run count only when forecasts resolve and open numerator reconciles. |
| Paradiski | 0/254 alpine runs | [Les Arcs/Peisey-Vallandry](https://www.lesarcs.com/en/practical-guide-les-arcs/ski-resorts-and-ski-lifts) plus [La Plagne official static/dynamic lists](https://ouvertures.la-plagne.com/?lang=en); both members required. Vanoise Express lift overlap unresolved, so no aggregate lift count. |
| Tignes | 0/79 alpine runs, 0/35 lifts | [Tignes operator widget](https://en.tignes.net/skiing/ski-area/lifts-and-pistes-live-opening), four Tignes sectors only. |
| Val d'Isère | 0/78 alpine runs, 0/37 lifts | Same operator widget, four Val d'Isère sectors only. Forecast is not open; excludes shared links and Nordic/pedestrian areas. |
| Chamonix | 29/124 alpine runs, 0/61 lifts | [Tourism-linked dated Lumiplan bulletin](https://en.chamonix.com/informations-remontees-mecaniques-en-temps-reel): nine Chamonix valley alpine areas; excludes Aiguille du Midi and Montenvers. |
| Zermatt | 0/361 km, 0/33 local lifts | [Swiss Tourism report](https://snow.myswitzerland.com/snow_reports/zermatt-matterhorn-ski-paradise-170/): international piste network distance; local reported Zermatt lift inventory, not all Italian lifts. |
| St. Moritz (Diavolezza) | 3/6 alpine runs, 2/4 lifts | [Operator status](https://www.corvatsch-diavolezza.ch/en/current-news/facilities-and-slopes?infosnow=pisten): Diavolezza-only numbered alpine pistes and named lifts, excludes Lagalb, Corvatsch, touring and duplicate night-training piste. |
| Kitzbühel | 79/104 runs, 55/58 lifts | [KitzSki report via Brixental tourism](https://www.kitzbueheler-alpen.com/en/bri/news/open-lifts.html); distinct from SkiWelt. |
| Lech Zürs | 35/52 alpine runs, 16/32 lifts | [Ski Arlberg region 4 official full tables](https://www.skiarlberg.at/en/lech-zuers/live-info/ski-runs); stable map identifiers; excludes other regions and freeride routes. |
| Dolomiti Superski | Unavailable | [Official full-network slopes](https://www.dolomitisuperski.com/en/live-info/open-slopes) denies automated requests; do not infer network totals from partial areas. |
| Megève | 0/60 alpine runs, 0/27 lifts | [Tourism-linked official Lumiplan report](https://bulletinv3.lumiplan.pro/bulletin.php?isSoir=false&lang=en&station=megeve): Rochebrune/Côte 2000 and Mont d'Arbois operator sectors only, excludes other Évasion Mont-Blanc resorts and shared Jaillet/Portes du Mont-Blanc sector. |

Source health separately counts run-count, piste-distance, lift-count and lift-only coverage. The optional **Lifts reported open** filter distinguishes positive, explicit zero and unavailable report values, combined with existing geography/pass filters. Daily report availability is not live lift-motor telemetry. Vail and MountainFeed now expose separately validated lift summaries in existing winter connections where actual report evidence reconciles; this improves filter coverage without new external provider subscriptions. ReportPal lift denominators are retained when explicit. No grooming is inferred from lifts.

Production follow-up: the initial GitHub-hosted refresh reached 10 European reports; Tignes, Val d’Isère and KitzSki returned connection timeouts despite successful local probes. Added the official Val d’Isère server-rendered eight-sector report (four scoped sectors each) as primary with Tignes widget fallback, plus the Kitzbühel official tourism lift-only alternative, without accepting stale values or bypassing access controls. The Niseko primary roster intermittently differed between environments, so it now falls back to the official Niseko United widget's complete public, dated and schedule-aware lift feed. Sierra-at-Tahoe returned an upstream connection reset; monitor normal refreshes.


## Wave 4 — 8 southern hemisphere destinations (target 106 configured, not necessarily open)

| Destination | Source approach |
| --- | --- |
| Perisher | [Official resort](https://www.perisher.com.au/): test Australian Vail-family operation feed/config in winter. |
| Falls Creek | [Official resort](https://www.fallscreek.com.au/): test shared Vail-family adapter; winter report only. |
| Hotham | [Official resort](https://www.mthotham.com.au/): test shared Vail-family adapter; separate lifts/routes. |
| Thredbo | [Official resort](https://www.thredbo.com.au/): discover snow and winter lift/run status feed. |
| Mt Buller | [Official resort](https://www.mtbuller.com.au/): winter lift/run report; avoid MTB and summer trails. |
| Coronet Peak | [Official resort](https://www.coronetpeak.co.nz/): inspect NZSki family report format. |
| The Remarkables | [Official resort](https://www.theremarkables.co.nz/): reuse NZSki integration if confirmed; separate mountain ID. |
| Valle Nevado | [Official resort](https://www.vallenevado.com/en/): discover Spanish/English winter operations, use Chilean local timestamps; verify season opening. |

Implement fixtures and configuration before the 2027 southern winter; verify real winter readings upon opening. Out-of-season means seasonally unavailable/closed only if official data establishes it, not automatic zero or failure. This is lower urgency than currently operating northern resorts.

## Engineering and acceptance gates

1. Start with source discovery: public operator JSON or official visible table, exact documented fields, stable source URL, timestamp type, timezone, winter/summer selection, scope and rights/refresh limits. Do not bypass 403/authentication, abuse feeds, scrape third-party aggregators without rights, or leak provider token query strings into published sources. Prefer shared adapters to 40 bespoke scrapers.
2. Distinguish `unconfigured`, `seasonally unavailable`, `unverified/stale`, `source error`, and `ready`; show one breakdown in source health. Preserve existing browser availability label and numeric-null semantics. Track run-count completeness separately from lift-only/km-only records. Do not assume all 106 are open on the same day.
3. Per adapter, regression fixtures for real current, old/undated, seasonal, malformed, zero/closed, missing-member and conflicting count cases. Verify exact official numeric totals, do not infer grooming from closed/unknown trails; retain independent snow/weather fallback. Reconcile all members and deduplicate stable IDs for destination aggregates.
4. Run all Node tests and bounded live probes twice with independent source comparisons; verify no regression to existing 66 sources. Stage 5–8 destinations per batch, observe normal scheduled refreshes and deployed `data/resort-source-health.json` over at least 48 hours. Log source issues, freshness, fields and per-provider coverage; stop/rollback a false-positive adapter, not the whole weather feed.
5. If public sources are insufficient or unstable, compare licensed providers (OnTheSnow/Mountain News or Skiresort Service International) for *the specific missing fields and resorts*, seasonal coverage, freshness, costs and redistribution rights. No purchase/contact assumed. Use licensed fallback only after approval, and never manufacture unavailable data.

**Success:** 106/106 destinations are classified with an official or licensed operations source or an explicitly documented reason no compatible source exists; maximize verified current run coverage in each active season, maintain clear unit/clock labels and no fabricated terrain. The wave totals indicate possible configured coverage; they are not promised live coverage or a reason to lower validation.

### Phase Four implementation — January 1, 2027

All eight remaining destinations now have official winter source configurations (106/106 configured). The operators explicitly confirm the 2026 winter season has ended or display their summer operations; two independent live collection probes must return **seasonally-unavailable**, not zero or a source failure. The source health audit tracks this category separately and the dashboard shows the seasonal count separately from missing run reports. Forecast data remains model-labeled; summer bike/hiking/sightseeing lifts never count as winter ski operations. The season classifier uses explicit operator evidence and a bounded November–April period plus the applicable season year; outside that interval, current winter reports must pass their normal freshness/scope gates.

| Destination | Actual official source and winter scope | January verification / remaining winter validation |
| --- | --- | --- |
| Perisher | [Winter report](https://www.perisher.com.au/reports-cams/reports/snow-report), [four-area winter trails](https://www.perisher.com.au/reports-cams/reports/trail-status-grooming-report), [lifts](https://www.perisher.com.au/reports-cams/reports/lift-report). Exact four winter areas; excludes parks. | Closing report confirmed. Dated 114-run inventory observed; undated lift-table counts withheld unless reconciled with a fresh actual-open headline (never expected lifts). |
| Falls Creek | [Ski operator daily report](https://www.skifalls.com.au/discover-falls-creek/conditions-maps/snow-weather-report) and [terrain detail](https://www.skifalls.com.au/discover-falls-creek/conditions-maps/lifts-terrain). | Dated summer report confirms zero winter operations; classify seasonal, not a numeric winter count. Winter trail headline must reconcile with all three difficulty sections; expected lifts withheld. |
| Hotham | [Snow report](https://www.mthotham.com.au/mountain/conditions/snow-reports), [terrain/lift overview](https://www.mthotham.com.au/mountain/conditions/lifts-terrain). | Prior winter closing notice; explicit scoped 105-run/14-lift overview structure verified, no summer metrics published. |
| Thredbo | [Winter guide](https://www.thredbo.com.au/winter/) and [operations report](https://www.thredbo.com.au/weather/lifts-trails/). | Ski closure notice and current summer-only sections verified. Candidate winter list parser requires winter-specific headings, dated updates and explicit actual states. Cannot verify the real winter heading/roster until it returns; fail closed until then. |
| Mt Buller | [Snow report](https://www.mtbuller.com.au/winter/snow-weather/snow-report), [winter lifts](https://www.mtbuller.com.au/winter/lifts), [winter trails](https://www.mtbuller.com.au/winter/trails). Public operator widget and separate [trails](https://api.mtbuller.com.au/api/trails), [lifts](https://api.mtbuller.com.au/api/lifts), [widget](https://api.mtbuller.com.au/api/weather/widget) JSON are linked by the website script. | Closing report confirmed. JSON inventories 81 trails/19 lifts observed; in winter require exact widget reconciliation, dated lift report and recent operation changes before using positive counts. If trails cannot be corroborated retain only dated lift roster. |
| Coronet Peak | [Winter report](https://www.coronetpeak.co.nz/weather-report), its public [winter JSON](https://webcams-awb2e0ceg7cccsba.a02.azurefd.net/coronet-peak-winter-data.json). | Official winter feed id 3, dated planned next opening May 29 and closure narrative. No mixing with separate summer feed; only numbered identified alpine difficulty trails, not parks/zones/touring. |
| The Remarkables | [Winter report](https://www.theremarkables.co.nz/weather-report), its public [winter JSON](https://webcams-awb2e0ceg7cccsba.a02.azurefd.net/the-remarkables-data.json). | Official feed id 4, October 10 prior winter closing date and next winter narrative. A few old rows say open; all are withheld because the ski area is closed for the season. |
| Valle Nevado | [Mountain report](https://www.vallenevado.com/en/mountain-report/) and [Spanish slope roster](https://www.vallenevado.com/es/pistas/). | Explicit closure until winter 2027. Seven alpine sectors (42 named non-freeride ski runs, 13 lifts observed); omit freestyle, freeride, hotel access and inter-resort connections. Require current Chilean mountain report time and complete scope. |

All January validation is of real off-season sources, inventories and guard behavior, not a live positive winter ski count. Regression tests use compact synthetic winter examples for parser logic and cover wrong/missing season, stale dates, expected openings, mismatched inventory and exact source identity. Recheck each operator once actual 2027 winter operations resume (including Coronet Peak's limited early season). Specifically verify Thredbo headings and Perisher open status icon/actual lift headline against current operator content. Keep unavailable fields unavailable until corroborated. No paid sources, account scraping or access-control bypass.

St. Moritz/Diavolezza follow-up: the actual source introduced a previously unseen wind/cold closure label, which was being rejected with its entire report. The scoped parser now recognizes explicit wind and cold closure states as non-open, continues rejecting unknown values, and validates the complete named lift roster. The subsequent live probe returned two of six runs and two of four lifts open at the time tested.

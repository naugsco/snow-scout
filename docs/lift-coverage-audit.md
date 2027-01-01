# Lift availability audit — January 1, 2027

Baseline public snapshot 22:50 UTC: 70/106 open values, 52/106 complete lift pairs. Targeted live collector probes around 23:00 UTC found 31 additional complete pairs, of which 13 also gained previously missing open counts. Holding the earlier valid results constant, this projects 83/106 complete pairs; the next normal production refresh is authoritative. A reported open state is not continuous movement telemetry. In particular a scheduled/expected lift does not count as open in roster-based sources; headline-only daily reports represent the operator's published count, which may change throughout the day.

## Verified changes

- Retain already validated denominator fields from official Aspen four-mountain feeds, Sun Peaks, Panorama, Grand Targhee, Windham, Bromont, Le Massif, Taos, Sugar Bowl, Sunshine, Sierra, Jackson Hole, RED dispatch complete alpine roster and Marmot named winter lift roster.
- Rusutsu, Niseko, Hakuba (grouped lift services, not individual physical installations), and Lotte Arai complete inventories now preserve counts as denominators. Hakuba still needs every member to report fresh dated operations.
- Lake Louise publishes an open count without a denominator; count a matching dated explicit statement that ALL lifts are open only when it corroborates the current headline. Norquay's complete six named alpine lift rows excluding the tube park permit a SkiBig3 aggregate only when all three member pairs are present.
- Telluride, Alta, and the Snowbasin/Sun Valley winter reports now retain official open/total lift fields. Sun Valley requires both Bald and Dollar Mountain.
- Killington labels the current headline scheduled; reconcile all current area lift pills/actual card states against the expected total. Do not use the planned numerator.
- MtnFeed headline can count expected/daytime operations, not live individual states. Require matching complete unique roster size against its published total, known statuses, current report/feed and recent lift state update; count only explicitly open or operating to mid-station, exclude school-only lifts from public open numerator. Big Bear requires all three member rosters. A denominator mismatch is not repaired by guessing which lift to omit.
- POWDR's official site JavaScript references the public `/dor/drupal/lifts` endpoint; require unique included winter/all-season roster rows, at least one recent state change, known statuses and actual winter trails. Exclude tubing facilities; expected is not open. Copper 22/23 and Snowbird 2/14 verified, Eldora withheld because its latest lift state update was a week old.
- Vail text-summary fallback reads actual lift counts only with winter trail rows present, but Whistler still has no matching textual counts.

## Remaining gaps from targeted collector probes

| Destinations | Reason lift pair is unavailable |
|---|---|
| Perisher, Falls Creek, Hotham, Thredbo, Valle Nevado, Mt Buller, Coronet Peak, The Remarkables | Southern Hemisphere verified summer-season closure. No current ski-lift inventory published; do not report summer sightseeing as skiing, or an invented denominator. |
| Tremblant, Whiteface, Dolomiti Superski | Official winter report access challenge or HTTP 403. No access bypass used. |
| Paradiski | A member report timed out or exceeded freshness window; no verified aggregate, and shared inter-area lifts may overlap. |
| Hakuba Valley | Happo report stale during targeted probe; all ten required and no partial composite. |
| Whistler Blackcomb | Official terrain feed has numeric status codes and multiple gondola segments/tube park; page bundle expects status labels, no reliable observed textual mapping or official scoped headline. No enum or inventory inferred from sort order. |
| Steamboat, Winter Park, Deer Valley, Solitude, Snowshoe | MtnFeed detailed roster differs from official headline denominator (extra grouped services, segments or activity facilities); no unverified exclusion. |
| Arapahoe Basin, Crystal Mountain | MtnFeed most recent lift-state update outside 24-hour window; current feed alone cannot establish actual status. |
| Eldora | POWDR lift rows last changed December 25; cannot renew with fetch time. |
| Revelstoke | Dated operations table has only three selected lift-served sectors, not verified resort-wide complete lift inventory. |

Current source values and errors are published in `data/resort-source-health.json` after every collection. The new `coverage.liftPercentReports` counts only ready reports with a nonnegative integer open count and matching positive integer total. Unknown denominators, incomplete member sets and stale reports never become 0% values.

No paid service, alternative account or access bypass used. Coverage varies with reporting times and upstream availability; a licensed daily feed would still not guarantee actual in-motion telemetry.

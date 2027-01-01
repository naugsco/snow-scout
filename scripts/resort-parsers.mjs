import { zonedTimestamp } from './source-time.mjs';
import { isFresh, REPORT_MAX_AGE_MS, SNAPSHOT_MAX_AGE_MS } from '../js/condition-data.js';

export const number = value => {
  if (value === null || value === undefined || !/^-?\d+(?:\.\d+)?$/.test(String(value).trim())) return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
};
const sumComplete = values => values.length && values.every(Number.isFinite) ? values.reduce((sum, n) => sum + n, 0) : null;
const agree = values => values.length && values.every(n => Number.isFinite(n) && n === values[0]) ? values[0] : null;
const oldest = values => values.length && values.every(v => v && Number.isFinite(Date.parse(v))) ? [...values].sort((a, b) => Date.parse(a) - Date.parse(b))[0] : null;
const isOpen = value => String(value || '').toLowerCase() === 'open';
export const visibleHtml = html => String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
export const htmlText = html => visibleHtml(html).replace(/<[^>]+>/g, ' ').replace(/&#8221;|&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&#176;/g, '°').replace(/\s+/g, ' ').trim();

// Coverage requires a current, complete, physically possible open/total pair.
export const hasLiftPercentage = r => r?.terrainStatus==='ready' && Number.isInteger(r.metrics?.liftsOpen) && Number.isInteger(r.metrics?.liftsTotal) && r.metrics.liftsOpen>=0 && r.metrics.liftsTotal>0 && r.metrics.liftsOpen<=r.metrics.liftsTotal;

export function parseAltaPayload(payload, timezone) {
  const c = payload.conditions || {};
  return {
    snowReportedAt: zonedTimestamp(c.dated_at, timezone),
    // Operations are the site's current state, independent of its snowfall observation clock.
    terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    metrics: { snow24h: number(c.last24), baseDepth: number(c.base_depth), tempF: number(c.base_temp),
      liftsOpen: number(payload.operations?.lifts?.open), liftsTotal: number(payload.operations?.lifts?.total), runsOpen: number(payload.operations?.runs?.open), runsTotal: number(payload.operations?.runs?.total), groomedRuns: null },
    seasonTotalInches: number(c.year_to_date),
    note: c.sky_cover || null
  };
}

export function parseMtnfeedPayload(feed, { parseTime, parseDepth, expectedCount, winter = true, now = Date.now() } = {}) {
  const resorts = feed?.Resorts;
  if (!Array.isArray(resorts) || !resorts.length || resorts.some(r => !r.SnowReport)) throw new Error('SnowReport missing in resort feed.');
  if (expectedCount && resorts.length !== expectedCount) throw new Error('Combined destination feed is incomplete.');
  if (new Set(resorts.map(r => r.Name)).size !== resorts.length) throw new Error('Duplicate mountain in combined report.');
  const snow = resorts.map(r => r.SnowReport);
  const skiTrails = resort => (resort.MountainAreas || []).flatMap(area => area.Trails || [])
    .filter(trail => !/snowshoe|hiking|bik|nordic/i.test(`${trail.Difficulty} ${trail.TrailIcon}`));
  const openGroomed = resort => {
    const count = number(resort.SnowReport.TotalOpenTrails);
    if (count === 0) return 0;
    const open = skiTrails(resort).filter(trail => isOpen(trail.StatusEnglish));
    // Summary grooming totals can include closed trails. Require reconciled open rows and explicit flags.
    return open.length === count && open.every(trail => /^(yes|no)$/i.test(trail.Grooming || ''))
      ? open.filter(trail => /^yes$/i.test(trail.Grooming)).length : null;
  };
  const metrics = {
    snow24h: agree(snow.map(s => number(s.AllMountain?.Last24HoursIn))),
    snow48h: agree(snow.map(s => number(s.AllMountain?.Last48HoursIn))),
    snow72h: agree(snow.map(s => number(s.AllMountain?.Last72HoursIn))),
    baseDepth: agree(snow.map(s => parseDepth(s.SnowBaseRangeIn))),
    runsOpen: sumComplete(snow.map(s => number(s.TotalOpenTrails))),
    runsTotal: sumComplete(snow.map(s => number(s.TotalTrails))),
    groomedRuns: sumComplete(resorts.map(openGroomed))
  };
  // Current actual lift rows can differ from the daily headline (often expected
  // operations). Require complete roster size matching the official denominator,
  // a fresh feed and recent lift-state evidence; never count expected/scheduled.
  // Mid-station operation counts as running; ski-school-only does not count public access.
  const liftReports=resorts.map(r=>{
    const open=number(r.SnowReport.TotalOpenLifts),total=number(r.SnowReport.TotalLifts);
    const rows=(r.MountainAreas || []).flatMap(a=>a.Lifts || []);
    const actualOpen=rows.filter(l=>/^(open|open_to_mid_station_only)$/i.test(l.StatusEnglish||'')).length;
    const ids=new Set(rows.map(l=>l.Id));
    if(!Number.isInteger(open)||!Number.isInteger(total)||total<=0||open<0||open>total||
        rows.length!==total||ids.size!==total||rows.some(l=>l.Id==null||!l.Name||! /^(open|closed|hold|on hold|scheduled|standby|delayed|closed_opens_tomorrow|open_to_mid_station_only|open_ski_ride_school_only)$/i.test(l.StatusEnglish||''))||
        !isFresh(parseTime(r.LastUpdate),SNAPSHOT_MAX_AGE_MS,now)||
        !isFresh(parseTime(r.SnowReport.LastUpdate),REPORT_MAX_AGE_MS,now)||
        !rows.some(l=>isFresh(parseTime(l.UpdateDate),REPORT_MAX_AGE_MS,now)))return null;
    return {open:actualOpen,total};
  });
  if(winter&&liftReports.every(Boolean)){
    metrics.liftsOpen=sumComplete(liftReports.map(r=>r.open));
    metrics.liftsTotal=sumComplete(liftReports.map(r=>r.total));
  }
  if (metrics.runsOpen === 0) metrics.groomedRuns = 0;
  if (metrics.runsTotal === 0) { metrics.runsTotal = null; metrics.runsOpen = null; metrics.groomedRuns = null; }
  // UpdateDate is a *state-change* clock, not a daily observation. An unchanged open
  // run need not be edited each morning. Require a real, current winter summary and
  // independent evidence that ski states have changed this week. Never renew the
  // daily summary using a newly rendered feed, and don't infer grooming from old rows.
  const STATE_CHANGE_MAX_AGE_MS = 7 * REPORT_MAX_AGE_MS;
  const evidence = resorts.map(resort => {
    const report = resort.SnowReport;
    const open = number(report.TotalOpenTrails), total = number(report.TotalTrails);
    const feedAt = parseTime(resort.LastUpdate), summaryAt = parseTime(report.LastUpdate);
    const trails = skiTrails(resort);
    const recentChange = maxAge => trails.some(trail => /^(open|closed)$/i.test(trail.StatusEnglish || '')
      && isFresh(parseTime(trail.UpdateDate), maxAge, now));
    const dailyChange = recentChange(REPORT_MAX_AGE_MS);
    const positive = open > 0;
    const currentSummary = isFresh(summaryAt, REPORT_MAX_AGE_MS, now)
      && isFresh(feedAt, SNAPSHOT_MAX_AGE_MS, now)
      && Number.isInteger(open) && Number.isInteger(total) && open <= total;
    const corroborated = positive && currentSummary && recentChange(STATE_CHANGE_MAX_AGE_MS);
    return { positive, dailyChange, corroborated, terrainAt: positive ? summaryAt : feedAt };
  });
  const staleOpen = evidence.some(e => e.positive && !e.corroborated);
  const extendedEvidence = evidence.some(e => e.positive && e.corroborated && !e.dailyChange);
  // On the extended state-change path, only the dated headline counts are current.
  if (extendedEvidence) metrics.groomedRuns = null;
  if (staleOpen || !winter) for (const key of ['runsOpen','runsTotal','groomedRuns','liftsOpen','liftsTotal']) metrics[key] = null;
  const hasPositive = evidence.some(e => e.positive);
  return {
    snowReportedAt: oldest(snow.map(s => parseTime(s.LastUpdate))),
    terrainReportedAt: oldest(evidence.map(e => e.terrainAt)), terrainTimestampKind: hasPositive ? 'reported' : 'feed',
    terrainStatus: !winter ? 'unavailable' : staleOpen ? 'unverified' : undefined,
    issues: !winter ? ['The official page currently selects a summer feed; summer trails are not ski-run inventory.'] : staleOpen ? ['Positive ski-run counts lack a current dated winter report and recent trail-state evidence; a feed-render timestamp cannot renew old summer/winter states.'] : extendedEvidence ? ['Current dated winter headline counts; individual trail states have not changed in 24 hours, so grooming is withheld.'] : [],
    sourceUpdatedText: snow.map(s => s.LastUpdate).join(' / '), metrics,
    seasonTotalInches: agree(snow.map(s => number(s.SeasonTotalIn))),
    componentReports: resorts.map(r => ({ name: r.Name, snowReportedAt: parseTime(r.SnowReport.LastUpdate), terrainReportedAt: evidence[resorts.indexOf(r)].terrainAt, runsOpen: number(r.SnowReport.TotalOpenTrails), runsTotal: number(r.SnowReport.TotalTrails) })),
    note: resorts.length > 1 ? `Terrain totals combine ${resorts.map(r => r.Name).join(', ')}. Snow values are reported only when all component reports agree.` : snow[0].BaseConditions
  };
}

// Public POWDR lift endpoint uses the same winter/all-season filters as its
// trail data. Explicit tubing-only services are not ski access.
export function parsePowdrLifts(lifts,now=Date.now()){
 const rows=Array.isArray(lifts)?lifts.filter(l=>(l.season==='winter'||l.season==='all')&&l.include!==false&&!/tubing|tube park/i.test(l.name||'')):[];
 if(!rows.length||new Set(rows.map(l=>l.id)).size!==rows.length||rows.some(l=>!l.id||!l.name||!l.type||!/^(open|closed|expected|scheduled|hold|on_hold|delayed)$/i.test(l.status||''))||!rows.some(l=>Number.isFinite(l.updated)&&isFresh(new Date(l.updated*1000).toISOString(),REPORT_MAX_AGE_MS,now)))return {};
 return {liftsOpen:rows.filter(l=>isOpen(l.status)).length,liftsTotal:rows.length};
}

export function parsePowdrPayload(snowReports, trails, timezone) {
  const snow = Array.isArray(snowReports) ? snowReports[0] : null;
  if (!snow) throw new Error('Snow report missing.');
  if (snow.unit_of_measurement !== 'in') throw new Error('Unexpected snow report units.');
  // Summer hiking/biking and hidden rows are not ski runs.
  const winter = Array.isArray(trails) ? trails.filter(t => t.type === 'alpine_trail' && t.season === 'winter' && t.include !== false) : [];
  const open = winter.filter(t => isOpen(t.status));
  return {
    snowReportedAt: zonedTimestamp(snow.date, timezone), terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    sourceUpdatedText: snow.date,
    seasonTotalInches: number(snow.computed?.total),
    metrics: { snow24h: number(snow.computed?.['24_hour']), snow48h: number(snow.computed?.['48_hour']), snow72h: number(snow.computed?.['72_hour']), baseDepth: number(snow.base_depth),
      runsTotal: winter.length || null, runsOpen: winter.length ? open.length : null,
      groomedRuns: winter.length ? open.filter(t => String(t.groom_status).toLowerCase() === 'groomed').length : null },
    note: htmlText(snow.report || '')
  };
}

export function parseReportPalPayload(payload) {
  const current = payload?.currentConditions;
  if (!current?.resortwide || !payload.facilities) throw new Error('ReportPal response has no winter facilities.');
  const rows = (payload.facilities?.areas?.area || []).flatMap(a => a.trails?.trail || []);
  const counts = current.resortwide;
  const locations = current.resortLocations?.location || [];
  const unitValue = field => agree(locations.map(l => number(l[field]?.inches)));
  const open = number(counts.numTrailsOpen);
  const staleOpen = open > 0 && !isFresh(payload.trailsUpdated, REPORT_MAX_AGE_MS);
  return {
    snowReportedAt: payload.updated, terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    sourceUpdatedText: payload.updated,
    terrainStatus: staleOpen ? 'unverified' : undefined,
    issues: staleOpen ? ['Positive winter trail counts are older than the report freshness limit.'] : [],
    metrics: { snow24h: unitValue('snow24Hours'), snow48h: unitValue('snow48Hours'), snow72h: unitValue('snow72Hours'), baseDepth: unitValue('base'),
      runsOpen: staleOpen ? null : open, runsTotal: staleOpen ? null : number(counts.numTrailsTotal),
      // Count groomed runs available to ski; flags on closed trails are not open groomed terrain.
      groomedRuns: staleOpen ? null : open === 0 ? 0 : rows.length ? rows.filter(t => isOpen(t.status) && t.groomed === true).length : null,
      liftsOpen: staleOpen ? null : number(counts.numLiftsOpen), ...(Number.isInteger(number(counts.numLiftsTotal))&&number(counts.numLiftsTotal)>0?{liftsTotal:staleOpen?null:number(counts.numLiftsTotal)}:{}) },
    seasonTotalInches: unitValue('snowSeasonTotal'),
    note: `Winter terrain from ${payload.name}'s official ReportPal feed. Summer facilities are excluded.`,
    componentReports: locations.map(l => ({ name: l.name, snow24h: number(l.snow24Hours?.inches) }))
  };
}

export function parseMcTerrain(html, expectedMountains) {
  // An access alert can appear between the winter trail heading and its count.
  const withoutAlerts = visibleHtml(html).replace(/<p\b[^>]*class="[^"]*\bmc__alert\b[^"]*"[^>]*>[\s\S]*?<\/p>/gi, '');
  const text = htmlText(withoutAlerts);
  const summaries = [...text.matchAll(/Trails Open\s+(\d+)\s*\/\s*(\d+)/g)];
  if (!summaries.length) throw new Error('No winter trail summary found.');
  if (expectedMountains && summaries.length !== expectedMountains) throw new Error('Combined winter terrain report is incomplete or duplicated.');
  const runsOpen = summaries.reduce((sum, m) => sum + Number(m[1]), 0);
  const runsTotal = summaries.reduce((sum, m) => sum + Number(m[2]), 0);
  const rows = [...visibleHtml(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => m[1]);
  const open = rows.filter(row => /<span\b[^>]*class="sr-only"[^>]*>Trail Open<\/span>/i.test(row));
  const liftSummaries=[...visibleHtml(html).matchAll(/<span class="mc-lifts__graph-value">\s*(\d+)\s*\/\s*(\d+)\s*<\/span>\s*Lifts Open/gi)];
  const validLifts=liftSummaries.length===(expectedMountains??1)&&liftSummaries.every(m=>Number(m[2])>0&&Number(m[1])<=Number(m[2]));
  return { runsTotal: runsTotal || null, runsOpen, ...(validLifts?{liftsOpen:liftSummaries.reduce((n,m)=>n+Number(m[1]),0),liftsTotal:liftSummaries.reduce((n,m)=>n+Number(m[2]),0)}:{}), groomedRuns: runsOpen === 0 ? 0 : open.length === runsOpen ? open.filter(row => /mc__icon-groomed/.test(row)).length : null };
}

export function parseKillingtonTerrain(html) {
  const mainStatus = visibleHtml(html).split(/<h2\b[^>]*\bid="mountain-status"[^>]*>/i)[1];
  const summary = htmlText(mainStatus?.split(/<h2\b/i, 1)[0] || '');
  const trails = summary.match(/\bOpen Trails\s+(\d+)\s*\/\s*(\d+)/i);
  if (!trails) throw new Error('Official winter mountain status has no open trail summary.');
  const lifts = summary.match(/\bOpen Lifts\s+(\d+)\s*\/\s*(\d+)/i);
  const areas=[...visibleHtml(html).matchAll(/<span class="meta-pill">Lifts\s+(\d+)\s*\/\s*(\d+)\s*<\/span>/gi)];
  const cards=[...visibleHtml(html).matchAll(/class="item lift-card lift-row" data-lift-status="([^"]+)"/gi)];
  const expectedTotal=number(summary.match(/\bScheduled Lifts\s+\d+\s*\/\s*(\d+)/i)?.[1]);
  const actualTotal=areas.reduce((n,m)=>n+Number(m[2]),0),actualOpen=areas.reduce((n,m)=>n+Number(m[1]),0);
  const validActual=expectedTotal>0&&actualTotal===expectedTotal&&cards.length===actualTotal&&cards.every(m=>/^(open|closed|expected|on-hold|hold)$/i.test(m[1]))&&cards.filter(m=>/^open$/i.test(m[1])).length===actualOpen;
  const groomed = summary.match(/\bGroomed\s+(\d+)\s*\/\s*(\d+)/i);
  const runsOpen = Number(trails[1]);
  return {
    runsOpen, runsTotal: Number(trails[2]), liftsOpen: validActual?actualOpen:number(lifts?.[1]), liftsTotal: validActual?actualTotal:number(lifts?.[2]),
    groomedRuns: runsOpen === 0 ? 0 : number(groomed?.[2]) === runsOpen ? number(groomed[1]) : null
  };
}

export function parseJacksonHoleTerrain(payload) {
  const runsOpen = number(payload?.trailStatus?.openTrails);
  const runsTotal = number(payload?.trailStatus?.totalTrails);
  if (!Number.isInteger(runsTotal) || runsTotal <= 0 || !Number.isInteger(runsOpen) || runsOpen < 0 || runsOpen > runsTotal) {
    throw new Error('Official winter feed has no valid ski trail summary.');
  }
  const open = Object.values(payload.trails || {}).filter(trail => trail.trailType === 'DOWNHILL_SKIING' && isOpen(trail.openingStatus));
  // The provider's headline grooming count includes closed trails.
  const groomedRuns = runsOpen === 0 ? 0 : open.length === runsOpen && open.every(trail => /^(?:Groomed (?:AM|PM))?$/i.test(trail.groomingStatus))
    ? open.filter(trail => /^Groomed (?:AM|PM)$/i.test(trail.groomingStatus)).length : null;
  return { runsOpen, runsTotal, groomedRuns, liftsOpen: number(payload.liftStatus?.openLifts), liftsTotal: number(payload.liftStatus?.totalLifts) };
}

export function parseRevelstokeTerrain(html, timezone) {
  const page = visibleHtml(html);
  const timestamp = page.match(/<div\b[^>]*class="lifts-runs__timestamp"[^>]*>([\s\S]*?)<\/div>/i);
  const terrainReportedAt = zonedTimestamp(htmlText(timestamp?.[1] || ''), timezone);
  if (!terrainReportedAt) throw new Error('Official lifts and grooming table has no valid report timestamp.');
  const open = new Set();
  let hasRunStatus = false;
  for (const [, row] of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const name = htmlText(row.match(/<td\b[^>]*class="run-name"[^>]*>([\s\S]*?)<\/td>/i)?.[1] || '');
    const status = row.match(/class="run-status run-status--(open|closed)"/i)?.[1];
    if (!name || !status) continue;
    hasRunStatus = true;
    if (isOpen(status)) open.add(name.toLowerCase());
  }
  if (!hasRunStatus) throw new Error('Official lifts and grooming table has no ski run statuses.');
  // The table lists selected runs and can repeat one run under multiple headings.
  return { terrainReportedAt, metrics: { runsOpen: open.size } };
}

export function parseAbasinTerrain(html) {
  const text = htmlText(html);
  // The number comes before the label. The old scraper accidentally captured the lift total.
  const runs = text.match(/(\d+)\s*\/\s*(\d+)\s*Open Runs\b/i);
  const lifts = text.match(/(\d+)\s*\/\s*(\d+)\s*Open Lifts\b/i);
  if (!runs) throw new Error('Official page has no run-status summary.');
  return { runsOpen: number(runs[1]), runsTotal: number(runs[2]), groomedRuns: null, liftsOpen: number(lifts?.[1]), liftsTotal: number(lifts?.[2]) };
}

// Wall-clock parts -> 'YYYY-MM-DD HH:MM' for zonedTimestamp. Returns null on any mismatch.
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
function wallClock(year, month, day, hour12, minute, meridiem) {
  const h = Number(hour12), m = Number(minute);
  if (!(h >= 1 && h <= 12) || !(m >= 0 && m <= 59)) return null;
  const hour = (h % 12) + (/pm/i.test(meridiem) ? 12 : 0);
  const pad = n => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(m)}`;
}
// Same precision as the model conversion in js/weather-data.js.
const cmToInches = cm => cm === null ? null : Math.round(cm / 2.54 * 100) / 100;

// Sugar Bowl publishes labelled values (data-update-id) and one dated report clock.
// Snow Scout reports the summit point (8,383 ft) for snowfall, base depth and temperature.
export function parseSugarBowlConditions(html, timezone) {
  const page = visibleHtml(html);
  const field = id => {
    const values = [...page.matchAll(new RegExp(`data-update-id="${id}"[^>]*>([^<]*)<`, 'g'))].map(m => m[1].trim());
    if (!values.length) throw new Error(`Official conditions page has no ${id} field.`);
    return values[0];
  };
  const clock = field('conditions_last_update').match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2}) ?(AM|PM)$/i);
  const snowReportedAt = clock ? zonedTimestamp(wallClock(clock[3], clock[1], clock[2], clock[4], clock[5], clock[6]), timezone) : null;
  if (!snowReportedAt) throw new Error('Official conditions page has no valid report timestamp.');
  return {
    snowReportedAt, sourceUpdatedText: field('conditions_last_update'),
    metrics: { snow24h: number(field('conditions_snow_24hr_summit')), baseDepth: number(field('conditions_snowdepth_summit')),
      tempF: number(field('conditions_temp_summit')) },
    seasonTotalInches: number(field('conditions_snow_ytd_summit')),
    note: 'Summit (8,383 ft) values from the official Sugar Bowl conditions page.'
  };
}

// Sugar Bowl's dated mountain summary reports ski terrain independently of snowfall.
export function parseSugarBowlTerrain(html, timezone) {
  const page = visibleHtml(html);
  const text = htmlText(page);
  const clock = text.match(/Last Updated:\s*(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2})\s*(AM|PM)/i);
  const terrainReportedAt = clock ? zonedTimestamp(wallClock(clock[3], clock[1], clock[2], clock[4], clock[5], clock[6]), timezone) : null;
  const summary = id => {
    const open = page.match(new RegExp(`<div\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)<\\/div>\\s*<div[^>]*>([^<]+)<\\/div>`, 'i'));
    return open ? { text: htmlText(open[1]), label: htmlText(open[2]) } : null;
  };
  const trails = summary('mountain_summary_01_03');
  const runs = trails?.label.toLowerCase() === 'trails open' ? trails.text.match(/^(\d+)\s*\/\s*(\d+)$/) : null;
  const lifts = text.match(/(\d+)\s*\/\s*(\d+)\s+Lifts Open\b/i);
  if (!runs || !terrainReportedAt || Number(runs[2]) <= 0 || Number(runs[1]) > Number(runs[2])) return { terrainStatus: 'unavailable', metrics: {} };
  return { terrainReportedAt, metrics: { runsOpen: number(runs[1]), runsTotal: number(runs[2]), liftsOpen: lifts && Number(lifts[1]) <= Number(lifts[2]) ? number(lifts[1]) : null, liftsTotal: lifts && Number(lifts[1]) <= Number(lifts[2]) ? number(lifts[2]) : null } };
}

// Sunshine's winter lifts/trails report presents explicit current status rings, not a
// dated snowfall observation. This is a checked operations snapshot, not a snow clock.
export function parseBanffSunshineTerrain(html, now = Date.now()) {
  const page = visibleHtml(html);
  const figures = [...page.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi)].map(m => htmlText(m[1]));
  const read = label => {
    const matches = figures.map(text => text.match(new RegExp(`^(\\d+)\\s+of\\s+(\\d+)\\s+${label} Open$`, 'i'))).filter(Boolean);
    if (matches.length !== 1 || Number(matches[0][2]) <= 0 || Number(matches[0][1]) > Number(matches[0][2])) return null;
    return [number(matches[0][1]), number(matches[0][2])];
  };
  const runs = read('trails'), lifts = read('lifts');
  if (!runs) return { terrainStatus: 'unavailable', metrics: {} };
  return { terrainReportedAt: new Date(now).toISOString(), terrainTimestampKind: 'checked', metrics: { runsOpen: runs[0], runsTotal: runs[1], liftsOpen: lifts?.[0] ?? null, liftsTotal: lifts?.[1] ?? null } };
}

// Sierra-at-Tahoe renders its report as labelled text with one dated clock. Columns are Summit then Base.
// Snow Scout reports the summit column for snowfall and base depth.
export function parseSierraConditions(html, timezone) {
  const text = htmlText(visibleHtml(html)).replace(/&#8243;/g, '"').replace(/″/g, '"');
  const report = text.match(/24 Hour Snowfall\s+Summit\s+Base\s+([\s\S]*?)Lifts Open/i)?.[1];
  if (!report) throw new Error('Official snow report has no snowfall table.');
  const summit = label => {
    const value = report.match(new RegExp(`(?:^|\\s)${label}\\s+(\\d+(?:\\.\\d+)?)"`))?.[1];
    if (value === undefined) throw new Error(`Official snow report has no ${label} value.`);
    return number(value);
  };
  const clock = text.match(/(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+([A-Z][a-z]{2})\s+(\d{1,2}),\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s+Snow Reporter/i);
  const month = clock ? MONTHS.findIndex(name => name.startsWith(clock[1].toLowerCase())) + 1 : 0;
  const snowReportedAt = month ? zonedTimestamp(wallClock(clock[3], month, clock[2], clock[4], clock[5], clock[6]), timezone) : null;
  if (!snowReportedAt) throw new Error('Official snow report has no valid report timestamp.');
  const count = label => {
    const match = text.match(new RegExp(`${label}\\s+(\\d+)\\s*/\\s*(\\d+)`, 'i'));
    return match ? [number(match[1]), number(match[2])] : [null, null];
  };
  const [runsOpen, runsTotal] = count('Runs Open');
  const temperature = report.match(/(-?\d+)°\s+High/i)?.[1];
  return {
    snowReportedAt, terrainReportedAt: snowReportedAt, sourceUpdatedText: clock[0].replace(/\s+Snow Reporter$/i, ''),
    metrics: { snow24h: summit('24 Hour'), snow48h: summit('48 Hour'), baseDepth: summit('Depth'),
      tempF: number(temperature), liftsOpen: count('Lifts Open')[0], liftsTotal: count('Lifts Open')[1], runsOpen, runsTotal, groomedRuns: count('Runs Groomed')[0] },
    seasonTotalInches: summit('YTD'),
    note: 'Summit values from the official Sierra-at-Tahoe weather and snow report.'
  };
}

// Banff Sunshine: "Updated: Friday, November 20th, 2026 7:01 PM", metric cards per mountain zone.
// Snow Scout reports the Upper Mountain base.
export function parseBanffSunshineConditions(html, timezone) {
  const page = visibleHtml(html);
  const clock = htmlText(page).match(/Current Conditions\s+Updated:\s+\w+,\s+([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  const month = clock ? MONTHS.indexOf(clock[1].toLowerCase()) + 1 : 0;
  const snowReportedAt = month ? zonedTimestamp(wallClock(clock[3], month, clock[2], clock[4], clock[5], clock[6]), timezone) : null;
  if (!snowReportedAt) throw new Error('Official current conditions have no valid report timestamp.');
  const upper = page.split(/<div class="snow-group upper">/i)[1]?.split(/<div class="snow-group /i)[0];
  if (!upper) throw new Error('Official report has no Upper Mountain snow group.');
  const cards = Object.fromEntries([...upper.matchAll(/<h4>([^<]+)<\/h4>[\s\S]*?<span class="value">\s*([\d.]+)\s*<\/span>\s*<span class="t-label unit">\s*cm\b/gi)]
    .map(m => [m[1].trim().toLowerCase(), number(m[2])]));
  if (!('base' in cards)) throw new Error('Upper Mountain snow group has no base depth.');
  return {
    snowReportedAt, sourceUpdatedText: clock[0].replace(/^Current Conditions\s+/i, ''),
    metrics: { baseDepth: cmToInches(cards.base) },
    seasonTotalInches: 'cumulative' in cards ? cmToInches(cards.cumulative) : null,
    note: 'Upper Mountain base from the official Banff Sunshine current conditions (published in cm).'
  };
}

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import process from 'node:process';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const SOURCES_PATH = path.join(DATA_DIR, 'resort-condition-sources.json');
const OUTPUT_PATH = path.join(DATA_DIR, 'resort-conditions.json');
import { RAW_RESORTS, RESORT_SOURCE_ALIASES } from '../js/constants.js';
import { assessConditions, isFresh, normalizeConditionMetrics, REPORT_MAX_AGE_MS } from '../js/condition-data.js';
import { weatherUrl, parseWeather, forecastIsCurrent } from '../js/weather-data.js';
import { chooseConditions } from '../js/condition-selection.js';
import { plausibleSeasonTotal } from '../js/season-snowfall.js';
import { zonedTimestamp } from './source-time.mjs';
import { addSnapshot, reconstructSnapshot } from './snow-report-history.mjs';
import {
  parseAltaPayload, parseMtnfeedPayload, parsePowdrPayload, parsePowdrLifts, parseReportPalPayload, parseMcTerrain,
  parseAbasinTerrain, parseKillingtonTerrain, parseJacksonHoleTerrain, parseRevelstokeTerrain, htmlText, visibleHtml,
  parseSugarBowlConditions, parseSugarBowlTerrain, parseBanffSunshineConditions, parseBanffSunshineTerrain, parseSierraConditions
} from './resort-parsers.mjs';

import {
  ASPEN_MOUNTAINS, parseAspenTerrain, parseLakeLouiseTerrain, parseSunPeaksTerrain,
  parsePanoramaTerrain, parseRedTerrain, parseTargheeTerrain, parseMarmotTerrain,
  parseWindhamTerrain, parseBromontTerrain, parseMassifTerrain, parseTaosTerrain,
  parseNorquayTerrain, parseSkiBig3Terrain, parseTremblantTerrain, parseWhitefaceTerrain
} from './north-america-terrain.mjs';

import { HAKUBA_MEMBERS, NISEKO_FEEDS, parseHakubaTerrain, parseRusutsuTerrain, parseNisekoTerrain, parseNisekoFeed, parseAraiTerrain } from './japan-terrain.mjs';

import * as europe from './europe-terrain.mjs';
import * as southern from './southern-terrain.mjs';

const USER_AGENT = 'SnowScoutConditionFetcher/1.0 (+https://local.snowscout)';

function normalizeResortName(name) {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNumber(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;
}

export function parseSingleDepth(value) {
  if (value === null || value === undefined) return null;
  const numbers = String(value)
    .match(/\d+(?:\.\d+)?/g)
    ?.map(Number)
    .filter((number) => Number.isFinite(number));
  if (!numbers?.length) return null;
  // A range is not a point observation. Do not manufacture a single depth.
  return numbers.every((number) => number === numbers[0]) ? numbers[0] : null;
}

function cleanText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (!text || text === '--') return null;
  return text;
}

function stripHtml(value) {
  const text = cleanText(
    String(value ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#8217;/gi, "'")
      .replace(/&#8220;|&#8221;/gi, '"')
      .replace(/\s+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
  );
  return text;
}

function inferDaysSinceSnow({ snow24h = null, snow48h = null, snow72h = null }) {
  if (snow24h > 0) return 0;
  if (snow24h === 0 && snow48h > 0) return 1;
  if (snow48h === 0 && snow72h > 0) return 2;
  return null;
}

export function reportTimestamp(value, timezone) {
  if (!value) return null;
  if (timezone) { const zoned = zonedTimestamp(value, timezone); if (zoned) return zoned; }
  const dotNet = String(value).match(/^\/Date\((\d+)\)\/$/);
  if (dotNet) return new Date(Number(dotNet[1])).toISOString();
  const offsets = { PST: '-0800', PDT: '-0700', MST: '-0700', MDT: '-0600', CST: '-0600', CDT: '-0500', EST: '-0500', EDT: '-0400' };
  let text = String(value).replace(/^Updated\s+/i, '').replace(/ at /i, ' ');
  text = text.replace(/\b(PST|PDT|MST|MDT|CST|CDT|EST|EDT)$/, (zone) => offsets[zone]);
  // A time of day, a date with no timezone, or a page retrieval date is not a report timestamp.
  if (!/\d{4}/.test(text) || !/(?:Z|[+-]\d{2}:?\d{2})$/.test(text)) return null;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function publicUrl(value) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (/token|key|secret|auth/i.test(key)) url.searchParams.delete(key);
  }
  return url.toString();
}

async function fetchResponse(url, { staticResource = false, method = 'GET', headers = {}, body } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { method, body, headers: { 'user-agent': USER_AGENT, 'accept-language': 'en-US,en;q=0.9', ...headers }, signal: AbortSignal.timeout(20000) });
      if ([502, 503, 504].includes(response.status) && attempt === 0) {
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 1000));
        continue;
      }
      if (!response.ok) throw new Error(`Request failed (${response.status}) for ${publicUrl(url)}`);
      if (!staticResource && Number(response.headers.get('age')) > 8 * 3600) throw new Error(`Source returned an expired cached response for ${publicUrl(url)}`);
      return response;
    } catch (error) {
      if (attempt === 0 && ['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(error.cause?.code)) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        continue;
      }
      throw error;
    }
  }
}
async function fetchText(url) { return (await fetchResponse(url)).text(); }
async function fetchJson(url, options) { return (await fetchResponse(url, options)).json(); }

function extractBalancedObject(source, startIndex) {
  if (startIndex < 0) {
    throw new Error('Object start not found');
  }

  let depth = 0;
  let inString = false;
  let escaping = false;

  for (let index = startIndex; index < source.length; index += 1) {
    const char = source[index];

    if (escaping) {
      escaping = false;
      continue;
    }

    if (char === '\\') {
      escaping = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;

    if (depth === 0) {
      return source.slice(startIndex, index + 1);
    }
  }

  throw new Error('Unterminated object literal');
}

function extractJsonAssignment(source, token) {
  const tokenIndex = source.indexOf(token);
  if (tokenIndex === -1) {
    throw new Error(`Assignment token not found: ${token}`);
  }

  const objectStart = source.indexOf('{', tokenIndex);
  const jsonText = extractBalancedObject(source, objectStart);
  return JSON.parse(jsonText);
}

export function summarizeVailTerrain(terrainFeed, html = '') {
  const trailMap = new Map();
  for (const area of terrainFeed?.GroomingAreas || []) {
    for (const trail of area?.Trails || []) {
      if (trail?.Id !== undefined && trail?.Id !== null) trailMap.set(trail.Id, trail);
    }
  }
  const trails = [...trailMap.values()];
  // The summer feed has no trail rows. Read the actual site's summary, never a made-up total.
  const summary = html.match(/<div\s+class="terrain_summary__tab_main"\s+data-terrain-status-id="runs">\s*<div\s+class="terrain_summary__circle"([^>]+)>/i);
  const open = summary?.[1].match(/data-open="(\d+)"/i);
  const total = summary?.[1].match(/data-total="(\d+)"/i);
  // Some resorts render the numbers as text instead of using the summary circle.
  const textCounts = visibleHtml(html).match(/<div\s+class="terrain_summary__tab_main"\s+data-terrain-status-id="runs">\s*<div\s+class="terrain_summary__tab_main__text"[^>]*>\s*<div>\s*<span\s+class="c118__number1--v1">\s*(\d+)\s*<\/span>\s*<span\s+class="c118__number2--v1">\s*\/\s*(\d+)\s*<\/span>/i);
  const runsTotal = parseNumber(total?.[1] ?? textCounts?.[2]) || (trails.length || null);
  const runsOpen = parseNumber(open?.[1] ?? textCounts?.[1]) ?? (trails.length ? trails.filter((trail) => trail.IsOpen === true).length : null);
  const liftCircle=visibleHtml(html).match(/<div\s+class="terrain_summary__tab_main"\s+data-terrain-status-id="lifts">\s*<div\s+class="terrain_summary__circle"([^>]+)>/i);
  const liftTextCounts = visibleHtml(html).match(/<div\s+class="terrain_summary__tab_main"\s+data-terrain-status-id="lifts">\s*<div\s+class="terrain_summary__tab_main__text"[^>]*>\s*<div>\s*<span\s+class="c118__number1--v1">\s*(\d+)\s*<\/span>\s*<span\s+class="c118__number2--v1">\s*\/\s*(\d+)\s*<\/span>/i);
  const liftOpen=parseNumber(liftCircle?.[1].match(/data-open="(\d+)"/i)?.[1] ?? liftTextCounts?.[1]);
  const liftTotal=parseNumber(liftCircle?.[1].match(/data-total="(\d+)"/i)?.[1] ?? liftTextCounts?.[2]);
  const validLifts=trails.length>0&&Number.isInteger(liftOpen)&&Number.isInteger(liftTotal)&&liftTotal>0&&liftOpen>=0&&liftOpen<=liftTotal;
  return {
    runsTotal, runsOpen, ...(validLifts?{liftsOpen:liftOpen,liftsTotal:liftTotal}:{}),
    // No open runs means zero open groomed runs; otherwise require actual trail rows.
    groomedRuns: runsOpen === 0 ? 0 : trails.length && trails.every((trail) => typeof trail.IsGroomed === 'boolean')
      ? trails.filter((trail) => trail.IsOpen === true && trail.IsGroomed === true).length : null
  };
}

export function parseVailSnow(html) {
  const snow = extractJsonAssignment(html, 'FR.snowReportData =');
  const snow24h = parseNumber(snow?.TwentyFourHourSnowfall?.Inches);
  const snow48h = parseNumber(snow?.FortyEightHourSnowfall?.Inches);
  return {
    snowReportedAt: reportTimestamp(snow.LastUpdatedText),
    sourceUpdatedText: cleanText(snow.LastUpdatedText),
    metrics: { snow24h, snow48h, snow72h: null, baseDepth: parseNumber(snow?.BaseDepth?.Inches),
      daysSinceSnow: inferDaysSinceSnow({ snow24h, snow48h }) },
    seasonTotalInches: parseNumber(snow?.CurrentSeason?.Inches),
    note: cleanText(snow?.OverallSnowConditions)
  };
}

async function parseVail(entry) {
  const results = await Promise.allSettled([fetchText(entry.snowUrl), fetchText(entry.terrainUrl)]);
  const result = { metrics: {}, issues: [], sources: { conditions: entry.snowUrl, terrain: entry.terrainUrl } };
  try {
    if (results[0].status === 'rejected') throw results[0].reason;
    Object.assign(result, parseVailSnow(results[0].value));
  } catch (error) { result.snowStatus = 'error'; result.issues.push(`Snow report: ${error.message}`); }
  try {
    if (results[1].status === 'rejected') throw results[1].reason;
    const html = results[1].value;
    const parsed = parseVailTerrain(html);
    Object.assign(result.metrics, parsed.metrics);
    result.terrainReportedAt = parsed.terrainReportedAt;
    if (parsed.terrainStatus) result.terrainStatus = parsed.terrainStatus;
    if (parsed.note) {
      result.note = [result.note, parsed.note].filter(Boolean).join(' ');
      result.issues.push(parsed.note);
    }
  } catch (error) { result.terrainStatus = 'error'; result.issues.push(`Terrain report: ${error.message}`); }
  return result;
}

export function parseVailTerrain(html) {
  const text = htmlText(visibleHtml(html)).replace(/&amp;/g, '&');
  if (/Whistler Blackcomb Trail\s*&\s*Lift Status is currently offline and will be back before Winter Opening Day\./i.test(text)) {
    return { metrics:{}, terrainStatus:'unavailable', terrainReportedAt:null,
      note:'The official Whistler site says its trail and lift status is offline until before winter opening. Open runs, lifts and grooming are unverified.' };
  }
  const terrain = extractJsonAssignment(html, 'FR.TerrainStatusFeed =');
  if (terrain.IsSuccessful !== true) throw new Error('Terrain feed did not report success.');
  return { metrics:summarizeVailTerrain(terrain, html), terrainReportedAt:reportTimestamp(terrain.Date) };
}

async function parseAlta(entry) {
  const html = await fetchText(entry.conditionsUrl);
  return { ...parseAltaPayload(extractJsonAssignment(html, 'window.Alta ='), entry.timezone),
    sources: { conditions: entry.conditionsUrl, terrain: entry.terrainUrl || entry.conditionsUrl } };
}

async function parseSnowbasin(entry) {
  const html = await fetchText(entry.reportUrl);
  return { snowStatus: 'unverified', terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    metrics: parseMcTerrain(html, entry.expectedMountains),
    note: 'Winter trail summary checked on the official report. Weather timestamps are not used to renew undated snowfall observations.',
    sources: { conditions: entry.reportUrl, terrain: entry.reportUrl } };
}

function extractMtnfeedConfig(html, reportUrl) {
  if (html?.resortPath) {
    return {
      basePath: html.basePath || 'https://v4.mtnfeed.com/',
      resortPath: html.resortPath
    };
  }

  const basePathMatch = html.match(/liftsAndTrailsBuilderBasePath:\s*"([^"]+)"/i);
  const resortPathMatch = html.match(/resortPath:\s*"([^"]+)"/i);

  if (!basePathMatch || !resortPathMatch) {
    throw new Error(`mtnfeed config not found for ${reportUrl}`);
  }

  return {
    basePath: new URL(basePathMatch[1], reportUrl).toString(),
    resortPath: resortPathMatch[1]
  };
}

async function parseMtnfeed(entry) {
  // Published page configuration controls active feed selection and token rotation.
  const config = entry.reportUrl && entry.discoverConfig
    ? extractMtnfeedConfig(await fetchText(entry.reportUrl), entry.reportUrl)
    : entry.resortPath ? extractMtnfeedConfig(entry, entry.reportUrl)
      : extractMtnfeedConfig(await fetchText(entry.reportUrl), entry.reportUrl);
  const configUrl = new URL(`resorts/${config.resortPath}.json`, config.basePath).toString();
  const resortConfig = await fetchJson(configUrl, { staticResource: true });
  const feedUrl = new URL('feed/v3.json', 'https://mtnpowder.com/');
  if (!resortConfig.bearerToken || !resortConfig.resortIds?.length) throw new Error('Published resort feed configuration is incomplete.');
  feedUrl.searchParams.set('bearer_token', resortConfig.bearerToken);
  for (const id of resortConfig.resortIds) feedUrl.searchParams.append('resortId[]', String(id));
  return { ...parseMtnfeedPayload(await fetchJson(feedUrl.toString()), {
      parseTime: reportTimestamp, parseDepth: parseSingleDepth, expectedCount: resortConfig.resortIds.length, winter: !/-summer$/i.test(config.resortPath)
    }), sources: { conditions: entry.reportUrl || null, terrain: entry.reportUrl || null, feed: publicUrl(feedUrl.toString()), configuration: configUrl } };
}

export function summarizePowdrOpenCount(items) {
  if (!items.length) return null;
  return items.filter((item) => String(item?.status || '').toLowerCase() === 'open').length;
}

export function summarizePowdrGroomedCount(trails) {
  if (!trails.length) return null;
  return trails.filter((trail) => {
    const status = String(trail?.status || '').toLowerCase();
    const groom = String(trail?.groom_status || '').toLowerCase();
    return status === 'open' && groom === 'groomed';
  }).length;
}

async function parsePowdr(entry) {
  // A weather endpoint failing must not discard a healthy independent terrain endpoint.
  const snowUrl = `${entry.apiBase}/drupal/snow-reports?sort=date&direction=desc`;
  const trailsUrl = `${entry.apiBase}/drupal/trails`;
  const liftsUrl = `${entry.apiBase}/drupal/lifts`;
  const responses = await Promise.allSettled([fetchJson(snowUrl), fetchJson(trailsUrl), fetchJson(liftsUrl)]);
  const snow = responses[0].status === 'fulfilled' ? responses[0].value : [];
  const trails = responses[1].status === 'fulfilled' ? responses[1].value : [];
  if (!snow.length && !trails.length) throw new Error(responses.map(r => r.reason?.message).filter(Boolean).join('; ') || 'No snow or terrain records.');
  const parsed = parsePowdrPayload(snow.length ? snow : [{ unit_of_measurement: 'in', computed: {} }], trails, entry.timezone);
  if(parsed.metrics.runsTotal>0&&responses[2].status==='fulfilled')Object.assign(parsed.metrics,parsePowdrLifts(responses[2].value));
  parsed.issues = responses.filter(r => r.status === 'rejected').map(r => r.reason.message);
  return { ...parsed, sources: { conditions: entry.reportUrl, terrain: entry.terrainUrl || entry.reportUrl, snowReport: snowUrl, trails: trailsUrl, lifts: liftsUrl } };
}

async function parseKillington(entry) {
  const metrics = parseKillingtonTerrain(await fetchText(entry.terrainUrl));
  return { snowStatus: 'unverified', terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    metrics, note: 'Winter operations checked on the official lift and trail status page.',
    sources: { conditions: entry.reportUrl, terrain: entry.terrainUrl } };
}

async function parseReportPal(entry) {
  return { ...parseReportPalPayload(await fetchJson(entry.feedUrl)), sources: { conditions: entry.reportUrl, terrain: entry.reportUrl, feed: entry.feedUrl } };
}

async function parseTelluride(entry) {
  const text = htmlText(await fetchText(entry.reportUrl));
  const runs = text.match(/Trail Status\s+(\d+)\s*\/\s*(\d+)\s*trails open/i);
  if (!runs) throw new Error('Official report has no trail summary.');
  const lifts=text.match(/Lifts Status\s+(\d+)\s*\/\s*(\d+)\s*lifts open/i);
  return { snowStatus: 'unverified', terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    metrics: { runsOpen: parseNumber(runs[1]), runsTotal: parseNumber(runs[2]), groomedRuns: Number(runs[1]) === 0 ? 0 : null, ...(lifts&&Number(lifts[2])>0&&Number(lifts[1])<=Number(lifts[2])?{liftsOpen:Number(lifts[1]),liftsTotal:Number(lifts[2])}:{}) },
    note: 'Snow values withheld: the page refresh clock does not establish a snow observation date. Terrain uses the current visible trail summary.',
    sources: { conditions: entry.reportUrl, terrain: entry.reportUrl } };
}

async function parseJacksonHole(entry) {
  const payload = await fetchJson(entry.feedUrl);
  return { snowStatus: 'unverified', terrainReportedAt: reportTimestamp(payload.lastModified),
    metrics: parseJacksonHoleTerrain(payload), note: 'Winter operations from the resort trail and lift feed.',
    sources: { conditions: entry.reportUrl, terrain: entry.terrainUrl, feed: entry.feedUrl } };
}

async function parseAbasin(entry) {
  return { snowStatus: 'unverified', terrainReportedAt: new Date().toISOString(), terrainTimestampKind: 'checked',
    metrics: parseAbasinTerrain(await fetchText(entry.reportUrl)),
    sources: { conditions: entry.reportUrl, terrain: entry.reportUrl } };
}

async function parseRevelstoke(entry) {
  const terrain = parseRevelstokeTerrain(await fetchText(entry.terrainUrl), entry.timezone);
  const { runsOpen } = terrain.metrics;
  const publishedDate = new Intl.DateTimeFormat('en-US', { timeZone: entry.timezone, dateStyle: 'long' }).format(new Date(terrain.terrainReportedAt));
  const report = `Revelstoke’s lifts and grooming table listed ${runsOpen} open ${runsOpen === 1 ? 'run' : 'runs'} on ${publishedDate}.`;
  return { ...terrain, snowStatus: 'unverified',
    issues: isFresh(terrain.terrainReportedAt, REPORT_MAX_AGE_MS) ? [] : [report],
    note: report,
    sources: { conditions: entry.conditionsUrl, terrain: entry.terrainUrl }
  };
}

// These providers expose separate snow and terrain summaries; keep their provenance independent.
const SNOW_PAGE_PARSERS = { sugarbowl: parseSugarBowlConditions, banffsunshine: parseBanffSunshineConditions };

async function parseSierra(entry) {
  const parsed = parseSierraConditions(await fetchText(entry.conditionsUrl), entry.timezone);
  return { ...parsed, sources: { conditions: entry.conditionsUrl, terrain: entry.conditionsUrl } };
}
async function parseSnowPage(entry) {
  const terrainUrl = entry.adapter === 'sugarbowl' ? entry.conditionsUrl : entry.terrainUrl;
  const snowPage = fetchText(entry.conditionsUrl);
  const terrainPage = terrainUrl === entry.conditionsUrl ? snowPage : terrainUrl ? fetchText(terrainUrl) : Promise.resolve(null);
  const [snow, terrain] = await Promise.allSettled([
    snowPage.then(html => SNOW_PAGE_PARSERS[entry.adapter](html, entry.timezone)),
    terrainPage.then(html => !html ? { terrainStatus: 'unavailable', metrics: {} } : entry.adapter === 'sugarbowl'
      ? parseSugarBowlTerrain(html, entry.timezone) : parseBanffSunshineTerrain(html))
  ]);
  if (snow.status === 'rejected' && terrain.status === 'rejected') throw snow.reason;
  const a = snow.status === 'fulfilled' ? snow.value : { snowStatus: 'error', issues: [`Official snow source failed: ${snow.reason.message}`], metrics: {} };
  const b = terrain.status === 'fulfilled' ? terrain.value : { terrainStatus: 'error', issues: [`Official terrain source failed: ${terrain.reason.message}`], metrics: {} };
  return { ...a, ...b, metrics: { ...a.metrics, ...b.metrics }, issues: [...(a.issues || []), ...(b.issues || [])], sources: { conditions: entry.conditionsUrl, terrain: terrainUrl || null } };
}

async function parseOpenMeteo(entry) {
  const url = weatherUrl(entry);
  const parsed = parseWeather(await fetchJson(url), url);
  return {
    snowReportedAt: parsed.observedThrough,
    metrics: parsed.conditions,
    note: 'Open-Meteo weather-model estimate at the resort coordinates; not a resort observation.',
    sources: { conditions: url, terrain: null }
  };
}

// Phase-one operations adapters deliberately keep snowfall as an independent model fallback.
const TERRAIN_HTML_PARSERS = {
  'lake-louise': (html, zone) => parseLakeLouiseTerrain(html, zone),
  'sun-peaks': html => parseSunPeaksTerrain(html),
  panorama: (html, zone) => parsePanoramaTerrain(html, zone),
  'grand-targhee': html => parseTargheeTerrain(html),
  'marmot-basin': html => parseMarmotTerrain(html),
  windham: (html, zone) => parseWindhamTerrain(html, zone),
  bromont: (html, zone) => parseBromontTerrain(html, zone),
  'le-massif': html => parseMassifTerrain(html),
  taos: html => parseTaosTerrain(html),
  tremblant: html => parseTremblantTerrain(html),
  whiteface: (html, zone) => parseWhitefaceTerrain(html, zone),
  niseko: html => parseNisekoTerrain(html)
};
async function parseTerrainHtml(entry) {
  const fn=TERRAIN_HTML_PARSERS[entry.terrainParser];
  if(!fn)throw new Error('Unknown winter terrain report parser.');
  const parsed=fn(await fetchText(entry.reportUrl),entry.timezone);
  return {...parsed,sources:{conditions:null,terrain:entry.reportUrl}};
}
async function parseAspen(entry) {
  const members=await Promise.all(ASPEN_MOUNTAINS.map(async name=>{
    const url=new URL(entry.feedUrl);url.searchParams.set('mountain',name);
    return {name,payload:await fetchJson(url.toString())};
  }));
  return {...parseAspenTerrain(members,entry.timezone),sources:{conditions:null,terrain:entry.reportUrl,feed:entry.feedUrl}};
}
async function parseRed(entry) {
  return {...parseRedTerrain(await fetchJson(entry.feedUrl)),sources:{conditions:null,terrain:entry.reportUrl,feed:entry.feedUrl}};
}
async function parseSkiBig3(entry) {
  const urls=entry.memberUrls;
  const [louise,sunshine,norquay]=await Promise.all([fetchText(urls.louise),fetchText(urls.sunshine),fetchText(urls.norquay)]);
  const members=[{name:'Lake Louise',result:parseLakeLouiseTerrain(louise,entry.timezone)},
    {name:'Banff Sunshine',result:parseBanffSunshineTerrain(sunshine)},
    {name:'Mount Norquay',result:parseNorquayTerrain(norquay)}];
  return {...parseSkiBig3Terrain(members),sources:{conditions:null,terrain:entry.reportUrl,lakeLouise:urls.louise,banffSunshine:urls.sunshine,mountNorquay:urls.norquay}};
}

async function parseHakuba(entry) {
  // Ten member reports, two bounded groups to avoid a burst of requests.
  const members=[];
  for(let i=0;i<HAKUBA_MEMBERS.length;i+=5) {
    members.push(...await Promise.all(HAKUBA_MEMBERS.slice(i,i+5).map(async name=>({
      name,html:await fetchText(entry.memberUrls[name])
    }))));
  }
  return {...parseHakubaTerrain(members),sources:{conditions:null,terrain:entry.reportUrl,...entry.memberUrls}};
}
async function parseRusutsu(entry) {
  return {...parseRusutsuTerrain(await fetchJson(entry.feedUrl)),sources:{conditions:null,terrain:entry.reportUrl,feed:entry.feedUrl}};
}

async function parseArai(entry) {
  // Public read-only list operations called by the official slope-guide page.
  // No sign-in, cookies, tokens, or private data required.
  const options={method:'POST',headers:{'content-type':'application/json',accept:'application/json',LangCd:'en',CurrencyCd:'JPY',Origin:'https://www.lottehotel.com'},body:JSON.stringify({lnggCd:'en'})};
  const [courses,lifts]=await Promise.all([fetchJson(entry.courseUrl,options),fetchJson(entry.liftUrl,options)]);
  return {...parseAraiTerrain(courses,lifts),sources:{conditions:null,terrain:entry.reportUrl,courses:entry.courseUrl,lifts:entry.liftUrl}};
}

async function parseEurope(entry) {
  let parsed;
  const sources={conditions:null,terrain:entry.reportUrl};
  switch(entry.terrainParser){
    case 'swiss':
      parsed=europe.parseSwissSnow(await fetchText(entry.reportUrl),entry.reportName);
      break;
    case 'kitz':
      try {parsed=europe.parseKitz(await fetchText(entry.reportUrl));}
      catch(error){parsed=europe.parseKitzAlternate(await fetchText(entry.alternateUrl));sources.terrain=entry.alternateUrl;parsed.issues.push('Primary KitzSki report currently unreachable: '+error.message);}
      break;
    case 'tignes-val': {
      const body=new URLSearchParams({action:'get_lumiplan_data_pistes',saison:'hiver',station:entry.station,type:'details',lang:'en_US'}).toString();
      try {parsed=europe.parseTignesValSSR(await fetchText(entry.alternateUrl),entry.key);sources.terrain=entry.alternateUrl;}
      catch(error){parsed=europe.parseTignesVal(await fetchJson(entry.feedUrl,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body}),entry.key);sources.feed=entry.feedUrl;parsed.issues.push('Alternate server-rendered page unavailable: '+error.message);}
      break;
    }
    case 'paradiski': {
      const [arcs,stat,dyn]=await Promise.all([fetchText(entry.arcsUrl),fetchJson(entry.staticUrl,{staticResource:true}),fetchJson(entry.dynamicUrl)]);
      parsed=europe.parseParadiski(europe.parseLesArcs(arcs),europe.parseLaPlagne(stat,dyn));
      sources.lesArcs=entry.arcsUrl;sources.laPlagne=entry.dynamicUrl;sources.laPlagneInventory=entry.staticUrl;break;
    }
    case 'three-vallees':parsed=europe.parseThreeVallees(await fetchText(entry.reportUrl));break;
    case 'verbier':parsed=europe.parseVerbier(await fetchText(entry.reportUrl));break;
    case 'lumiplan':
      parsed=europe.parseLumiplan(await fetchText(entry.feedUrl),entry.terrainScope);
      sources.feed=entry.feedUrl;break;
    case 'diavolezza':parsed=europe.parseDiavolezza(await fetchText(entry.reportUrl));break;
    case 'lech': {
      const opts={method:'POST',headers:{'X-Requested-With':'XMLHttpRequest'},body:''};
      const [slopes,lifts]=await Promise.all([fetchJson(entry.slopeUrl,opts),fetchJson(entry.liftUrl,opts)]);
      parsed=europe.parseLech(slopes,lifts);
      sources.slopes=entry.slopeUrl;sources.lifts=entry.liftUrl;break;
    }
    case 'dolomiti':parsed=europe.parseDolomiti(await fetchText(entry.reportUrl));break;
    default:throw new Error('Unknown Europe operations adapter.');
  }
  return {...parsed,sources};
}

async function parseNiseko(entry) {
  const sources={conditions:null,terrain:entry.reportUrl};
  try{
    const parsed=parseNisekoTerrain(await fetchText(entry.reportUrl));
    return {...parsed,sources};
  }catch(error){
    const members=await Promise.all(Object.keys(NISEKO_FEEDS).map(async id=>{
      const liftUrl=entry.feedBase+'latest-facility/backward?facilityType=lift&lang=en&skiareaId='+id;
      const weatherUrl=entry.feedBase+'latest-weather/backward?lang=en&skiareaId='+id;
      const [lifts,weather]=await Promise.all([fetchJson(liftUrl),fetchJson(weatherUrl)]);
      sources['lift'+id]=liftUrl;sources['weather'+id]=weatherUrl;
      return {id,lifts,weather};
    }));
    const parsed=parseNisekoFeed(members);
    parsed.issues.push('Primary Grand Hirafu roster unavailable: '+error.message);
    return {...parsed,sources:{...sources,terrain:entry.alternateUrl}};
  }
}
async function parseSouthern(entry) {
  const sources={conditions:entry.reportUrl,terrain:entry.terrainUrl};
  if(entry.liftUrl)sources.lifts=entry.liftUrl;
  if(entry.feedUrl){
    sources.feed=entry.feedUrl;
    return {...southern.parseNZSki(await fetchJson(entry.feedUrl),entry.terrainProvider),sources};
  }
  const [report,terrain,lifts]=await Promise.all([fetchText(entry.reportUrl),fetchText(entry.terrainUrl),entry.liftUrl?fetchText(entry.liftUrl):null]);
  if(entry.terrainProvider==='buller'){
    const preliminary=southern.parseBuller(report,terrain,lifts);
    if(preliminary.terrainStatus==='seasonally-unavailable')return {...preliminary,sources};
    try{
      const [trailRows,liftRows,widget]=await Promise.all([fetchJson(entry.trailFeedUrl),fetchJson(entry.liftFeedUrl),fetchJson(entry.widgetUrl)]);
      return {...southern.parseBullerApi(report,lifts,trailRows,liftRows,widget),sources:{...sources,trailFeed:entry.trailFeedUrl,liftFeed:entry.liftFeedUrl,widget:entry.widgetUrl}};
    }catch(error){return {...preliminary,sources,issues:[...preliminary.issues,error.message]};}
  }
  const parsers={perisher:southern.parsePerisher,falls:southern.parseFalls,hotham:southern.parseHotham,thredbo:southern.parseThredbo,buller:southern.parseBuller,valle:southern.parseValle};
  const parser=parsers[entry.terrainProvider];
  if(!parser)throw new Error('Unknown southern winter operations adapter.');
  const parsed=['perisher','buller'].includes(entry.terrainProvider)?parser(report,terrain,lifts):parser(report,terrain);
  return {...parsed,sources};
}
async function parseEntry(entry) {
  switch (entry.adapter) {
    case 'terrain-html': return parseTerrainHtml(entry);
    case 'hakuba': return parseHakuba(entry);
    case 'rusutsu': return parseRusutsu(entry);
    case 'arai': return parseArai(entry);
    case 'europe-terrain': return parseEurope(entry);
    case 'southern-terrain': return parseSouthern(entry);
    case 'niseko': return parseNiseko(entry);
    case 'aspen': return parseAspen(entry);
    case 'red-dispatch': return parseRed(entry);
    case 'skibig3': return parseSkiBig3(entry);
    case 'killington': return parseKillington(entry);
    case 'reportpal': return parseReportPal(entry);
    case 'vail':
      return parseVail(entry);
    case 'alta':
      return parseAlta(entry);
    case 'snowbasin':
      return parseSnowbasin(entry);
    case 'mtnfeed':
      return parseMtnfeed(entry);
    case 'powdr':
      return parsePowdr(entry);
    case 'telluride':
      return parseTelluride(entry);
    case 'jacksonhole':
      return parseJacksonHole(entry);
    case 'abasin':
      return parseAbasin(entry);
    case 'revelstoke':
      return parseRevelstoke(entry);
    case 'sugarbowl': case 'banffsunshine':
      return parseSnowPage(entry);
    case 'sierra':
      return parseSierra(entry);
    case 'open-meteo':
      return parseOpenMeteo(entry);
    default:
      throw new Error(`Unsupported adapter: ${entry.adapter}`);
  }
}

async function readSources() {
  const raw = await readFile(SOURCES_PATH, 'utf8');
  return JSON.parse(raw);
}

async function ensureOutputDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

export function loadAllResorts() {
  const seen = new Map();
  for (const resort of RAW_RESORTS) {
    const normalized = normalizeResortName(resort.name);
    const key = RESORT_SOURCE_ALIASES.get(normalized) || normalized;
    if (!seen.has(key)) seen.set(key, { ...resort, name: normalized === 'squaw valley alpine meadows' ? 'Palisades Tahoe' : resort.name, key });
  }
  return seen;
}

export function collectionEntries(sources) {
  const sourceMap = new Map(sources.map((entry) => {
    const normalized = normalizeResortName(entry.key || entry.name);
    return [RESORT_SOURCE_ALIASES.get(normalized) || normalized, entry];
  }));
  return new Map([...loadAllResorts()].map(([key, resort]) => [key,
    sourceMap.get(key) || { ...resort, adapter: 'open-meteo' }
  ]));
}

async function collectPrimary(entry) {
  try {
    const parsed = await parseEntry(entry);
    const checkedAt = new Date().toISOString();
    const reportedAt = reportTimestamp(parsed.updatedAt);
    const normalized = normalizeConditionMetrics(parsed.metrics);
    if (normalized.metrics.daysSinceSnow === null) normalized.metrics.daysSinceSnow = inferDaysSinceSnow(normalized.metrics);
    const result = {
      status: 'ok', resort: entry.name, adapter: entry.adapter, checkedAt,
      snowReportedAt: parsed.snowReportedAt || reportedAt,
      terrainReportedAt: parsed.terrainReportedAt || reportedAt,
      terrainTimestampKind: parsed.terrainTimestampKind || 'reported',
      componentReports: parsed.componentReports || undefined,
      sourceUpdatedText: parsed.sourceUpdatedText || parsed.updatedAt || null,
      snowStatus: parsed.snowStatus, terrainStatus: parsed.terrainStatus,
      note: parsed.note || null, metrics: normalized.metrics, sources: parsed.sources,
      // Kept apart from the 24/48/72h metrics: a model fallback for recent snow must not erase it.
      seasonSnowfall: Number.isFinite(parsed.seasonTotalInches) && parsed.seasonTotalInches >= 0 && (parsed.snowReportedAt || reportedAt)
        ? { inches: parsed.seasonTotalInches, reportedAt: parsed.snowReportedAt || reportedAt, source: 'resort' } : undefined,
      issues: [...(parsed.issues || []), ...normalized.issues]
    };
    const assessment = assessConditions(result, checkedAt, Date.now());
    result.metrics = assessment.metrics;
    result.snowStatus = assessment.snowStatus;
    result.terrainStatus = assessment.terrainStatus;
    // Never publish stale/unverified source values as current numeric metrics.
    if (result.snowStatus !== 'ready') result.issues.push(`Snow report ${result.snowStatus}${result.sourceUpdatedText ? ': ' + result.sourceUpdatedText : ': no verified report timestamp'}.`);
    if (result.terrainStatus !== 'ready' && entry.adapter !== 'open-meteo') result.issues.push(`Terrain report ${result.terrainStatus}.`);
    result.issues = [...new Set([...result.issues, ...assessment.issues])];
    result.status = Object.values(result.metrics).some(Number.isFinite) ? 'ok' : 'unavailable';
    return result;
  } catch (error) {
    return { status: 'error', resort: entry.name, adapter: entry.adapter, checkedAt: new Date().toISOString(),
      error: error instanceof Error ? `${error.message}${error.cause?.code ? ' (' + error.cause.code + ')' : ''}` : String(error),
      snowStatus: 'error', terrainStatus: 'error', metrics: normalizeConditionMetrics().metrics,
      sources: { conditions: entry.conditionsUrl || entry.snowUrl || entry.reportUrl || null, terrain: entry.terrainUrl || entry.reportUrl || null }
    };
  }
}

export function applyWeatherFallback(primary, forecast, now = Date.now()) {
  const result = chooseConditions(primary, primary.checkedAt, forecast, now);
  if (result.snowSourceKind === 'model' && primary.error) {
    result.issues.push(`Official source failed: ${primary.error}`);
    result.sourceError = primary.error;
    delete result.error;
  }
  result.status = Object.values(result.metrics).some(Number.isFinite) ? 'ok' : primary.status;
  return result;
}

export async function collectEntry(entry, { modelForecast } = {}) {
  // A configured resort report is still attempted and its result remains visible in provenance.
  const primary = entry.adapter === 'open-meteo' && forecastIsCurrent(modelForecast)
    ? { status: 'unavailable', adapter: entry.adapter, resort: entry.name, checkedAt: new Date().toISOString(), snowStatus: 'unavailable', terrainStatus: 'unavailable', metrics: normalizeConditionMetrics().metrics, sources: {} }
    : await collectPrimary(entry);
  return screenSeasonSnowfall(applyWeatherFallback(primary, modelForecast), modelForecast);
}

// Publish a resort season total only when it is plausible against the model's recent snowfall
// at the same terrain point; resorts often keep last season's counter until they reset it.
export function screenSeasonSnowfall(result, modelForecast) {
  const reported = result.seasonSnowfall;
  if (!reported) return result;
  const check = modelForecast?.seasonCheck;
  if (!Number.isFinite(check?.snowfallInches)) {
    delete result.seasonSnowfall;
    result.issues = [...(result.issues || []), `Resort season total ${reported.inches}" withheld: no model snowfall check is available.`];
  } else if (!plausibleSeasonTotal(reported.inches, check.snowfallInches)) {
    delete result.seasonSnowfall;
    result.issues = [...(result.issues || []), `Resort season total ${reported.inches}" withheld: far above the model's ${check.snowfallInches}" since ${check.from}; likely last season's counter.`];
  } else {
    result.seasonSnowfall = { ...reported, modelCheckInches: check.snowfallInches, modelCheckFrom: check.from };
  }
  return result;
}

async function main() {
  const sources = await readSources();
  const forecasts = JSON.parse(await readFile(path.join(DATA_DIR, 'resort-forecasts.json'), 'utf8'));
  if (forecasts.schemaVersion !== 2) throw new Error('Refresh forecasts before collecting conditions.');
  const results = {};
  // Only canonical application resorts: no duplicate alias destinations or hard-coded parallel catalog.
  for (const [key, entry] of collectionEntries(sources)) {
    const resort = loadAllResorts().get(key);
    process.stdout.write(`Fetching ${resort.name} (${entry.adapter})...\n`);
    results[key] = await collectEntry(entry, { modelForecast: forecasts.resorts[key] });
    if (results[key].status === 'error') process.stderr.write(`  ${resort.name}: ${results[key].error}\n`);

  }
  const summary = {};
  for (const result of Object.values(results)) summary[result.status] = (summary[result.status] || 0) + 1;
  await ensureOutputDir();
  const snapshot = { schemaVersion: 2, generatedAt: new Date().toISOString(), summary, resorts: results };
  const historyPath = path.join(DATA_DIR, 'snow-report-history.json');
  let history;
  try { history=JSON.parse(await readFile(historyPath,'utf8')); }
  catch(error) { if(error.code!=='ENOENT')throw error; }
  history=addSnapshot(history,snapshot,forecasts.resorts);
  const reconstructed=reconstructSnapshot(snapshot,history,forecasts.resorts);
  await writeFile(historyPath,JSON.stringify(history,null,2)+'\n');
  await writeFile(OUTPUT_PATH, JSON.stringify(reconstructed, null, 2) + '\n');
  console.log('Reconstructed snowfall for '+Object.values(reconstructed.resorts).filter(r=>r.snowfallReconstruction).length+' resorts.');
  process.stdout.write(`Saved ${OUTPUT_PATH}\n${JSON.stringify(summary)}\n`);
  if (!summary.ok) throw new Error('No current resort data could be collected.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
}

// Source-specific winter operation parsers. Keep the terrain clock independent of snowfall.
import { htmlText, visibleHtml, number } from './resort-parsers.mjs';
import { zonedTimestamp } from './source-time.mjs';
import { isFresh, REPORT_MAX_AGE_MS, SNAPSHOT_MAX_AGE_MS } from '../js/condition-data.js';

const months = 'January February March April May June July August September October November December'.split(' ');
const textOf = html => htmlText(html).replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'");
const fail = message => { throw new Error(message); };
const int = v => { const n = number(v); return Number.isInteger(n) && n >= 0 ? n : null; };
function pair(a,b,label='count') {
  const open=int(a), total=int(b);
  if (open === null || total === null || total <= 0 || open > total) fail(`Invalid ${label} open/total count.`);
  return [open,total];
}
const pad = n => String(n).padStart(2,'0');
function wall(year,month,day,h,m,ampm,timezone,seconds=0) {
  if (typeof month==='string'&&!/^\d+$/.test(month)) month=months.findIndex(x=>x.toLowerCase().startsWith(month.toLowerCase()))+1;
  h=Number(h); m=Number(m);
  if (ampm) { if(h<1||h>12) return null; h=h%12+(/pm/i.test(ampm)?12:0); }
  return zonedTimestamp(`${year}-${pad(month)}-${pad(day)} ${pad(h)}:${pad(m)}:${pad(seconds)}`,timezone);
}
const checked = (metrics,note,now=Date.now()) => ({snowStatus:'unverified',terrainReportedAt:new Date(now).toISOString(),terrainTimestampKind:'checked',metrics,note});
function dated(metrics,at,note){if(!at)fail('Official terrain summary has no valid dated report.');return {snowStatus:'unverified',terrainReportedAt:at,terrainTimestampKind:'reported',metrics,note};}
function counts(m, label='trail') { if(!m)fail(`Official winter report has no ${label} summary.`);return pair(m[1],m[2],label); }
const oldest = values => [...values].sort((a,b)=>Date.parse(a)-Date.parse(b))[0];

export const ASPEN_MOUNTAINS=['AspenMountain','AspenHighlands','Snowmass','Buttermilk'];
export function parseAspenTerrain(members,timezone,now=Date.now()) {
  if (!Array.isArray(members)||members.length!==4||new Set(members.map(x=>x.name)).size!==4||ASPEN_MOUNTAINS.some(name=>!members.some(x=>x.name===name))) fail('Aspen four-mountain report incomplete or duplicate.');
  const rows=members.map(({name,payload:p})=>{
    const m=String(p?.lastUpdated||'').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/i);
    const at=m?wall(m[6],m[4],m[5],m[1],m[2],m[3],timezone):null;
    if(!isFresh(at,REPORT_MAX_AGE_MS,now)) fail(`Aspen ${name} missing a current dated mountain report.`);
    const [runsOpen,runsTotal]=pair(p.trails?.openCount,p.trails?.totalCount,'Aspen trails');
    const [liftsOpen,liftsTotal]=pair(p.lifts?.openCount,p.lifts?.totalCount,'Aspen lifts');
    if(!/^(open|closed)$/i.test(p.status||'')||(/^closed$/i.test(p.status)&&runsOpen>0)) fail(`Aspen ${name} operation status inconsistent.`);
    return {name,terrainReportedAt:at,runsOpen,runsTotal,liftsOpen,liftsTotal};
  });
  const sum=k=>rows.reduce((a,b)=>a+b[k],0);
  return {...dated({runsOpen:sum('runsOpen'),runsTotal:sum('runsTotal'),liftsOpen:sum('liftsOpen'),liftsTotal:sum('liftsTotal')},oldest(rows.map(x=>x.terrainReportedAt)),'All four Aspen Snowmass mountains; oldest dated member report determines expiry.'),componentReports:rows};
}
export function parseLakeLouiseTerrain(html,timezone) {
  const t=textOf(html);
  const m=t.match(/Updated:\s*(?:\w+,\s*)?([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  const at=m?wall(m[3],m[1],m[2],m[4],m[5],m[6],timezone):null;
  // Require the live status summary together, not numbers from the narrative header.
  if(!/data-live-status\b/i.test(visibleHtml(html)))fail('Lake Louise live status block missing.');
  const s=t.match(/\b(\d+)\s+Lifts Open\s+(\d+)\s+Runs Open\s+(\d+)\s+Groomed\b/i);
  if(!s)fail('Lake Louise live run and lift totals missing.');
  // Only an explicit current statement that ALL lifts are open can establish the denominator.
  const all=t.match(/\ball\s+(\d+)\s+lifts\s+(?:(?:and\s+\d+\s+runs\s+)?open|are open)\b/i);
  const allLifts=all&&int(all[1])===int(s[1])&&int(all[1])>0;
  return {...dated({runsOpen:int(s[2]),liftsOpen:int(s[1]),...(allLifts?{liftsTotal:int(all[1])}:{})},at,'Official dated Lake Louise run count; total inventory is not published in the live summary.'),issues:['Lake Louise does not publish a current run total in the live summary.']};
}
export function parseSunPeaksTerrain(html,now=Date.now()) {
  const t=textOf(html);if(!/Alpine Trail Status/i.test(t))fail('Sun Peaks alpine status section missing.');
  const l=t.match(/\bLifts Open\s+(\d+)\s*\/\s*(\d+)\s+Trails Open\s+(\d+)\s*\/\s*(\d+)\b/i);
  if(!l)fail('Sun Peaks alpine summary missing.'); const [runsOpen,runsTotal]=pair(l[3],l[4]);const [liftsOpen,liftsTotal]=pair(l[1],l[2],'lift');
  return checked({runsOpen,runsTotal,liftsOpen,liftsTotal},'Current official downhill operations, excluding the separate Nordic report.',now);
}
export function parsePanoramaTerrain(html,timezone) {
  const t=textOf(html);
  // Only the winter daily report, with the actual report publication timestamp (not the weather clock).
  const m=t.match(/Last published\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s+(\d{1,2})\s+([A-Za-z]+),\s*(\d{4})/i);
  const at=m?wall(m[6],m[5],m[4],m[1],m[2],m[3],timezone):null;
  if(!/Daily Snow Report/i.test(t)||!/LEGEND FOR LIFTS AND TRAILS/i.test(t))fail('Panorama winter daily report missing.');
  const s=t.match(/Lifts, Trails & Grooming\s+(\d+)\s*\/\s*(\d+)\s+Trails Open\s+(\d+)\s*\/\s*(\d+)\s+Lifts Open/i);
  if(!s)fail('Panorama current winter summary unavailable.'); const [runsOpen,runsTotal]=pair(s[1],s[2]);const [liftsOpen,liftsTotal]=pair(s[3],s[4],'lift');
  return dated({runsOpen,runsTotal,liftsOpen,liftsTotal},at,'Official dated Panorama winter ski operations.');
}
export function parseRedTerrain(payload,now=Date.now()) {
  const lifts=payload?.lifts;
  if(!Array.isArray(lifts)||lifts.length<2||new Set(lifts.map(x=>String(x.id))).size!==lifts.length||lifts.some(x=>!x.id||!x.name||!Array.isArray(x.runs)))fail('RED complete lift and terrain feed missing.');
  // Cat-access area is distinct, excluded from lift-served run inventory and open lifts.
  const alpine=lifts.filter(l=>!/(kirkup|snowcat|cat skiing)/i.test(l.name));
  const validState=s=>/^(OPEN|CLOSED|HOLD|ON_HOLD|STANDBY|SCHEDULED)$/i.test(s||'');
  if(!alpine.length||alpine.some(l=>!validState(l.status))||!alpine.some(l=>isFresh(l.updated_at,REPORT_MAX_AGE_MS,now)))fail('RED lift status not current.');
  const seen=new Map();
  for(const l of alpine)for(const x of l.runs){const r=x.run;
    if(!r?.id||!r.name||!validState(r.status)||String(x.runId)!==String(r.id))fail('RED invalid run row.');
    if(/kirkup/i.test(r.zone||''))continue;
    const key=String(r.id),old=seen.get(key);
    if(old&&(old.status!==r.status||old.name!==r.name))fail('RED conflicting duplicate trail state.');
    seen.set(key,r);
  }
  const rows=[...seen.values()];
  if(!rows.length||!rows.some(r=>isFresh(r.updated_at,7*REPORT_MAX_AGE_MS,now)))fail('RED has no recent ski trail-state evidence.');
  const runsOpen=rows.filter(r=>/^open$/i.test(r.status)).length;
  const liftsOpen=alpine.filter(l=>/^open$/i.test(l.status)).length;
  return {...checked({runsOpen,runsTotal:rows.length,liftsOpen,liftsTotal:alpine.length},'Official RED dispatch feed, unique lift-served runs; cat-access counts excluded.',now),issues:['RED counts exclude cat-access terrain and deduplicate shared runs.']};
}
export function parseTargheeTerrain(html,now=Date.now()) {
  const t=textOf(html);if(!/Lifts & Trails Report/i.test(t)||!/(?:block-lifts-trails-overview)/i.test(visibleHtml(html)))fail('Grand Targhee winter overview missing.');
  const m=t.match(/Overview\s+Lifts\s+(\d+)\s*\/\s*(\d+)\s+Trails\s+(\d+)\s*\/\s*(\d+)\s+Groomed/i);
  if(!m)fail('Grand Targhee winter counts missing.'); const [liftsOpen,liftsTotal]=pair(m[1],m[2],'lift'),[runsOpen,runsTotal]=pair(m[3],m[4]);
  return checked({runsOpen,runsTotal,liftsOpen,liftsTotal},'Official winter alpine overview; separate uphill and Nordic facilities excluded.',now);
}
export function parseMarmotTerrain(html,now=Date.now()) {
  const p=visibleHtml(html);const blocks=p.split(/<div\b[^>]*class=["'][^"']*\blf-status-group\b[^"']*["'][^>]*>/i).slice(1);
  const expected=['Lift Status','Lower Mountain Trail Status','Upper Mountain Trail Status','Eagle Ridge Area Trail Status','Knob Area Trail Status'];
  const counts=new Map(),all=new Map(),liftNames=new Set();
  for(const block of blocks){const heading=textOf(block.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1]||'');if(!expected.includes(heading))continue;if(counts.has(heading))fail('Duplicate Marmot status group.');
    const rows=block.split(/<h3\b[^>]*class=["'][^"']*\blf-status-heading\b[^"']*["'][^>]*>/i).slice(1);
    if(!rows.length)fail(`Marmot missing rows for ${heading}.`);let open=0;
    for(const row of rows){const name=textOf(row.split(/<\/h3>/i)[0]);const statusSection=row.match(/<div\b[^>]*class=["'][^"']*\blf-status-container\b[^"']*["'][^>]*>([\s\S]*)/i)?.[1];
      const state=statusSection&&textOf(statusSection).match(/^(open|closed|hold|on hold|standby)\b/i);
      if(!name||!state)fail(`Marmot row status missing in ${heading}.`);
      const isOpen=/^open$/i.test(state[1]);if(isOpen)open++;
      if(heading==='Lift Status'){if(liftNames.has(name.toLowerCase()))fail('Duplicate Marmot named lift.');liftNames.add(name.toLowerCase());}else{const k=name.toLowerCase(); if(all.has(k))fail('Duplicate Marmot named run.');all.set(k,isOpen);}
    }counts.set(heading,open);
  }
  if(expected.some(x=>!counts.has(x))||!all.size)fail('Marmot winter alpine areas incomplete.');
  return checked({runsOpen:[...all.values()].filter(Boolean).length,runsTotal:all.size,liftsOpen:counts.get('Lift Status'),liftsTotal:liftNames.size},'Named runs across all four winter trail areas; lift statuses separate.',now);
}
export function parseWindhamTerrain(html,timezone) {
  const t=textOf(html);const m=t.match(/Updated\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s*[-–]\s*(\d{1,2}):(\d{2})\s*(AM|PM)\s*(?:EST|EDT)?/i);
  const at=m?wall(m[3],m[1],m[2],m[4],m[5],m[6],timezone):null;
  if(!/Trail Status/i.test(t)||!/Snow Report/i.test(t))fail('Windham official mountain report missing.');
  const s=t.match(/Trails Open\s+(\d+)\s*\/\s*(\d+)\s+Lifts Open\s+(\d+)\s*\/\s*(\d+)/i);
  if(!s)fail('Windham current trail summary missing.');const [runsOpen,runsTotal]=pair(s[1],s[2]),[liftsOpen,liftsTotal]=pair(s[3],s[4],'lift');
  return dated({runsOpen,runsTotal,liftsOpen,liftsTotal},at,'Official dated Windham trail and lift report.');
}
export function parseBromontTerrain(html,timezone) {
  const p=visibleHtml(html),t=textOf(p);const m=t.match(/Mise à jour le\s+(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/i);const at=m?wall(m[3],m[2],m[1],m[4],m[5],null,timezone,m[6]):null;
  function day(id,label){const block=p.match(new RegExp(`<div\\b[^>]*id=["']${id}["'][^>]*>([\\s\\S]{0,4000})`,'i'))?.[1];if(!block)fail(`Bromont ${label} summary missing.`);const day=block.match(/<i\b[^>]*class=["'][^"']*\bico-jour\b[^"']*["'][^>]*>\s*<\/i>\s*<span\b[^>]*>(\d+)<\/span>\s*<span\b[^>]*>\s*\/\s*(\d+)\s*<\/span>/i);return counts(day,label);}
  const [runsOpen,runsTotal]=day('recap-pistes','daytime trail'),[liftsOpen,liftsTotal]=day('recap-remontes','daytime lift');
  return {...dated({runsOpen,runsTotal,liftsOpen,liftsTotal},at,'Official daytime alpine inventory; night skiing has a separate count.'),issues:['Bromont counts represent daytime operations, not nighttime inventory.']};
}
export function parseMassifTerrain(html,now=Date.now()) {
  const t=textOf(html);if(!/Lifts, Trails, & Grooming/i.test(t)||!/Trail Status Key/i.test(t))fail('Le Massif winter trail report missing.');
  const m=t.match(/Trails Open Trails\s+(\d+)\s*\/\s*(\d+)\s+Groomed\s+\d+\s*\/\s*\d+\s+Lifts Open Lifts\s+(\d+)\s*\/\s*(\d+)/i);
  if(!m)fail('Le Massif alpine summary missing.');const [runsOpen,runsTotal]=pair(m[1],m[2]),[liftsOpen,liftsTotal]=pair(m[3],m[4],'lift');
  return checked({runsOpen,runsTotal,liftsOpen,liftsTotal},'Official current winter alpine status; touring and summer reports are not included.',now);
}
export function parseTaosTerrain(html,now=Date.now()) {
  const t=textOf(html);const scope=t.match(/WEATHER CONDITIONS\s+Powered By\s+Live Temperatures\s+Taos Ski Valley[\s\S]{0,700}?(?=What's Open|Live Cams|$)/i)?.[0];
  if(!scope)fail('Taos resort-wide live conditions summary missing.');
  const m=scope.match(/Lifts\s+(\d+)\s*\/\s*(\d+)\s+Slopes\s+(\d+)\s*\/\s*(\d+)\s+Grooming Trails/i);
  if(!m)fail('Taos resort-wide ski counts missing.');const [liftsOpen,liftsTotal]=pair(m[1],m[2],'lift'),[runsOpen,runsTotal]=pair(m[3],m[4]);
  return checked({runsOpen,runsTotal,liftsOpen,liftsTotal},'Official full resort summary, not the smaller subset of trails shown in the map.',now);
}
export function parseNorquayTerrain(html,now=Date.now()) {
  const t=textOf(html);const m=t.match(/Lift and Run Status\s+Runs Open:\s*(\d+)\s+of\s+(\d+)\s+Status Legend/i);const [runsOpen,runsTotal]=counts(m,'Norquay runs');
  const rows=[...visibleHtml(html).matchAll(/<div class="jet-toggle__label-text">([^<]+)<span class="lift-status is-(open|closed)">(Open|Closed)<\/span><\/div>/gi)];
  const names=new Set(['North American Chair','Spirit Chair','Sundance Carpet','Cascade Chair','Mystic Chair','Rundle Carpet']);
  const scoped=rows.filter(r=>names.has(r[1].trim()));
  const valid=scoped.length===names.size&&new Set(scoped.map(r=>r[1].trim())).size===names.size&&scoped.every(r=>r[2].toLowerCase()===r[3].toLowerCase());
  return checked({runsOpen,runsTotal,...(valid?{liftsOpen:scoped.filter(r=>/^open$/i.test(r[2])).length,liftsTotal:names.size}:{})},'Official current Mount Norquay winter ski report; six named alpine lift services excluding tube park.',now);
}
export function parseSkiBig3Terrain(members,now=Date.now()) {
  const expected=['Lake Louise','Banff Sunshine','Mount Norquay'];
  if(!Array.isArray(members)||members.length!==3||new Set(members.map(m=>m.name)).size!==3||expected.some(n=>!members.some(x=>x.name===n)))fail('SkiBig3 requires all three individual mountain reports.');
  const rows=members.map(({name,result:r})=>{const at=r?.terrainReportedAt;
    const limit=['checked','feed'].includes(r?.terrainTimestampKind)?SNAPSHOT_MAX_AGE_MS:REPORT_MAX_AGE_MS;
    if(r?.terrainStatus&&r.terrainStatus!=='ready'||!isFresh(at,limit,now)||int(r?.metrics?.runsOpen)===null)fail(`SkiBig3 member ${name} unavailable or stale.`);
    return {name,terrainReportedAt:at,runsOpen:r.metrics.runsOpen,runsTotal:r.metrics.runsTotal??null,liftsOpen:r.metrics.liftsOpen??null,liftsTotal:r.metrics.liftsTotal??null};});
  const sum=k=>rows.every(r=>int(r[k])!==null)?rows.reduce((s,r)=>s+r[k],0):null;
  return {...dated({runsOpen:sum('runsOpen'),runsTotal:sum('runsTotal'),liftsOpen:sum('liftsOpen'),liftsTotal:sum('liftsTotal')},oldest(rows.map(r=>r.terrainReportedAt)),'Complete three-area SkiBig3 composite. Total inventory is withheld when any member lacks its live total.'),componentReports:rows,issues:sum('runsTotal')===null?['SkiBig3 open runs include all three verified mountains; a member does not publish its current total.']:[]};
}
// Candidate integrations are fail-closed. Normal collector fetch may be denied by the sites;
// do not work around a challenge or publish numbers from a third-party search cache.
export function parseTremblantTerrain(html,now=Date.now()) {
  const t=textOf(html);if(!/TELUS MOUNTAIN INFO REPORT/i.test(t)||!/Trails & Lifts/i.test(t))fail('Tremblant official winter report unavailable or access challenge.');
  const age=t.match(/Updated\s+(\d+)\s+(second|minute|hour)s?\s+ago/i);
  const ageMs=age?Number(age[1])*({second:1000,minute:60000,hour:3600000}[age[2].toLowerCase()]):/Updated\s+just now/i.test(t)?0:null;
  if(ageMs===null||ageMs>SNAPSHOT_MAX_AGE_MS)fail('Tremblant current report clock unavailable.');
  const m=t.match(/\b(\d+)\s*\/\s*(\d+)\s+Open Trails\s+(\d+)\s*\/\s*(\d+)\s+Open Lifts/i);if(!m)fail('Tremblant winter headline counts missing.');
  const [runsOpen,runsTotal]=pair(m[1],m[2]),[liftsOpen,liftsTotal]=pair(m[3],m[4],'lift');
  return checked({runsOpen,runsTotal,liftsOpen,liftsTotal},'Official winter resort-wide report; no touring and no inferred grooming counts.',now-ageMs);
}
export function parseWhitefaceTerrain(html,timezone) {
  const t=textOf(html);const m=t.match(/Ski day\s+\d+\s*\|\s*(\d{1,2}):(\d{2})\s*(AM|PM)\s*,\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/i);
  const at=m?wall(m[6],m[4],m[5],m[1],m[2],m[3],timezone):null;
  const scope=t.match(/Ski day\s+\d+[\s\S]{0,1000}?(?=Weather Details)/i)?.[0];
  const s=scope?.match(/Lifts\s+(\d+)\s+of\s+(\d+)\s+Trails\s+(\d+)\s+of\s+(\d+)/i);
  if(!s||!/Skiing & Snowboard Trails/i.test(t))fail('Whiteface dated actual ski report missing.');const [liftsOpen,liftsTotal]=pair(s[1],s[2],'lift'),[runsOpen,runsTotal]=pair(s[3],s[4]);
  return dated({runsOpen,runsTotal,liftsOpen,liftsTotal},at,'Official dated current report, not the narrative anticipated openings.');
}

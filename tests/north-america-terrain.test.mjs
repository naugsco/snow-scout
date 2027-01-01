import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as p from '../scripts/north-america-terrain.mjs';
import {collectEntry,collectionEntries} from '../scripts/fetch_resort_conditions.mjs';
import {assessConditions} from '../js/condition-data.js';

const now=Date.parse('2027-01-01T04:00:00Z'), at='2026-12-31T17:00:00Z';
const head=(body)=>`<html><body>${body}</body></html>`;
const metrics=(result,open,total,lifts)=>{
 assert.equal(result.metrics.runsOpen,open);assert.equal(result.metrics.runsTotal??null,total);assert.equal(result.metrics.liftsOpen??null,lifts);
 assert.ok(result.terrainReportedAt);assert.equal(result.snowStatus,'unverified');
};

test('Aspen requires every distinct dated mountain and sums complete operation counts',()=>{
 const members=p.ASPEN_MOUNTAINS.map((name,i)=>({name,payload:{lastUpdated:'08:53 AM Dec 31, 2026',status:'Open',trails:{openCount:10+i,totalCount:20},lifts:{openCount:2,totalCount:3}}}));
 const result=p.parseAspenTerrain(members,'America/Denver',now);metrics(result,46,80,8);assert.equal(result.componentReports.length,4);
 assert.throws(()=>p.parseAspenTerrain(members.slice(1),'America/Denver',now),/incomplete/);
 assert.throws(()=>p.parseAspenTerrain([members[0],...members.slice(0,3)],'America/Denver',now),/duplicate/);
 const bad=structuredClone(members);bad[0].payload.lastUpdated='08:53 AM Dec 22, 2026';assert.throws(()=>p.parseAspenTerrain(bad,'America/Denver',now),/current dated/);
 bad[0].payload.lastUpdated=members[0].payload.lastUpdated;bad[0].payload.trails.openCount=21;assert.throws(()=>p.parseAspenTerrain(bad,'America/Denver',now),/invalid/i);
});
const louise=()=>head('<p>Updated: Thursday, December 31, 2026 at 10:36 AM</p><div data-live-status><b>13</b> Lifts Open <b>108</b> Runs Open <b>26</b> Groomed</div>');
test('Lake Louise dated live headline supplies exact opens without invented inventory or grooming',()=>{
 const r=p.parseLakeLouiseTerrain(louise(),'America/Edmonton');metrics(r,108,null,13);assert.equal(r.metrics.groomedRuns,undefined);
 assert.throws(()=>p.parseLakeLouiseTerrain(head('108 Runs Open 13 Lifts Open'),'America/Edmonton'),/status block/);
 const stale=assessConditions({...r,status:'ok',checkedAt:new Date(now+86400000).toISOString()},new Date(now+86400000).toISOString(),now+86400000);assert.equal(stale.terrainStatus,'stale');
});
test('Sun Peaks reports alpine terrain while zero lifts at night is not zero runs',()=>{
 const r=p.parseSunPeaksTerrain(head('<div>Lifts Open 0 /13 Trails Open 136 /144</div><h2>Alpine Trail Status</h2>'),now);metrics(r,136,144,0);
 assert.throws(()=>p.parseSunPeaksTerrain(head('Lifts Open 0 /13 Trails Open 136 /144 Nordic trail status'),now),/alpine/i);
});
test('Panorama uses winter report publication timestamp, not weather forecast clock',()=>{
 const s=head('Daily Snow Report Last published 10:17 AM 31 December, 2026 Lifts, Trails &amp; Grooming 110 /138 Trails Open 9 /10 Lifts Open 33 Groomed Runs Weather Forecast 4:09pm 31 December, 2026 LEGEND FOR LIFTS AND TRAILS');
 const r=p.parsePanoramaTerrain(s,'America/Edmonton');metrics(r,110,138,9);assert.notEqual(r.terrainTimestampKind,'checked');
 assert.throws(()=>p.parsePanoramaTerrain(s.replace('Daily Snow Report','Summer report'),'America/Edmonton'),/winter daily/);
});
test('RED dispatch deduplicates shared runs, excludes cat access and rejects stale/conflicting data',()=>{
 const row=(id,status,zone='Red')=>({runId:id,run:{id,name:'Run '+id,status,zone,updated_at:at}});
 const lift=(id,name,status,runs)=>({id,name,status,updated_at:at,runs});
 const a=row('1','OPEN'),b=row('2','CLOSED');const payload={lifts:[lift('a','Red Chair','CLOSED',[a,b]),lift('b','Grey Chair','OPEN',[a]),lift('c','Kirkup Cat','CLOSED',[row('3','OPEN','Mount Kirkup')])]};
 metrics(p.parseRedTerrain(payload,now),1,2,1);
 const conflicting=JSON.parse(JSON.stringify(payload));conflicting.lifts[1].runs[0].run.status='CLOSED';assert.throws(()=>p.parseRedTerrain(conflicting,now),/conflicting/);
 assert.throws(()=>p.parseRedTerrain(payload,now+8*86400000),/not current/);
});
test('Grand Targhee uses the explicit winter alpine overview only',()=>{
 const r=p.parseTargheeTerrain(head('Lifts &amp; Trails Report <div id="block-lifts-trails-overview">Overview Lifts 0 /6 Trails 85 /95 Groomed 58 /95 Parks 1 /1</div>'),now);metrics(r,85,95,0);
 assert.throws(()=>p.parseTargheeTerrain(head('Overview Lifts 0 /6 Trails 85 /95 Groomed'),now),/overview missing/);
});
const marmotGroup=(name,rows)=>`<div class="lf-status-group"><h2>${name}</h2>${rows.map(([n,s])=>`<div><h3 class="lf-status-heading">${n}</h3><div class="lf-status-container"><div class="lf-status-status"><div class="lf-status-icon is-status--${s}"></div>${s}</div></div></div>`).join('')}</div>`;
test('Marmot counts distinct named alpine rows and refuses incomplete or duplicate mountain groups',()=>{
 const groups=[['Lift Status',[['Lift','open']]],['Lower Mountain Trail Status',[['Run A','open'],['Run B','closed']]],['Upper Mountain Trail Status',[['Run C','open']]],['Eagle Ridge Area Trail Status',[['Run D','closed']]],['Knob Area Trail Status',[['Run E','closed']]]];
 const s=head(groups.map(([n,rs])=>marmotGroup(n,rs)).join(''));metrics(p.parseMarmotTerrain(s,now),2,5,1);
 assert.throws(()=>p.parseMarmotTerrain(head(groups.slice(1).map(([n,rs])=>marmotGroup(n,rs)).join('')),now),/incomplete/);
 assert.throws(()=>p.parseMarmotTerrain(s.replace('Run E','Run A'),now),/duplicate/i);
});
test('Windham dated status and Bromont day-specific report keep counts distinct',()=>{
 const w=head('Snow Report Updated December 31, 2026 - 11:02 PM EST Trails Open 18/54 Lifts Open 2/9 Trail Status');metrics(p.parseWindhamTerrain(w,'America/New_York'),18,54,2);
 const block=(id,a,b,c,d)=>`<div id="${id}"><i class="ico-jour"></i><span>${a}</span><span>/${b}</span><i class="ico-soir"></i><span>${c}</span><span>/${d}</span></div>`;
 const b=head('Mise à jour le 31-12-2026 17:22:34'+block('recap-remontes',5,11,4,8)+block('recap-pistes',10,95,8,80));metrics(p.parseBromontTerrain(b,'America/Toronto'),10,95,5);
 assert.throws(()=>p.parseBromontTerrain(b.replaceAll('ico-jour','ico-soir'),'America/Toronto'),/summary/);
});
test('Le Massif and Taos explicit full alpine summary excludes smaller sector and touring counts',()=>{
 const m=head('Trails Open Trails 14 /53 Groomed 13 /53 Lifts Open Lifts 4 /8 Full Trail Status Lifts, Trails, &amp; Grooming Trail Status Key');metrics(p.parseMassifTerrain(m,now),14,53,4);
 const t=head('Trail Map Lifts 4 /10 Slopes 12 /12 Grooming Trails 0/12 WEATHER CONDITIONS Powered By Live Temperatures Taos Ski Valley 25°F Lifts 12 /13 Slopes 52 /120 Grooming Trails 21/120 What\'s Open Front Side Slopes 23/43 Lifts 9 /9');metrics(p.parseTaosTerrain(t,now),52,120,12);
 assert.throws(()=>p.parseTaosTerrain(head('Trail Map Lifts 4 /10 Slopes 12 /12 Grooming Trails'),now),/resort-wide/);
});
test('SkiBig3 requires current complete members and does not invent absent total inventory',()=>{
 const members=[{name:'Lake Louise',result:p.parseLakeLouiseTerrain(louise(),'America/Edmonton')},{name:'Banff Sunshine',result:{terrainReportedAt:new Date(now).toISOString(),terrainTimestampKind:'checked',metrics:{runsOpen:103,runsTotal:139,liftsOpen:12}}},{name:'Mount Norquay',result:p.parseNorquayTerrain(head('Lift and Run Status Runs Open: 44 of 80 Status Legend'),now)}];
 const r=p.parseSkiBig3Terrain(members,now);metrics(r,255,null,null);assert.equal(r.componentReports.length,3);
 assert.throws(()=>p.parseSkiBig3Terrain(members.slice(1),now),/all three/);
 assert.throws(()=>p.parseSkiBig3Terrain(members,now+9*3600000),/stale/);
});
test('Tremblant and Whiteface candidate parsers fail closed on bot challenge, anticipated or stale summaries',()=>{
 const t=head('TELUS MOUNTAIN INFO REPORT Updated 3 minutes ago Trails &amp; Lifts 27 /103 Open Trails 11 /15 Open Lifts');metrics(p.parseTremblantTerrain(t,now),27,103,11);
 assert.throws(()=>p.parseTremblantTerrain('<html><script src="/_Incapsula_Resource"></script></html>',now),/challenge/);
 assert.throws(()=>p.parseTremblantTerrain(t.replace('3 minutes','9 hours'),now),/clock/);
 const w=head('We anticipate 6 lifts and 48 trails. Snow Report Ski day 34 | 10:34 AM , December 31, 2026 Temperature 24°F Lifts 7 of 11 Trails 57 of 97 Weather Details Skiing &amp; Snowboard Trails');metrics(p.parseWhitefaceTerrain(w,'America/New_York'),57,97,7);
 assert.throws(()=>p.parseWhitefaceTerrain(head('We anticipate 6 lifts and 48 trails.'),'America/New_York'),/dated actual/);
});
test('all 14 phase-one canonical destinations are configured in the app collector',async()=>{
 const sources=JSON.parse(await fs.readFile(new URL('../data/resort-condition-sources.json',import.meta.url),'utf8'));const entries=collectionEntries(sources);
 const keys=['aspen snowmass','tremblant','lake louise','sun peaks','panorama','red','grand targhee','marmot basin','windham mountain','whiteface','bromont','le massif de charlevoix','taos','skibig3'];
 for(const key of keys){assert.ok(entries.has(key),key);assert.notEqual(entries.get(key).adapter,'open-meteo',key);}
});

test('official lift totals retained, Norquay excludes tube park and SkiBig3 requires complete pairs',()=>{
 const names=['North American Chair','Spirit Chair','Sundance Carpet','Cascade Chair','Mystic Chair','Rundle Carpet'];
 const rows=names.map((name,i)=>`<div class="jet-toggle__label-text">${name} <span class="lift-status is-${i===0?'closed':'open'}">${i===0?'Closed':'Open'}</span></div>`).join('');
 const n=p.parseNorquayTerrain(head('Lift and Run Status Runs Open: 44 of 80 Status Legend'+rows+'<div class="jet-toggle__label-text">Tube Park <span class="lift-status is-open">Open</span></div>'),now);
 assert.equal(n.metrics.liftsOpen,5);assert.equal(n.metrics.liftsTotal,6);
 assert.equal(p.parseNorquayTerrain(head('Lift and Run Status Runs Open: 44 of 80 Status Legend'+rows.replace('Rundle Carpet','Mystic Chair')),now).metrics.liftsTotal,undefined);
 const lake=p.parseLakeLouiseTerrain(louise()+'<p>All 13 lifts and 108 runs open</p>','America/Edmonton');
 assert.equal(lake.metrics.liftsTotal,13);assert.equal(p.parseLakeLouiseTerrain(louise(),'America/Edmonton').metrics.liftsTotal,undefined);
 const members=[{name:'Lake Louise',result:lake},{name:'Banff Sunshine',result:{terrainReportedAt:new Date(now).toISOString(),terrainTimestampKind:'checked',metrics:{runsOpen:103,runsTotal:139,liftsOpen:12,liftsTotal:12}}},{name:'Mount Norquay',result:n}];
 const combined=p.parseSkiBig3Terrain(members,now);assert.equal(combined.metrics.liftsTotal,31);assert.equal(combined.metrics.liftsOpen,30);
});

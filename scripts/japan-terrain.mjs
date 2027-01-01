// Official winter operation reports. Only current, explicitly operating states count.
import { htmlText, visibleHtml } from './resort-parsers.mjs';
import { zonedTimestamp } from './source-time.mjs';
import { isFresh, REPORT_MAX_AGE_MS } from '../js/condition-data.js';

const fail = message => { throw new Error(message); };
const txt = value => htmlText(value ?? '').replace(/&amp;/g, '&').trim();
const localTime = value => zonedTimestamp(value.replaceAll('/', '-').replace('T', ' '), 'Asia/Tokyo');
const oldest = stamps => [...stamps].sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
const dated = (metrics, at, issues = []) => ({
  snowStatus: 'unverified', terrainReportedAt: at, terrainTimestampKind: 'reported', metrics, issues
});
function requireFresh(at, now, label) {
  if (!isFresh(at, REPORT_MAX_AGE_MS, now)) fail(label + ' has no current dated report.');
  return at;
}

export function japanStatus(value) {
  const s = String(value ?? '').trim().normalize('NFKC').toUpperCase();
  if (['OPEN','OPERATING','OPERATING SLOWED','OPERATING SLOWLY','RUNNING','オープン','運転中','運行中','減速運転'].includes(s)) return 'open';
  if (['CLOSED','CLOSE','SUSPENDED / CLOSED','運休/本日営業終了','運休/閉鎖中','運休','クローズ','本日営業終了','シーズン終了','SEASON ENDS'].includes(s)) return 'closed';
  if (['HOLD','STAND BY','STANDBY','STANDBY OPERATION','OPERATION TEMPORARILY SUSPENDED','TEMPORARILY SUSPENDED','待機調査中','待機調整中','一部規制あり','PARTLY RESTRICTED','SERVICE SUSPENDED'].includes(s)) return 'restricted';
  if (['PLANNED','PREPARING','運行待ち','準備中'].includes(s)) return 'planned';
  return 'unknown';
}
function state(value) {
  const s = japanStatus(value);
  if (s === 'unknown') fail('Unknown Japanese operation status: ' + String(value));
  return s;
}

// Official report lists individual sections; collapse only the explicitly named sections
// of a single run. Cross-check the resulting 37 named runs and all 18 lifts against
// the resort's published winter map. Omit separately reported parks, parking and hiking.
const RUSUTSU_GROUPS = {
  west: 'wm-fm wm-wl wm-bu+wm-bl wm-ev wm-el wm-n wm-tg wm-rbu+wm-rbm+wm-rbl wm-dm wm-su+wm-sl wm-gu+wm-gl',
  east: 'em-ev em-et em-fb em-etu+em-etl em-se em-aa em-ab em-j',
  isola: 'mi-fu+mi-fm+mi-fl mi-igu+mi-igm+mi-igl mi-ia mi-ib mi-ic mi-id mi-idb mi-isb mi-igb mi-sbau+mi-sbal mi-sbbu+mi-sbbm+mi-sbbl mi-r1 mi-hc mi-hs mi-hv mi-hra mi-hrb mi-ht'
};
const RUSUTSU_LIFTS = 'wg w1q w2q wtp eg1 eg2 eq e1p e2p tp ig a1p a2p i1q i2q i3q i4qq i5p'.split(' ');
function exactRows(rows, ids, label) {
  if (!Array.isArray(rows) || rows.length !== ids.length || new Set(rows.map(r=>r?.k)).size !== ids.length ||
      ids.some(k=>!rows.some(r=>r?.k===k)) || rows.some(r=>!r.nm)) fail(label+' inventory incomplete or changed.');
  return new Map(rows.map(r=>[r.k, state(r.stat)]));
}
export function parseRusutsuTerrain(payload, now = Date.now()) {
  const raw = String(payload?.other?.update ?? '');
  if (!/^\d{10}$/.test(raw)) fail('Rusutsu terrain update time missing.');
  const at = requireFresh(new Date(Number(raw)*1000).toISOString(), now, 'Rusutsu');
  let runsOpen=0, runsTotal=0;
  for (const [area, groupString] of Object.entries(RUSUTSU_GROUPS)) {
    const groups=groupString.split(' ').map(g=>g.split('+'));
    const rows=exactRows(payload?.trail?.[area],groups.flat(), 'Rusutsu '+area);
    runsTotal += groups.length;
    // A partially restricted or closed segment does not qualify the whole run as open.
    runsOpen += groups.filter(ids=>ids.every(id=>rows.get(id)==='open')).length;
  }
  const liftStates=exactRows(payload?.lift,RUSUTSU_LIFTS,'Rusutsu lifts');
  return dated({runsOpen,runsTotal,liftsOpen:[...liftStates.values()].filter(s=>s==='open').length,liftsTotal:liftStates.size},at,
    ['Rusutsu: all 37 named alpine runs across West, East and Isola. Split sections count once and only fully open runs qualify. Separate parks excluded; grooming not verified.']);
}

export const HAKUBA_MEMBERS=['jiigatake','kashimayari','sanosaka','goryu','hakuba47','happo','iwatake','tsugaike','norikura','cortina'];
function tableRows(table) {
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
    [...m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c=>txt(c[1]))).filter(row=>row.length);
}
const HAKUBA_ROW_COUNTS={jiigatake:6,kashimayari:5,sanosaka:4,goryu:14,hakuba47:5,happo:20,iwatake:10,tsugaike:17,norikura:9,cortina:6};
export function parseHakubaMember(html, name, now=Date.now()) {
  const p=visibleHtml(html);
  const clock=txt(p.match(/<p\b[^>]*id=["']y-updateDateLift-\d+["'][^>]*>([\s\S]*?)<\/p>/i)?.[1])
    .match(/^(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}) Update$/i);
  const at=requireFresh(clock?localTime(clock[1]):null,now,'Hakuba '+name);
  const table=p.match(/<table\b[^>]*id=["']y-lift-table["'][^>]*>([\s\S]*?)<\/table>/i)?.[1];
  if(!table||!/current status/i.test(txt(table)))fail('Hakuba '+name+' lift table missing.');
  const rows=tableRows(table), seen=new Map();
  if(rows.length!==HAKUBA_ROW_COUNTS[name])fail('Hakuba '+name+' lift inventory incomplete or changed.');
  for (const row of rows) {
    if(row.length!==3)fail('Invalid Hakuba lift row.');
    const [label,status,remark]=row, s=state(status);
    if(!label) { if(s==='closed' && !remark)continue; fail('Unnamed active Hakuba lift.'); }
    // Do not count duplicate time-of-day services, a gondola's partial segment,
    // or sightseeing-only facilities as distinct ski lifts. Grouped operator rows
    // count once, so this is the number of reported operating lift services.
    if(/(?:Sunrise Ski|Night Ski|Sta\.Shirakaba-Sta\.Tsuga-no-mori|Snow escalator|TOROIKA)/i.test(label)
        || /sightseeing only/i.test(remark)) continue;
    if(seen.has(label)) fail('Duplicate Hakuba lift service.');
    seen.set(label,s);
  }
  if(!seen.size)fail('Hakuba ski lift services missing.');
  return {name,terrainReportedAt:at,liftsOpen:[...seen.values()].filter(s=>s==='open').length,liftsTotal:seen.size};
}
export function parseHakubaTerrain(members, now=Date.now()) {
  if(!Array.isArray(members)||members.length!==HAKUBA_MEMBERS.length||
      new Set(members.map(x=>x.name)).size!==HAKUBA_MEMBERS.length||
      HAKUBA_MEMBERS.some(name=>!members.some(x=>x.name===name)))fail('Hakuba ten-resort report incomplete.');
  const rows=members.map(({name,html})=>parseHakubaMember(html,name,now));
  return {...dated({liftsOpen:rows.reduce((sum,r)=>sum+r.liftsOpen,0),liftsTotal:rows.reduce((sum,r)=>sum+r.liftsTotal,0)},oldest(rows.map(r=>r.terrainReportedAt)),
    ['Hakuba Valley: all 10 resort lift-service reports; grouped operator services count once, night/sunrise duplicates and sightseeing-only lifts excluded. Run counts not published on the valley report.']),componentReports:rows};
}

// Grand Hirafu's official winter operations page renders all four Niseko United
// member lift tables server-side. The weather clock is only a same-day freshness
// corroboration, not a terrain timestamp; use a checked snapshot for lift status.
const NISEKO_GROUPS={'GRAND HIRAFU':9,HANAZONO:4,'NISEKO VILLAGE':8,ANNUPURI:6};
export function parseNisekoTerrain(html, now=Date.now()) {
  const p=visibleHtml(html);
  const m=p.match(/<time\b[^>]*datetime=["'](\d{4}-\d{2}-\d{2}T\d{2}:\d{2})["'][^>]*data-snow-datetime/i);
  requireFresh(m?localTime(m[1]):null,now,'Niseko winter operations page');
  if(!/コース・オープンクローズ情報/.test(p))fail('Niseko winter course section missing.');
  const blocks=[...p.matchAll(/<h4\b[^>]*class=["']p-status__status__united-ttl["'][^>]*>([\s\S]*?)<\/h4>\s*<ul\b[^>]*class=["']p-status__lifts["'][^>]*>([\s\S]*?)<\/ul>/gi)];
  const members=new Map();
  for(const [,heading,body] of blocks) {
    const name=txt(heading);
    if(!Object.hasOwn(NISEKO_GROUPS,name)||members.has(name))fail('Niseko unexpected or duplicate member.');
    const rows=[...body.matchAll(/<li\b[^>]*class=["']p-status__lift["'][^>]*>([\s\S]*?)<\/li>/gi)];
    if(rows.length!==NISEKO_GROUPS[name])fail('Niseko '+name+' lift roster incomplete or changed.');
    const seen=new Map();
    for(const [,row] of rows) {
      const label=txt(row.match(/<p\b[^>]*class=["']p-status__lift-name["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]);
      const value=txt(row.match(/<span\b[^>]*class=["']p-status__lift-status["'][^>]*>([\s\S]*?)<\/span>\s*<\/span>/i)?.[1]);
      if(!label||seen.has(label))fail('Niseko missing/duplicate lift name.');
      seen.set(label,state(value));
    }
    members.set(name,{name,liftsOpen:[...seen.values()].filter(s=>s==='open').length,liftsTotal:seen.size});
  }
  if(members.size!==4)fail('Niseko four-area lift roster incomplete.');
  const rows=[...members.values()];
  const at=new Date(now).toISOString();
  return {...dated({liftsOpen:rows.reduce((sum,r)=>sum+r.liftsOpen,0),liftsTotal:rows.reduce((sum,r)=>sum+r.liftsTotal,0)},at,
    ['Niseko United: all four member lift-service tables, grouped operator services count once. Slowed operation counts as operating; waiting and suspended do not. A complete current course inventory for all four is not verified.']),
    terrainTimestampKind:'checked',componentReports:rows.map(r=>({...r,terrainReportedAt:at}))};
}

// Lotte's live public Course and Gondola & Lift tabs use separate read-only
// API lists. The separate freeriding-zone list is not part of the 14 named courses.
const ARAI_COURSES=['Be Free(ON PISTE)','Encore(ON PISTE)','Legendary(OFF PISTE)','Bear Valley(ON PISTE)','Myoko Long Run(ON PISTE)','Exciter(OFF PISTE)','Mamushigaeshi(OFF PISTE)','Tategami(ON PISTE)','Roppongi Road(ON PISTE)','Discovery(OFF PISTE)','Umanose(ON PISTE)','Sunrise(ON PISTE)','Village Road(ON PISTE)','Pony(ON PISTE)'];
const ARAI_LIFTS=['Zendana Lift','Kokenashi Lift','Arai Gondola','Sanroku 1st lift','Sanroku 2nd lift'];
function araiRows(payload,names,nameField,statusField,codePrefix,now) {
  const rows=payload?.data;
  if(payload?.code!=='0000'||!Array.isArray(rows)||rows.length!==names.length||
      new Set(rows.map(r=>r?.[nameField])).size!==names.length||
      names.some(n=>!rows.some(r=>r?.[nameField]===n)))fail('Arai '+nameField+' inventory incomplete or changed.');
  const at=[], states=[];
  for(const row of rows) {
    if(row.araiPublStCd!=='LH069002')fail('Arai operation row not publicly published.');
    const status=String(row[statusField]??'');
    if(!['001','002','003','004','006'].some(code=>status===codePrefix+code))fail('Arai unknown operation status.');
    states.push(status===codePrefix+'001');
    at.push(requireFresh(localTime(String(row.updtTimeVl??'')),now,'Arai '+nameField));
  }
  return {open:states.filter(Boolean).length,at:oldest(at)};
}
export function parseAraiTerrain(courses,lifts,now=Date.now()) {
  const courseRows=araiRows(courses,ARAI_COURSES,'cmnCdNm','skiCorsSnwsStCd','LH172',now);
  const liftRows=araiRows(lifts,ARAI_LIFTS,'gndlNm','gndlStCd','LH065',now);
  return dated({runsOpen:courseRows.open,runsTotal:ARAI_COURSES.length,liftsOpen:liftRows.open,liftsTotal:ARAI_LIFTS.length},oldest([courseRows.at,liftRows.at]),
    ['Lotte Arai: 14 designated ski courses (including named off-piste courses in the official Course list), not separate freeriding zones. Only fully skiable courses counted open; both dated course and lift reports required.']);
}

// Niseko United's public website uses Yukiyama's numeric resort IDs for its
// own live status widget. Source state-change timestamps may be old for
// unchanged facilities: require a current daily public weather update and
// at least one recent lift-state change in every member resort, not a new
// retrieval clock standing alone. Only explicitly operating in today's
// published time window qualifies; the schedule cannot turn a hold into open.
export const NISEKO_FEEDS={
 '393':[1315,1316,1317,1318,1319,1320],
 '394':[1321,1322,1323,1324,1325,1326,1327,1328],
 '390':[250,257,248,251,252,255,256,258,259],
 '379':[2767,1312,1313,1314]
};
export function parseNisekoFeed(members,now=Date.now()){
 if(!Array.isArray(members)||members.length!==4||new Set(members.map(x=>x.id)).size!==4)fail('Niseko provider four-member roster incomplete.');
 const local=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(now));
 const minutes=value=>{const m=String(value??'').match(/^(\d{1,2}):(\d{2})$/);return m&&Number(m[1])<24&&Number(m[2])<60?Number(m[1])*60+Number(m[2]):null;};
 const at=minutes(local);if(at===null)fail('Niseko local clock unavailable.');
 const states=new Set(['OPERATING','OPERATION_SLOWED','STANDBY','OPERATION_TEMPORARILY_SUSPENDED','SUSPENDED','TODAY_CLOSED']);
 const componentReports=[];
 for(const {id,lifts,weather} of members){
  const ids=NISEKO_FEEDS[id],rows=lifts?.results,w=weather?.results;
  if(!ids||!Array.isArray(rows)||rows.length!==ids.length||new Set(rows.map(r=>r.id)).size!==ids.length||ids.some(i=>!rows.some(r=>r.id===i)))fail('Niseko provider lift roster incomplete.');
  if(!Array.isArray(w)||w.length<2||w.some(r=>!isFresh(r.updateDate,REPORT_MAX_AGE_MS,now)))fail('Niseko provider daily winter report missing/stale.');
  if(!rows.some(r=>isFresh(r.updateDate,7*REPORT_MAX_AGE_MS,now)))fail('Niseko provider lacks recent independent lift-state evidence.');
  let open=0;
  for(const r of rows){
   if(!r.name||!states.has(r.status)||!Number.isFinite(Date.parse(r.updateDate))||Date.parse(r.updateDate)>now+5*60000)fail('Niseko provider unknown lift state.');
   if(!['OPERATING','OPERATION_SLOWED'].includes(r.status))continue;
   const from=minutes(r.start_time),to=minutes(r.end_time);
   if(from===null||to===null||from===to)fail('Niseko operating lift has invalid published operating times.');
   if(from<to?at>=from&&at<to:at>=from||at<to)open++;
  }
  componentReports.push({name:id,liftsOpen:open,liftsTotal:rows.length,terrainReportedAt:new Date(now).toISOString()});
 }
 return {...dated({liftsOpen:componentReports.reduce((n,r)=>n+r.liftsOpen,0),liftsTotal:componentReports.reduce((n,r)=>n+r.liftsTotal,0)},new Date(now).toISOString(),
 ['Niseko United official widget provider: all four complete daily reports and exact lift IDs; actual operating/slow states constrained to the published operating times. No run counts inferred.']),
 terrainTimestampKind:'checked',componentReports};
}

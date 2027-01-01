// Official operator and national-tourism activity reports. Never convert km or forecast states into run counts.
import { visibleHtml,htmlText } from './resort-parsers.mjs';
import { zonedTimestamp } from './source-time.mjs';
import { isFresh,REPORT_MAX_AGE_MS } from '../js/condition-data.js';
const fail=m=>{throw new Error(m)};
const text=s=>htmlText(s??'').replace(/&amp;/g,'&').replace(/&#(?:0?39|8217);|&apos;/g,"'").trim();
const zone='Europe/Paris';
const pad=n=>String(n).padStart(2,'0');
const date=(y,m,d,h,min,sec=0)=>zonedTimestamp(`${y}-${pad(m)}-${pad(d)} ${pad(h)}:${pad(min)}:${pad(sec)}`,zone);
const checked=(metrics,now,note)=>({snowStatus:'unverified',terrainReportedAt:new Date(now).toISOString(),terrainTimestampKind:'checked',metrics,issues:[note]});
function dated(metrics,at,now,note){if(!isFresh(at,REPORT_MAX_AGE_MS,now))fail('European operations report stale or undated.');return {...checked(metrics,now,note),terrainReportedAt:at,terrainTimestampKind:'reported'};}
function pair(a,b,decimal=false){const n=Number(a),d=Number(b);if(a==null||b==null||!Number.isFinite(n)||!Number.isFinite(d)||n<0||d<=0||n>d||(!decimal&&(!Number.isInteger(n)||!Number.isInteger(d))))fail('Inconsistent European operation counts.');return [n,d];}
function euTime(s){const m=String(s).match(/(\d{2})\.(\d{2})\.(\d{4})[,]?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);return m?date(m[3],m[2],m[1],m[4],m[5],m[6]||0):null;}
const sum=(list,key)=>list.reduce((a,b)=>a+b[key],0);
const oldest=dates=>[...dates].sort((a,b)=>Date.parse(a)-Date.parse(b))[0];

export function euroStatus(status){const s=String(status??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replaceAll('_',' ');
 if(['open','opened','ouvert','ouverte','offen','aperto','aperta'].includes(s))return 'open';
 if(['closed','close','closed (off season)','ferme','fermee','out of service','out period','out of period','geschlossen','chiuso','chiusa','end of season','closed due tu atmosphere','closed due to atmosphere','closed danger of wind/colde','closed danger of wind/cold','closed due to wind','closed due to strong winds','closed due to wind/cold'].includes(s))return 'closed';
 if(['forecast','coming soon','in preparation','prevision','scheduled','planned','delayed','on hold','hold','in preparazione','in vorbereitung','partly open','limited operation possible'].includes(s))return 'pending';
 return null;
}
function status(s){const result=euroStatus(s);if(!result)fail('Unknown European operation status: '+s);return result;}

export function parseSwissSnow(html,expected,now=Date.now()){
 const t=text(html);
 if(!t.includes('Snow report '+expected)||!/Winter sports report/i.test(t))fail('Swiss Tourism destination report missing.');
 const km=t.match(/Pistes open \(open today\/total\)\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*km/i);
 const l=t.match(/\bLifts open\s*(\d+)\s*\/\s*(\d+)\b/i);
 if(!km||!l)fail('Swiss alpine piste kilometre/lift summary missing.');
 const [pisteKmOpen,pisteKmTotal]=pair(km[1],km[2],true),[liftsOpen,liftsTotal]=pair(l[1],l[2]);
 const at=euTime(t.match(/Last update:\s*([^]*?\d{2}:\d{2})/i)?.[1]);
 return dated({pisteKmOpen,pisteKmTotal,liftsOpen,liftsTotal},at,now,'Switzerland Tourism local-partner winter report: alpine piste kilometres, separately reported lift count, not run counts. '+expected+' as named by source.'+(expected.startsWith('Zermatt')?' International piste network kilometres; the reported lift denominator is the local Zermatt lift inventory, not all Italian lifts.':''));
}
export function parseKitz(html,now=Date.now()){
 const p=visibleHtml(html),i=p.indexOf('data-region="kitzski"');if(i<0)fail('KitzSki official tourism report missing.');
 const b=p.slice(i,i+9000);if(!b.includes('data-season="winter"')||!b.includes('Data provision by'))fail('KitzSki winter report missing.');
 const l=b.match(/<li class="lifts" data-count="(\d+)" data-open="(\d+)"/i),r=b.match(/<li class="slopes" data-count="(\d+)" data-open="(\d+)"/i);
 if(!l||!r)fail('KitzSki counts unavailable.');
 const [runsOpen,runsTotal]=pair(r[2],r[1]),[liftsOpen,liftsTotal]=pair(l[2],l[1]);
 const at=euTime(text(b).match(/Last updated at\s*([^]*?\d{2}:\d{2}:\d{2})/i)?.[1]);
 return dated({runsOpen,runsTotal,liftsOpen,liftsTotal},at,now,'Kitzbühel-Kirchberg KitzSki winter data provided by KitzSki via Brixental tourism, not adjacent SkiWelt.');
}
const FRENCH_MONTHS=['janvier','fevrier','mars','avril','mai','juin','juillet','aout','septembre','octobre','novembre','decembre'];
function frTime(s){const m=String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').match(/(\d{1,2}) ([a-z]+) (\d{4})\s*-\s*(\d{1,2})h(\d{2})/i);const mn=m?FRENCH_MONTHS.indexOf(m[2].toLowerCase())+1:0;return mn?date(m[3],mn,m[1],m[4],m[5]):null;}
const TIGNES=['GRANDE MOTTE','TOVIERE','PALET','AIGUILLE PERCEE'];
const VALDISERE=['BELLEVARDE','FORNET/ISERAN','PISAILLAS','SOLAISE'];
export function parseTignesVal(payload,destination,now=Date.now()){
 if(!payload?.success||typeof payload.data?.details!=='string')fail('Official Tignes/Val d’Isère widget missing.');
 const expected=destination==='tignes'?TIGNES:VALDISERE;
 const p=visibleHtml(payload.data.details),seen=new Map(),times=[];
 for(const block of p.split('<div class="secteur-pistes__row">').slice(1)){
  const name=text(block.match(/<h3>([\s\S]*?)<\/h3>/i)?.[1]);
  if(!expected.includes(name))continue;
  if(seen.has(name))fail('Duplicate Tignes/Val d’Isère sector.');
  let r={runsOpen:0,runsTotal:0,liftsOpen:0,liftsTotal:0};let sections=0;
  for(const group of block.split('<div class="datas__titre">').slice(1)){
   const title=text(group.split('</div>')[0]);
   const kind=/remontées mécaniques/i.test(title)?'lift':/pistes/i.test(title)?'run':null;
   if(!kind)continue;
   const header=title.match(/(\d+)\s*\/\s*(\d+)/);
   if(!header)fail('Tignes sector denominator missing.');
   const items=group.split('<div class="datas__detail">').slice(1);
   const names=new Set();let valid=0,open=0;
   for(const item of items){
    const n=text(item.match(/<span class="datas__detail-name">([\s\S]*?)<\/div>/i)?.[1]).split(/Fermé|Ouvert|Prévision|En préparation/i)[0].trim();
    const match=item.match(/<span class="datas__detail-status [^"]+">([^<]+)<\/span>/i);
    if(!match||!n||names.has(n))fail('Duplicate/invalid Tignes facility.');
    names.add(n);
    if(kind==='run'&&!/Ski Alpin/i.test(n))continue;
    valid++;if(status(text(match[1]))==='open')open++;
   }
   // Count actual rows, not the provider aggregate, which may include Forecast.
   if(items.length!==Number(header[2])||!valid)fail(name+' Tignes/Val d’Isère roster incomplete.');
   const clock=frTime(text(group.match(/<div class="datas__maj">([\s\S]*?)<\/div>/i)?.[1]));
   if(!clock)fail('Tignes/Val d’Isère part missing report clock.');
   times.push(clock);sections++;
   if(kind==='run'){r.runsOpen+=open;r.runsTotal+=valid;}else {r.liftsOpen+=open;r.liftsTotal+=valid;}
  }
  if(sections!==2||!r.runsTotal||!r.liftsTotal)fail('Tignes/Val d’Isère sector incomplete.');
  seen.set(name,r);
 }
 if(seen.size!==expected.length)fail('Tignes/Val d’Isère four-sector report incomplete.');
 const rows=[...seen.values()];
 return dated(Object.fromEntries(['runsOpen','runsTotal','liftsOpen','liftsTotal'].map(k=>[k,sum(rows,k)])),oldest(times),now,'Actual current status from all four '+destination+' alpine sectors, excluding shared links, Nordic and pedestrian-only areas; forecasts not counted open.');
}
export function parseLesArcs(html,now=Date.now()){
 const t=text(html),m=t.match(/Openings\s+Open lifts\s+(\d+)\s*\/\s*(\d+)\s+Open pistes\s+(\d+)\s*\/\s*(\d+)\s+Fun areas/i);
 const clock=t.match(/Updated on (\d{2})\/(\d{2})\/(\d{2}) à (\d{1,2})h(\d{2})/i);
 if(!m||!clock||!/Les Arcs\s*\/\s*Peisey-Vallandry/i.test(t))fail('Les Arcs/Peisey-Vallandry current winter overview missing.');
 const [liftsOpen,liftsTotal]=pair(m[1],m[2]),[runsOpen,runsTotal]=pair(m[3],m[4]);
 return dated({runsOpen,runsTotal,liftsOpen,liftsTotal},date(2000+Number(clock[3]),clock[2],clock[1],clock[4],clock[5]),now,'Les Arcs/Peisey-Vallandry official piste summary.');
}
const PLAGNE_SECTORS=['498','500','3796','501','502','503','504'];
export function parseLaPlagne(stat,dyn,now=Date.now()){
 if(!Array.isArray(stat?.poi)||!Array.isArray(dyn?.poi)||!Array.isArray(stat.sectors))fail('La Plagne feed schema unavailable.');
 const rs=new Set(),ls=new Set();let runsOpen=0,liftsOpen=0;
 for(const id of PLAGNE_SECTORS){
  const a=stat.poi.filter(x=>x.id===id),b=dyn.poi.filter(x=>x.id===id);
  if(a.length!==1||b.length!==1||!stat.sectors.includes(id))fail('La Plagne sector missing/duplicate.');
  for(const kind of ['trails','lifts']){
   if(!Array.isArray(a[0][kind])||!Array.isArray(b[0][kind])||a[0][kind].length!==b[0][kind].length||new Set(b[0][kind].map(x=>x.id)).size!==b[0][kind].length)fail('La Plagne facility roster incomplete.');
   for(const x of a[0][kind]){
    const y=b[0][kind].find(v=>v.id===x.id);
    if(!x.id||!x.name||!y)fail('La Plagne static/dynamic mismatch.');
    const state=status(y.openingStatus);
    if(kind==='trails'){
     if(x.trailType!=='DOWNHILL_SKIING'||!['GREEN','BLUE','RED','BLACK'].includes(x.trailLevel))continue;
     if(rs.has(x.id))fail('La Plagne duplicate alpine run ID.');rs.add(x.id);runsOpen+=+(state==='open');
    } else {if(ls.has(x.id))fail('La Plagne duplicate lift ID.');ls.add(x.id);liftsOpen+=+(state==='open');}
   }
  }
 }
 if(!rs.size||!ls.size)fail('No La Plagne winter inventory.');
 return checked({runsOpen,runsTotal:rs.size,liftsOpen,liftsTotal:ls.size},now,'La Plagne seven official alpine sectors; complete matched static/dynamic IDs.');
}
export function parseParadiski(arcs,plagne,now=Date.now()){
 if(![arcs,plagne].every(r=>r?.metrics&&isFresh(r.terrainReportedAt,r.terrainTimestampKind==='checked'?8*3600000:REPORT_MAX_AGE_MS,now)))fail('Paradiski member report incomplete.');
 // The two published member piste inventories are independent; shared cable car may occur in both,
 // so no combined lift count until operator IDs reconcile across feeds.
 if(!isFresh(oldest([arcs.terrainReportedAt,plagne.terrainReportedAt]),8*3600000,now))fail('Paradiski oldest member report exceeds checked snapshot window.');
 return {...dated({runsOpen:arcs.metrics.runsOpen+plagne.metrics.runsOpen,runsTotal:arcs.metrics.runsTotal+plagne.metrics.runsTotal},oldest([arcs.terrainReportedAt,plagne.terrainReportedAt]),now,'Both Les Arcs/Peisey-Vallandry and La Plagne official alpine inventories combined; cross-network Vanoise Express lift overlap not reconciled, so total lifts withheld.'),terrainTimestampKind:arcs.terrainTimestampKind==='checked'||plagne.terrainTimestampKind==='checked'?'checked':'reported',componentReports:[{name:'Les Arcs/Peisey-Vallandry',...arcs},{name:'La Plagne',...plagne}]};
}

export function parseThreeVallees(html,now=Date.now()){
 const p=visibleHtml(html);
 if(!/3 Vallées(?:&#039;|&#39;|') openings live/i.test(p))fail('Three Valleys live report missing.');
 const groups=[];
 for(const m of p.matchAll(/>\s*(Alpine ski slopes|Lifts)\s*</gi)){
  // Only the detailed report accordions: the summary's figures count forecast states.
  if(!p.slice(m.index,m.index+500).includes('prl__state-table-action-label'))continue;
  const start=p.indexOf('<div class="prl__state-track">',m.index);
  if(start<0)fail('Three Valleys detailed status rows missing.');
  const end=p.indexOf('<button',start),b=p.slice(start,end<0?undefined:end);
  const h=text(p.slice(m.index,start)).match(/(\d+)\s*\/\s*(\d+)/);
  if(!h)fail('Three Valleys detailed denominator missing.');
  const count=Number(h[2]),states=[...b.matchAll(/<span class="tag tag--[^"]+">(Opened|Forecast|Closed(?: \(off season\))?)<\/span>/gi)].map(x=>status(x[1]));
  if(states.length!==count||!count||b.split('prl__state-track-item').length-1!==count)fail('Three Valleys detailed roster incomplete.');
  groups.push({kind:m[1].toLowerCase(),open:states.filter(x=>x==='open').length,total:count,pending:states.filter(x=>x==='pending').length});
 }
 const runs=groups.filter(x=>x.kind==='alpine ski slopes'),lifts=groups.filter(x=>x.kind==='lifts');
 if(runs.length!==4||lifts.length!==4)fail('Three Valleys four-region alpine detail report incomplete.');
 const summary=text(p.match(/<div class="prl__resume">([\s\S]*?)<\/ul>/i)?.[1]||'');
 const globalRuns=summary.match(/Slopes\s+(\d+)\s*\/\s*(\d+)/i),globalLifts=summary.match(/Lifts\s+(\d+)\s*\/\s*(\d+)/i);
 if(!globalLifts||Number(globalLifts[2])!==sum(lifts,'total'))fail('Three Valleys network lift denominator cannot be reconciled.');
 const metrics={liftsOpen:sum(lifts,'open'),liftsTotal:sum(lifts,'total')};
 // The network headline sometimes counts forecast openings, and the detailed
 // inventory contains differently scoped rows. Publish a run count only after
 // the forecasts resolve and the aggregate open numerator reconciles.
 if(globalRuns&&sum(runs,'pending')===0&&Number(globalRuns[1])===sum(runs,'open')){
   const [runsOpen,runsTotal]=pair(globalRuns[1],globalRuns[2]);Object.assign(metrics,{runsOpen,runsTotal});
 }
 return checked(metrics,now,'Four official regional operations tables; forecast lifts not counted open. Network run count withheld when forecast-inclusive aggregate cannot be reconciled to actual open rows.');
}

export function parseVerbier(html,now=Date.now()){
 const p=visibleHtml(html);
 const headings=[...p.matchAll(/<h2\b[^>]*>\s*((?:Slopes|Lifts) in\s+[^<]+)<\/h2>/gi)];
 const expected=['Verbier','La Tzoumaz','Bruson','4 Vallées'],seen=new Set(),dates=[];
 const metrics={runsOpen:0,runsTotal:0,liftsOpen:0,liftsTotal:0};
 for(let i=0;i<headings.length;i++){
  const m=headings[i],h=text(m[1]),kind=h.startsWith('Lifts')?'lifts':'runs',area=h.replace(/^(?:Lifts|Slopes) in\s+/,'');
  if(!expected.includes(area)||seen.has(h))fail('Verbier 4 Vallées roster unexpected.');seen.add(h);
  const b=p.slice(m.index+m[0].length,headings[i+1]?.index??p.length);
  const last=b.match(/Last status change\s+(\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2})/i);
  if(!last)fail('Verbier area update stamp missing.');
  dates.push(euTime(last[1]));
  const scope=b.slice(0,last.index);
  let count=0;const names=new Set();
  for(const [,row] of scope.matchAll(/<section class="facility-item[^>]*>([\s\S]*?)<\/section>/gi)){
   const name=text(row.match(/<h3 class="facility-item__title">([\s\S]*?)<\/h3>/i)?.[1]);
   const state=status(text(row.match(/<span class="facility-item__status-text">([\s\S]*?)<\/span>/i)?.[1]));
   const type=text(row.match(/<div class="h5 text-grey mb-0 facility-item__subtitle">([\s\S]*?)<\/div>/i)?.[1]);
   if(!name||!type)fail('Verbier facility missing name/type.');
   count++;
   if(kind==='runs'&&!/^(?:Blue|Red|Black|Blue\/Red|Red\/Black|Green)$/i.test(type))continue;
   const id=name+'|'+type;
   if(names.has(id))fail('Verbier duplicate facility.');names.add(id);
   metrics[kind+'Total']++;metrics[kind+'Open']+=+(state==='open');
  }
  if(count<3)fail('Verbier roster incomplete.');
 }
 if(seen.size!==8||dates.some(x=>!x))fail('Verbier full four-area lifts and slopes report incomplete.');
 return dated(metrics,oldest(dates),now,'All four official Verbier 4 Vallées lift and slope subreports. Excludes yellow itineraries and connection-only slopes; in preparation is not open.');
}

const CHAMONIX=['BREVENT','FLEGERE','DOMAINE DE BALME','LES HOUCHES','GRANDS MONTETS','LA VORMAINE','PLANARDS','POYA','LES CHOSALETS'];
const MEGEVE=['Megève - ROCHEBRUNE',"Megève - MONT D'ARBOIS"];
const LIFT_TYPES=new Set(['TRAM','GONDOLA','DETACHABLE_CHAIRLIFT','CHAIRLIFT','FUNICULAR','SURFACE_LIFT','MAGIC_CARPET','ROPE_TOW']);
function lumiplanDate(t){const m=t.match(/Last Update\s+(\d{2})\/(\d{2})\/(\d{4}) at (\d{1,2}):(\d{2})\s*(AM|PM)/i);if(!m)return null;const h=Number(m[4])%12+(m[6].toUpperCase()==='PM'?12:0);return date(m[3],m[2],m[1],h,m[5]);}
export function parseLumiplan(html,which,now=Date.now()){
 const p=visibleHtml(html),expected=which==='chamonix'?CHAMONIX:MEGEVE,seen=new Set();
 const metrics={runsOpen:0,runsTotal:0,liftsOpen:0,liftsTotal:0};
 for(const block of p.split('<div class="meteo_card"><div class="bloc_title">').slice(1)){
  const title=text(block.split('</div>')[0]).replace(/\s+/g,' ');
  if(!expected.includes(title))continue;
  if(seen.has(title))fail('Duplicate Lumiplan sector.');seen.add(title);
  const names=new Set();let runs=0,lifts=0;
  for(const r of block.split('<div class="POI_info">').slice(1)){
   const t=r.match(/image\/type\/([^".]+)\.svg/i)?.[1],n=text(r.match(/<span class="nom">([^<]+)/i)?.[1]);
   const k=/^DOWNHILL_SKIING_(?:GREEN|BLUE|RED|BLACK)$/.test(t||'')?'runs':LIFT_TYPES.has(t)?'lifts':null;
   if(!k)continue;
   const st=status(r.match(/image\/etats\/lp_runway_trail_([^".]+)\.svg/i)?.[1]);
   if(!n||names.has(k+'|'+n))fail('Duplicate/unnamed Lumiplan alpine facility.');names.add(k+'|'+n);
   metrics[k+'Total']++;metrics[k+'Open']+=+(st==='open');if(k==='runs')runs++;else lifts++;
  }
  if(!runs||!lifts)fail('Lumiplan sector roster incomplete: '+title);
 }
 if(seen.size!==expected.length)fail('Lumiplan named alpine sectors incomplete.');
 return dated(metrics,lumiplanDate(text(p)),now,which==='chamonix'?'Nine named Chamonix valley alpine areas; excludes Montenvers, Aiguille du Midi, non-alpine and sales facilities.':'Megève operator Rochebrune/Côte 2000 and Mont d’Arbois only; excludes other Évasion Mont-Blanc resorts and shared Jaillet/Portes du Mont-Blanc report.');
}

export function parseDiavolezza(html,now=Date.now()){
 const p=visibleHtml(html);
 // The operator's joint report lists Corvatsch separately, and numbered
 // Diavolezza (01–05) and Lagalb (21–25) runs in a shared table. Scope to Diavolezza.
 const expected=new Set(['01','2a','2b','03','04','05']);const seen=new Set();
 let runsOpen=0;
 const marker=p.indexOf('Diavolezza Gletscher');if(marker<0)fail('Diavolezza operator piste table missing.');
 // Use the exact containing table, not other areas reusing shallow course numbers.
 const start=p.lastIndexOf('<table',marker),end=p.indexOf('</table>',marker);
 if(start<0||end<0)fail('Diavolezza detailed table missing.');
 for(const [,row] of p.slice(start,end).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const id=text(row.match(/data-label="Nr\.">([^<]+)</i)?.[1]);
  if(!expected.has(id))continue;
  const st= status(text(row.match(/<span class="status">([\s\S]*?)<\/span>/i)?.[1]));
  if(seen.has(id))fail('Duplicate Diavolezza slope.');
  seen.add(id);runsOpen+=+(st==='open');
 }
 if(seen.size!==expected.size)fail('Diavolezza alpine roster incomplete.');
 // The transport roster mixes mountain access, carpet and Lagalb; use only
 // four named Diavolezza installations, never the joint resort's lift count.
 // Read complete status labels, not a prefix such as "Open" in "Open tomorrow".
 const liftNames=new Set(['Diavolezza LSB','Diavolezzafirn SSB 4','Zauberteppich Alp Bondo Magic Carpet','Ponylift Diavolezza Pony']);
 const lifts=new Map();let validLifts=true;
 for(const [,name,raw] of p.matchAll(/<p class="margin-bottom-none">((?:(?!<\/p>)[^])*)<\/p>\s*<\/div>\s*<div[^>]+>\s*<p class="status text-right medium-text-left">([^]*?)<\/p>/gi)){
  const n=text(name);if(!liftNames.has(n))continue;
  const state=euroStatus(text(raw));
  if(!state||lifts.has(n)){validLifts=false;continue;}
  lifts.set(n,state);
 }
 const metrics={runsOpen,runsTotal:expected.size};
 if(validLifts&&lifts.size===liftNames.size){metrics.liftsOpen=[...lifts.values()].filter(x=>x==='open').length;metrics.liftsTotal=liftNames.size;}
 return checked(metrics,now,'Diavolezza-only numbered alpine slopes, excludes separate Lagalb, touring routes, and night-training duplicate.');
}
export function parseLech(slopes,lifts,now=Date.now()){
 const count=(payload,type)=>{
  if(!payload?.success||typeof payload.html!=='string'||/>\s*show more\s*</i.test(payload.html))fail('Lech complete area table missing.');
  const rows=[...visibleHtml(payload.html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  let total=0,open=0;const names=new Set();
  for(const [,row] of rows){
   const find=field=>text(row.match(new RegExp('<td headers="liveInfoTable-'+field+'"[^>]*>([\\s\\S]*?)<\\/td>','i'))?.[1]);
   const name=find('name'),st=find('state'),kind=find('type');
   if(!name&&!st&&!kind)continue;
   const id=row.match(/focus=([A-Z]_\d+(?:_group)?)/i)?.[1];
   if(!name||!st||!kind||!id||names.has(id))fail('Lech row missing/duplicate.');
   names.add(id);
   if(type==='slopes'&&kind!=='slope')continue;
   total++;open+=+(status(st)==='open');
  }
  if(total<(type==='slopes'?20:10))fail('Lech area roster incomplete.');
  return [open,total];
 };
 const [runsOpen,runsTotal]=count(slopes,'slopes'),[liftsOpen,liftsTotal]=count(lifts,'lifts');
 return checked({runsOpen,runsTotal,liftsOpen,liftsTotal},now,'Official Ski Arlberg regionId=4 full Lech–Oberlech–Zürs tables; excludes other regions and ski routes.');
}
export function parseDolomiti(html,now=Date.now()){
 // The official full-network source presently denies normal automated access.
 // A future accessible report is accepted only with explicit full-network km.
 const t=text(html);
 const m=t.match(/Dolomiti Superski[\s\S]{0,300}?(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*km\s+of open slopes/i);
 if(!m)fail('Dolomiti full-network winter operations not verified.');
 const [pisteKmOpen,pisteKmTotal]=pair(m[1],m[2],true);
 return checked({pisteKmOpen,pisteKmTotal},now,'Dolomiti official full-network piste kilometres, not a subset of its twelve areas.');
}

// Val d’Isère destination site server-renders both Tignes and Val d’Isère
// separately. Same named alpine sectors as the official Tignes AJAX widget.
// Only actual ski-alpin icons qualify; fun, sledging and touring rows do not.
export function parseTignesValSSR(html,destination,now=Date.now()){
 const p=visibleHtml(html);
 if(!/Opening of slopes and lifts/i.test(text(p)))fail('Alternate Tignes/Val d’Isère actual status section missing.');
 const expected=destination==='tignes'?TIGNES:VALDISERE,seen=new Set();
 const metrics={runsOpen:0,runsTotal:0,liftsOpen:0,liftsTotal:0};
 const headings=[...p.matchAll(/<span class="sector-name">([^<]+)<\/span><div class="valnum pistes"><span class="val">(\d+)\/(\d+)<\/span>/gi)];
 for(const heading of headings){
  const name=text(heading[1]);if(!expected.includes(name))continue;
  if(seen.has(name))fail('Alternate Tignes/Val duplicate sector.');
  seen.add(name);
  const start=heading.index,end=p.indexOf('<span class="sector-name">',start+heading[0].length);
  const b=p.slice(start,end<0?undefined:end),l=b.match(/<div class="valnum remontees"><span class="val">(\d+)\/(\d+)<\/span>/i);
  const lists=[...b.matchAll(/<ul class="sector-content list-unstyled">([\s\S]*?)<\/ul>/gi)];
  if(lists.length<2||!l)fail('Alternate Tignes/Val sector table incomplete.');
  for(const [i,group] of lists.slice(0,2).entries()){
   const rows=[...group[1].matchAll(/<li class="item"[^>]*>([\s\S]*?)<\/li>/gi)];
   const names=new Set();let count=0;
   for(const [,row] of rows){
    if(i===0&&!/wicon-009-station-ski-alpin/.test(row))continue;
    const n=text(row.match(/<span class="title">([\s\S]*?)<\/span>/i)?.[1]);
    const st=status(text(row.match(/<span class="status [^"]+">([^<]+)<\/span>/i)?.[1]));
    if(!n||names.has(n))fail('Alternate Tignes/Val row missing or duplicate.');
    names.add(n);count++;
    const prefix=i===0?'runs':'lifts';metrics[prefix+'Total']++;metrics[prefix+'Open']+=+(st==='open');
   }
   const denominator=Number(i===0?heading[3]:l[2]);
   if(i===0?(rows.length<denominator||count<denominator-4||count>denominator):(count!==denominator))fail('Alternate Tignes/Val detailed inventory does not reconcile.');
  }
 }
 if(seen.size!==4)fail('Alternate Tignes/Val complete four-sector report unavailable.');
 return checked(metrics,now,'Official Val d’Isère destination server-rendered live-status page, all four scoped alpine sectors. Counts actual opened ski-alpin rows only; coming soon excluded.');
}
export function parseKitzAlternate(html,now=Date.now()){
 const p=visibleHtml(html),t=text(p);
 if(!/KitzSki ski area/i.test(t))fail('Kitzbühel tourism operator scope missing.');
 const m=text(p.match(/<div class="openlifts-description ps-1">([\s\S]*?)<\/div>/i)?.[1]).match(/^(\d+)\s*\/\s*(\d+)\s+now open$/i);
 if(!m)fail('Kitzbühel tourism live lift summary missing.');
 const [liftsOpen,liftsTotal]=pair(m[1],m[2]);
 return checked({liftsOpen,liftsTotal},now,'Official Kitzbühel tourism live lift summary; individual piste count not verified in alternate source.');
}

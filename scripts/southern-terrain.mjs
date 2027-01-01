// Operator-specific observations; do not treat summer chairlifts or MTB trails as skiing.
import { htmlText, visibleHtml } from './resort-parsers.mjs';
import { zonedTimestamp } from './source-time.mjs';
import { isFresh, REPORT_MAX_AGE_MS } from '../js/condition-data.js';

const months = 'january february march april may june july august september october november december'.split(' ');
const pad = n => String(n).padStart(2,'0');
const text = html => htmlText(html).replace(/&amp;/g,'&').replace(/&#39;|&#8217;|&rsquo;/g,"'");
const localParts = (now, zone) => Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));
function localDate(now,zone) { const p=localParts(now,zone);return p.year+'-'+p.month+'-'+p.day; }
function wall(year,month,day,hour,minute,meridiem,zone) {
  let h=Number(hour);if(meridiem){if(h<1||h>12)return null;h=h%12+(meridiem.toLowerCase()==='pm'?12:0);}
  return zonedTimestamp(year+'-'+pad(month)+'-'+pad(day)+' '+pad(h)+':'+pad(minute),zone);
}
function monthNo(m){return months.findIndex(x=>x.startsWith(m.toLowerCase()))+1;}
function datedWords(s,zone,now) {
  // Australian operator reports omit the year; resolve only a recent local wall clock.
  const m=s.match(/\b(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?\s+)?(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?,?\s+(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
  if(!m||!monthNo(m[3]))return null;
  const y=Number(localParts(now,zone).year);
  for(const yr of m[4]?[+m[4]]:[y,y-1,y+1]){
    const stamp=wall(yr,monthNo(m[3]),m[2],m[5],m[6],m[7],zone);
    if(stamp&&isFresh(stamp,REPORT_MAX_AGE_MS,now)&&(!m[1]||new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short'}).format(new Date(stamp)).toLowerCase()===m[1].toLowerCase()))return stamp;
  }
  return null;
}
function numericStamp(s,zone,now) {
  const m=s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\s+(\d{1,2}):(\d{2})\s*(am|pm|hrs)?\b/i);
  if(!m)return null;
  const year=m[3].length===2?2000+Number(m[3]):Number(m[3]);
  const stamp=wall(year,m[2],m[1],m[4],m[5],/^[ap]m$/i.test(m[6]||'')?m[6]:null,zone);
  return isFresh(stamp,REPORT_MAX_AGE_MS,now)?stamp:null;
}
function requireTime(stamp){if(!stamp)throw new Error('Southern winter operations report is stale or lacks a verified local timestamp.');return stamp;}
function season(reason){return {terrainStatus:'seasonally-unavailable',snowStatus:'unavailable',metrics:{},issues:[reason+'; winter ski operations are out of season. No run or lift count inferred.']};}
function observed(metrics,stamp,kind='reported',issues=[]){return {terrainStatus:'ready',snowStatus:'unavailable',metrics,terrainReportedAt:stamp,terrainTimestampKind:kind,issues};}
function inSeasonGap(now,zone){const month=Number(localParts(now,zone).month);return month>=11||month<=4;}
function nextWinterYear(now,zone){const p=localParts(now,zone);return Number(p.year)+(Number(p.month)>=11?1:0);}
function lastWinterNotice(report,zone,now,pattern){
  if(!inSeasonGap(now,zone))return false;
  const year=nextWinterYear(now,zone)-1;
  return pattern(year).test(text(report));
}
function number(s){return /^\d+$/.test(s)?Number(s):null;}
function counts(open,total,label){if(!Number.isInteger(open)||!Number.isInteger(total)||total<=0||open<0||open>total)throw new Error('Invalid '+label+' operation counts.');return [open,total];}
function table(html,id){return visibleHtml(html).match(new RegExp('<table\\b[^>]*id="'+id+'"[^>]*>([\\s\\S]*?)<\\/table>','i'))?.[1]||'';}
function rows(html){return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>m[1]);}
function cells(row){return [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>m[1]);}
function distinct(records,label){if(!records.length||records.some(r=>!r.name)||new Set(records.map(r=>r.name.toLowerCase().trim())).size!==records.length)throw new Error('Incomplete or duplicate '+label+' inventory.');return records;}
function status(value){
 const s=String(value??'').toLowerCase().trim();
 if(['open','normal operation','abierto','abierta'].includes(s))return true;
 if(['closed','cerrado','cerrada','on hold','wind hold','maintenance hold','de-icing','scheduled','expected','open from','normal operation tomorrow','closed due to wind','closed - wind','wind closure','not operating'].includes(s))return false;
 throw new Error('Unknown southern operation status: '+value);
}
function inventory(records,prefix){const r=distinct(records,prefix);return {[prefix+'Open']:r.filter(x=>x.open).length,[prefix+'Total']:r.length};}
function actualIcons(cell){
 if(/\bfa-(?:times|times-circle)\b/.test(cell))return false;
 if(/\bfa-check\b/.test(cell))return true;
 throw new Error('Unrecognized trail status icon.');
}

export function parsePerisher(report, trails, lifts, now=Date.now()){
 const zone='Australia/Sydney';
 if(lastWinterNotice(report,zone,now,y=>new RegExp('Farewell to the '+y+' Season|last day of the '+y+' season','i')))return season('Perisher operator published its prior winter closing report');
 const stamp=requireTime(numericStamp(text(trails).match(/Last Updated:[^)]*/i)?.[0]||'',zone,now));
 const sections=[...visibleHtml(trails).matchAll(/<h2\b[^>]*class="p-trail-status-list-title"[^>]*>([\s\S]*?)<\/h2>\s*<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
 const expected=['Perisher Valley','Smiggin Holes','Blue Cow','Guthega'];
 const ski=sections.filter(x=>expected.includes(text(x[1])));
 if(ski.length!==4||new Set(ski.map(x=>text(x[1]))).size!==4)throw new Error('Perisher requires all four ski-area trail rosters.');
 const runs=ski.flatMap(x=>rows(x[2]).map(cells).filter(c=>c.length===5).map(c=>({name:text(x[1])+' / '+text(c[1]),open:actualIcons(c[4]),groomed:/\bfa-check\b/.test(c[2]),groomKnown:!text(c[2])||/\bfa-check\b/.test(c[2])})));
 if(ski.some(x=>rows(x[2]).filter(r=>cells(r).length===5).length<8))throw new Error('Perisher trail roster incomplete.');
 const metrics=inventory(runs,'runs');
 // Grooming indicator must be explicit; absence alone is not proof when runs open.
 if(metrics.runsOpen===0)metrics.groomedRuns=0;
 // Lift report lacks its own reliable clock; only count actual states if a fresh, dated
 // resort headline says "Lifts Open", not expected/scheduled lifts, and reconciles the roster.
 const headline=visibleHtml(report).match(/psr-snow-report__tab-title"[^>]*>\s*Lifts Open\s*<\/div>\s*<div\b[^>]*class="psr-snow-report__tab-content"[^>]*>\s*<div\b[^>]*>\s*(\d+)\s*<\/div>/i);
 const reportStamp=datedWords(text(report).match(/Report Updated:\s*\d{1,2}\s+[A-Za-z]+\s+\d{1,2}:\d{2}\s*(?:am|pm)/i)?.[0]||'',zone,now);
 if(headline&&reportStamp){
   const tables=[...visibleHtml(lifts).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map(m=>m[1]).filter(t=>/class="lift_image"/i.test(t));
   const liftRows=tables.flatMap(t=>rows(t).map(cells).filter(c=>c.length===4).map(c=>({name:text(c[1]),open:status(c[0].match(/class="lift_image"[^>]*alt="([^"]+)"/i)?.[1])})));
   if(tables.length===4&&liftRows.length>=40){
     const l=inventory(liftRows,'lifts');
     if(l.liftsOpen===Number(headline[1]))return observed({...metrics,...l},[stamp,reportStamp].sort()[0],'reported');
   }
 }
 return observed(metrics,stamp,'reported',['Perisher lift table has no independently verified update time or reconciled actual-open headline; lift count withheld.']);
}

export function parseFalls(report, terrain, now=Date.now()){
 const zone='Australia/Melbourne', page=visibleHtml(report), plain=text(page);
 const issued=text(page.match(/<span\b[^>]*id="liftStatusIssuedxx"[^>]*>([\s\S]*?)<\/span>/i)?.[1]||'');
 const stamp=requireTime(datedWords(issued,zone,now));
 const field=id=>number(text(page.match(new RegExp('<h2\\b[^>]*id="'+id+'"[^>]*>([\\s\\S]*?)<\\/h2>','i'))?.[1]||''));
 const open=field('runsOpenXX'), groomed=field('runsGroomedXX');
 if(inSeasonGap(now,zone)&&/Discover summer at Falls Creek/i.test(plain)&&open===0&&field('liftsOpenXX')===0)return season('Current Falls Creek ski report explicitly describes summer and no winter operations');
 if(open===null||groomed===null||groomed>open)throw new Error('Invalid Falls Creek trail headline.');
 const detailedStamp=requireTime(datedWords(text(visibleHtml(terrain).match(/Last Update:\s*<span>([\s\S]*?)<\/span>/i)?.[1]||''),zone,now));
 const trailTables=[...visibleHtml(terrain).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map(m=>m[1]).filter(t=>/<th>Run<\/th>/i.test(t)&&/<th>Status<\/th>/i.test(t));
 if(trailTables.length!==3)throw new Error('Falls Creek requires green, blue and black trail inventories.');
 const records=trailTables.flatMap(t=>rows(t).map(cells).filter(c=>c.length===4).map(c=>({name:text(c[0]),open:actualIcons(c[3])})));
 const metrics=inventory(records,'runs');
 if(metrics.runsOpen!==open)throw new Error('Falls Creek trail headline and inventory disagree.');
 metrics.groomedRuns=groomed;
 const liftHeading=page.match(/id="liftsOpenXX"[^>]*>\s*\d+\s*<\/h2>\s*<h4>\s*([^<]+)<\/h4>/i)?.[1]?.trim();
 if(/^CURRENT LIFTS$|^OPEN LIFTS$/i.test(liftHeading||''))metrics.liftsOpen=field('liftsOpenXX');
 return observed(metrics,[stamp,detailedStamp].sort()[0],'reported',metrics.liftsOpen===undefined?['Falls Creek expected lifts are not counted as currently open.']:[]);
}

export function parseHotham(report, terrain, now=Date.now()){
 const zone='Australia/Melbourne';
 if(lastWinterNotice(report,zone,now,y=>new RegExp('Signing off for the '+y+' season','i')))return season('Hotham operator published its prior winter closing report');
 const page=visibleHtml(terrain);
 const stamp=requireTime(datedWords(text(page.match(/Issued:\s*<span>([\s\S]*?)<\/span>/i)?.[1]||''),zone,now));
 const read=(label)=>{const m=page.match(new RegExp(label+'\\s*<\\/p>\\s*<h2\\b[^>]*>\\s*(\\d+)\\s*/\\s*(\\d+)\\s*<\\/h2>','i'));return counts(number(m?.[1]||''),number(m?.[2]||''),label);};
 const [liftsOpen,liftsTotal]=read('Open Lifts'),[runsOpen,runsTotal]=read('Open Trails');
 const groomed=number(page.match(/Groomed Trails\s*<\/p>\s*<h2\b[^>]*>\s*(\d+)\s*<\/h2>/i)?.[1]||'');
 if(groomed===null||groomed>runsOpen)throw new Error('Invalid Hotham groomed count.');
 return observed({liftsOpen,liftsTotal,runsOpen,runsTotal,groomedRuns:groomed},stamp);
}

export function parseThredbo(report, terrain, now=Date.now()){
 const zone='Australia/Sydney', page=visibleHtml(terrain);
 if(lastWinterNotice(report,zone,now,y=>new RegExp('Winter '+y+' Skiing & Snowboarding Operations Are Now Closed for the Season','i'))&&/<h6[^>]*>\s*Summer Lifts\s*<\/h6>/i.test(page))return season('Thredbo operator confirms winter operations closed and displays summer lifts and MTB trails');
 // Do not use summer lists, scenic/MTB operation or tomorrow's status as skiing.
 const headings=[...page.matchAll(/<h6\b[^>]*class="block-title"[^>]*>([\s\S]*?)<\/h6>([\s\S]*?)(?=<h6\b[^>]*class="block-title"|$)/gi)];
 const metrics={}, stamps=[];
 for(const [pattern,prefix] of [[/^(?:Winter|Ski) Lifts$/i,'lifts'],[/^(?:Winter|Ski) Trails$/i,'runs']]){
   const group=headings.find(h=>pattern.test(text(h[1])));if(!group)continue;
   const stamp=requireTime(datedWords(text(group[2].match(/<div\b[^>]*class="update-info"[^>]*>([\s\S]*?)<\/div>/i)?.[1]||''),zone,now));
   const records=[...group[2].matchAll(/<div\b[^>]*class="status-block"[^>]*>([\s\S]*?)(?=<div\b[^>]*class="status-block"|<div\b[^>]*class="update-info"|$)/gi)].map(m=>{
     const name=text(m[1].match(/<div\b[^>]*class="name"[^>]*>([\s\S]*?)<\/div>/i)?.[1]||'');
     const label=m[1].match(/<div\b[^>]*class="status-label"[^>]*title="([^"]+)"/i)?.[1];
     return {name,open:status(label)};
   }).filter(r=>!/(?:scenic|MTB|mountain bike|walking|hiking|toboggan|coaster)/i.test(r.name));
   Object.assign(metrics,inventory(records,prefix));stamps.push(stamp);
 }
 if(!stamps.length)throw new Error('Thredbo winter operation lists unavailable; summer reports are excluded.');
 return observed(metrics,stamps.sort()[0]);
}

export function parseBuller(report, trails, lifts, now=Date.now()){
 const zone='Australia/Melbourne';
 if(lastWinterNotice(report,zone,now,y=>new RegExp('last day of the season for '+y,'i')))return season('Mt Buller operator published its prior winter closing report');
 const stamp=requireTime(datedWords(text(visibleHtml(lifts).match(/Lift status last updated:\s*([^<]+)/i)?.[1]||''),zone,now));
 const records=rows(table(lifts,'lifts')).map(cells).filter(c=>c.length>=2).map(c=>({name:text(c[1]),open:status(text(c[0]))}));
 if(records.length<10)throw new Error('Mt Buller lift roster incomplete.');
 return observed(inventory(records,'lifts'),stamp,'reported',['Undated Mt Buller trail table withheld until corroborated by the current official API.']);
}

export function parseBullerApi(report,liftPage,trailRows,liftRows,widget,now=Date.now()){
 const zone='Australia/Melbourne';
 if(lastWinterNotice(report,zone,now,y=>new RegExp('last day of the season for '+y,'i')))return season('Mt Buller operator published its prior winter closing report');
 const stamp=requireTime(datedWords(text(visibleHtml(liftPage).match(/Lift status last updated:\s*([^<]+)/i)?.[1]||''),zone,now));
 if(!isFresh(widget?.last_updated,REPORT_MAX_AGE_MS,now)||!Array.isArray(trailRows)||!Array.isArray(liftRows)||trailRows.length<50||liftRows.length<10)throw new Error('Mt Buller current widget or full winter API inventory unavailable.');
 const parse=(xs,prefix)=>{
   if(new Set(xs.map(x=>x.id)).size!==xs.length||xs.some(x=>typeof x.id!=='string'||!x.id||!x.name))throw new Error('Mt Buller API row IDs incomplete.');
   const records=xs.map(x=>({name:x.name,open:status(x.status)}));
   const result=inventory(records,prefix),field=prefix==='runs'?'trails':'lifts';
   if(result[prefix+'Open']!==widget['open_'+field+'_count']||result[prefix+'Total']!==widget['all_'+field+'_count'])throw new Error('Mt Buller widget and API inventory disagree.');
   if(result[prefix+'Open']>0&&!xs.some(x=>isFresh(x.updated_at,7*24*3600000,now)))throw new Error('Mt Buller open inventory lacks recent operation changes.');
   return result;
 };
 const metrics={...parse(trailRows,'runs'),...parse(liftRows,'lifts')};
 if(trailRows.every(r=>['Yes','No','N/A'].includes(r.grooming)))metrics.groomedRuns=trailRows.filter(r=>status(r.status)&&r.grooming==='Yes').length;
 // The weather widget's clock is not a terrain observation; retain the older dated lift-report limit.
 return observed(metrics,new Date(Math.min(Date.parse(stamp),Date.parse(widget.last_updated))).toISOString(),'checked',['Full winter API rosters reconcile with the official current widget; dated lift report limits freshness.']);
}

export function parseNZSki(data,provider,now=Date.now()){
 const zone='Pacific/Auckland', name=provider==='coronet'?'Coronet Peak - Winter':'The Remarkables', id=provider==='coronet'?3:4;
 if(data?.name!==name||data?.id!==id)throw new Error('NZSki winter feed mountain identity mismatch.');
 const today=localDate(now,zone), year=nextWinterYear(now,zone);
 const closedText=text(data.MountainDescriptionWhenClosed||'');
 if(data.MountainStatus==='Closed'&&inSeasonGap(now,zone)&&(
   (/^\d{4}-\d{2}-\d{2}$/.test(data.dateOpen||'')&&data.dateOpen>today&&data.dateOpen.startsWith(String(year))&&/wrap for winter|summer ops/i.test(closedText))||
   (/^\d{4}-\d{2}-\d{2}$/.test(data.dateClosed||'')&&data.dateClosed.startsWith(String(year-1))&&data.dateClosed<today&&new RegExp('winter '+year,'i').test(closedText))))return season(name+' feed confirms seasonal closure');
 const stamp=requireTime(isFresh(data.updatedAt,REPORT_MAX_AGE_MS,now)?data.updatedAt:null);
 const lifts=data.lifts, trails=data.trails;
 if(!Array.isArray(lifts)||!Array.isArray(trails)||lifts.length<(provider==='coronet'?8:7)||trails.length<30)throw new Error('NZSki winter inventory incomplete.');
 const unique=xs=>{if(new Set(xs.map(x=>x.id)).size!==xs.length||xs.some(x=>!Number.isInteger(x.id)))throw new Error('Invalid NZSki row IDs.');};
 unique(lifts);unique(trails);
 const runRows=trails.filter(x=>!x.hide&&/^(?:Beginner|Intermediate|Advanced|Expert) \| Trails$/.test(x.trailDifficulty)).map(x=>({name:x.name.trim(),open:status(x.status)}));
 if(runRows.length<20)throw new Error('NZSki alpine trail inventory incomplete or wrong season.');
 const liftRows=lifts.map(x=>({name:x.name.trim(),open:status(x.status)}));
 const metrics={...inventory(runRows,'runs'),...inventory(liftRows,'lifts')};
 if(data.MountainStatus==='Closed'&&(metrics.runsOpen||metrics.liftsOpen))throw new Error('NZSki closed mountain conflicts with open ski rows.');
 return observed(metrics,stamp);
}

export function parseValle(report, trails, now=Date.now()){
 const zone='America/Santiago', year=nextWinterYear(now,zone), plain=text(report);
 if(inSeasonGap(now,zone)&&new RegExp('ski slopes are closed until the '+year+' winter season','i').test(plain))return season('Valle Nevado mountain report confirms closure until Chilean winter '+year);
 const stamp=requireTime(numericStamp(plain.match(/Updated on\s+\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?:HRS)?/i)?.[0]||'',zone,now));
 const page=visibleHtml(trails);
 const a=page.match(/>Andariveles<\/h2>([\s\S]*?)>Pistas<\/h2>/i)?.[1]||'';
 const b=page.match(/>Pistas<\/h2>([\s\S]*?)(?:<\/section>)/i)?.[1]||'';
 const liftRows=[...a.matchAll(/<p\b[^>]*class="paragraph-c8980e4"[^>]*>([\s\S]*?)<\/p>[\s\S]*?<p>([^<]+)<\/p>/gi)].map(m=>({name:text(m[1]),open:status(text(m[2]))}));
 const sectors=['Prado/Góndola','Sector Mirador','Ballicas','Andes','Sector Inca','Tres Puntas','Sector Ancla'];
 const groups=[...b.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3\b|$)/gi)].filter(m=>sectors.includes(text(m[1])));
 if(groups.length!==sectors.length||new Set(groups.map(m=>text(m[1]))).size!==sectors.length)throw new Error('Valle Nevado requires all seven alpine sectors.');
 const runRows=groups.flatMap(group=>{
   const records=[...group[2].matchAll(/<p\b[^>]*class="paragraph-[^"]+"[^>]*>([^<]+)<\/p>([\s\S]*?)(?=<p\b[^>]*class="paragraph-|$)/gi)].filter(m=>!/\(Freeride\)/i.test(text(m[1]))).map(m=>{
     const values=[...m[2].matchAll(/<p>([^<]+)<\/p>/gi)].map(x=>text(x[1]));
     if(values.length!==2||!['Fresado','No Fresado'].includes(values[0]))throw new Error('Valle Nevado trail status/grooming structure changed.');
     return {name:text(m[1]),groomed:values[0]==='Fresado',open:status(values[1])};
   });
   if(records.length<3)throw new Error('Valle Nevado sector missing ski rows.');
   return records.filter(r=>!/\(Freeride\)/i.test(r.name));
 });
 if(liftRows.length<8||runRows.length<25)throw new Error('Valle Nevado ski inventory incomplete.');
 const metrics={...inventory(runRows,'runs'),...inventory(liftRows,'lifts')};
 if(!/CENTRO DE SKI CERRADO/i.test(plain)&&metrics.runsOpen===0&&metrics.liftsOpen>0)throw new Error('Valle Nevado lifts not corroborated by ski trail access.');
 if(/CENTRO DE SKI CERRADO/i.test(plain)&&(metrics.runsOpen||metrics.liftsOpen))throw new Error('Valle Nevado closed ski center conflicts with open rows.');
 return observed(metrics,stamp,'checked',['Seven alpine sectors only; freestyle, freeride, access and inter-resort connections excluded. Slope roster is checked against the current dated mountain report.']);
}

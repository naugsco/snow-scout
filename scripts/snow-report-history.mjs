// Reconstruct report-day totals, not exact rolling-hour observations. Each daily
// increment must reconcile against the *same* operator's season counter.
import { isFresh, REPORT_MAX_AGE_MS } from '../js/condition-data.js';

const HOUR=3600000;
const valid=n=>Number.isFinite(n)&&n>=0;
const same=(a,b)=>Math.abs(a-b)<=.011;
const rounded=n=>Math.round(n*100)/100;
function dayAt(stamp,zone){
  try {
    const p=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(stamp));
    const get=k=>p.find(x=>x.type===k)?.value;
    return get('year')+'-'+get('month')+'-'+get('day');
  } catch { return null; }
}
const dayNumber=day=>Date.parse(day+'T00:00:00Z')/(24*HOUR);
const direct=(r,k)=>r.snowfallReconstruction?.windows?.[k] ? null : valid(r.metrics?.[k]) ? r.metrics[k] : null;
export function historyRow(r,zone,southern=false){
  if(!zone||r?.snowStatus!=='ready'||r.snowSourceKind!=='reported'||!valid(r.metrics?.snow24h)||
      !isFresh(r.snowReportedAt,REPORT_MAX_AGE_MS,Date.parse(r.checkedAt))||
      r.seasonSnowfall?.source!=='resort'||r.seasonSnowfall?.reportedAt!==r.snowReportedAt||
      !valid(r.seasonSnowfall?.inches)||!r.seasonSnowfall?.modelCheckFrom||
      !r.sources?.conditions||!r.adapter) return null;
  const day=dayAt(r.snowReportedAt,zone);
  if(!day||!Number.isFinite(dayNumber(day)))return null;
  return {day,at:r.snowReportedAt,source:r.sources.conditions,adapter:r.adapter,season:southern?day.slice(0,4):String(Number(day.slice(0,4))-(Number(day.slice(5,7))<7?1:0)),
    total:r.seasonSnowfall.inches,snow24h:r.metrics.snow24h,snow48h:direct(r,'snow48h'),snow72h:direct(r,'snow72h')};
}
const identity=r=>JSON.stringify([r.day,r.source,r.adapter,r.season,r.total,r.snow24h,r.snow48h,r.snow72h]);
export function addSnapshot(history,snapshot,forecasts){
  const cutoff=Date.parse(snapshot.generatedAt)-7*24*HOUR;
  const output={schemaVersion:1,resorts:{}};
  for(const [key,r] of Object.entries(snapshot.resorts)){
    const zone=forecasts[key]?.timezone;
    const row=historyRow(r,zone,forecasts[key]?.weatherLocation?.latitude<0);
    const rows=[...(history?.resorts?.[key]||[]),...(row?[row]:[])].filter(x=>Date.parse(x.at)>=cutoff);
    const byValue=new Map();
    // Preserve first and last timestamp for identical material reports: first one
    // often matches morning reading, later one confirms unchanged values.
    for(const x of rows.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))){
      const id=identity(x);
      const prior=byValue.get(id);
      byValue.set(id,{...x,firstAt:prior?.firstAt||x.firstAt||x.at});
    }
    if(byValue.size)output.resorts[key]=[...byValue.values()];
  }
  return output;
}
function consistent(chain){
  // Cross-check direct multiday reports where this sequence supplies the complete
  // window. A previously reconstructed window cannot corroborate itself.
  for(let i=0;i<chain.length;i++){
    for(const n of [2,3]){
      const expected=chain[i]['snow'+(n*24)+'h'];
      if(valid(expected)&&i+n<chain.length){
        const amount=chain[i].total-chain[i+n].total;
        if(!same(amount,expected))return false;
      }
    }
  }
  return true;
}
function findChains(current,rows,n){
  let chains=[[current]];
  for(let i=0;i<n;i++){
    chains=chains.flatMap(chain=>{
      const latest=chain.at(-1);
      return rows.filter(r=>{
        const gap=(Date.parse(latest.at)-Date.parse(r.at))/HOUR;
        const earliestGap=(Date.parse(latest.at)-Date.parse(r.firstAt||r.at))/HOUR;
        return r.source===current.source&&r.adapter===current.adapter&&r.season===current.season&&
          dayNumber(r.day)===dayNumber(latest.day)-1&&gap<=36&&earliestGap>=12&&
          valid(r.total)&&same(latest.total-r.total,latest.snow24h);
      }).map(r=>[...chain,r]);
    });
    if(!chains.length)return [];
  }
  return chains.filter(consistent);
}
export function reconstructSnowfall(result,rows,zone,southern=false){
  const cur=historyRow(result,zone,southern);
  if(!cur||!rows?.length||[cur.snow48h,cur.snow72h].every(valid))return result;
  const missing=[2,3].filter(n=>!valid(cur['snow'+(n*24)+'h']));
  const preferredLength=3;
  let chains=findChains(cur,rows,preferredLength);
  // If a direct 72h report exists, don't estimate 48h unless all three days
  // reconcile to that direct total. Otherwise a two-day chain can stand alone.
  if(!chains.length&&!valid(cur.snow72h))chains=findChains(cur,rows,2);
  if(!chains.length)return result;
  const windows={};
  for(const n of missing){
    const candidates=chains.filter(c=>c.length>n);
    if(!candidates.length)continue;
    const totals=new Set(candidates.map(c=>rounded(cur.total-c[n].total)));
    if(totals.size!==1)continue;
    const amount=[...totals][0];
    const other=n===2?cur.snow72h:cur.snow48h;
    if(amount<cur.snow24h||(valid(other)&&(n===2?amount>other:amount<other)))continue;
    const c=candidates[0];
    windows['snow'+n*24+'h']={inches:amount,reportDays:c.slice(0,n).map(x=>x.day).reverse(),
      fromReportAt:c[n].at,toReportAt:cur.at,seasonCounterFrom:c[n].total,seasonCounterTo:cur.total};
  }
  if(!Object.keys(windows).length)return result;
  if(windows.snow48h&&windows.snow72h&&windows.snow48h.inches>windows.snow72h.inches)return result;
  const metrics={...result.metrics};
  for(const [k,w] of Object.entries(windows))metrics[k]=w.inches;
  return {...result, metrics, snowfallReconstruction:{method:'official-report-day-sum',windows},
    note:[result.note,'Missing cumulative snowfall reconstructed from consecutive local daily resort reports reconciled to the season counter. Approximate report-day totals, not exact rolling hours.'].filter(Boolean).join(' ')};
}
export function reconstructSnapshot(snapshot,history,forecasts){
  return {...snapshot,resorts:Object.fromEntries(Object.entries(snapshot.resorts).map(([k,r])=>
    [k,reconstructSnowfall(r,history?.resorts?.[k],forecasts[k]?.timezone,forecasts[k]?.weatherLocation?.latitude<0)]))};
}

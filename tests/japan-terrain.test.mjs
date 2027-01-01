import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../scripts/japan-terrain.mjs';
import {assessConditions} from '../js/condition-data.js';
import {collectionEntries} from '../scripts/fetch_resort_conditions.mjs';
import fs from 'node:fs/promises';

const now=Date.parse('2027-01-01T04:30:00Z');
const stamp=new Date(now).toISOString();
const status=(k,stat='オープン')=>({k,nm:k,stat});
function rusutsu() {
 const group={
 west:'wm-fm wm-wl wm-bu wm-bl wm-ev wm-el wm-n wm-tg wm-rbu wm-rbm wm-rbl wm-dm wm-su wm-sl wm-gu wm-gl',
 east:'em-ev em-et em-fb em-etu em-etl em-se em-aa em-ab em-j',
 isola:'mi-fu mi-fm mi-fl mi-igu mi-igm mi-igl mi-ia mi-ib mi-ic mi-id mi-idb mi-isb mi-igb mi-sbau mi-sbal mi-sbbu mi-sbbm mi-sbbl mi-r1 mi-hc mi-hs mi-hv mi-hra mi-hrb mi-ht'
 };
 const trail=Object.fromEntries(Object.entries(group).map(([k,v])=>[k,v.split(' ').map(id=>status(id))]));
 trail.spark=[status('park')];trail.parking=[status('parking')];trail.trail=[status('summer-hiking')];
 const lift='wg w1q w2q wtp eg1 eg2 eq e1p e2p tp ig a1p a2p i1q i2q i3q i4qq i5p'.split(' ').map(k=>status(k,'運転中'));
 return {other:{update:String(now/1000)},trail,lift};
}
test('Japanese operations state mapping does not confuse waiting or restricted states with open',()=>{
 for(const open of ['Open','運転中','運行中','減速運転','Operating Slowed'])assert.equal(p.japanStatus(open),'open');
 for(const closed of ['運休/本日営業終了','クローズ','運休／閉鎖中'])assert.equal(p.japanStatus(closed),'closed');
 for(const hold of ['HOLD','STAND BY','待機調整中','一部規制あり'])assert.equal(p.japanStatus(hold),'restricted');
 assert.equal(p.japanStatus('運行待ち'),'planned');assert.equal(p.japanStatus('-'),'unknown');
});
test('Rusutsu consolidates 50 official alpine segments into 37 runs, excluding other facilities',()=>{
 const f=rusutsu();assert.deepEqual(p.parseRusutsuTerrain(f,now).metrics,{runsOpen:37,runsTotal:37,liftsOpen:18,liftsTotal:18});
 f.trail.west.find(r=>r.k==='wm-bu').stat='クローズ';f.trail.east.find(r=>r.k==='em-etl').stat='一部規制あり';
 f.lift[0].stat='運行待ち';f.lift[1].stat='減速運転';
 assert.deepEqual(p.parseRusutsuTerrain(f,now).metrics,{runsOpen:35,runsTotal:37,liftsOpen:17,liftsTotal:18});
 for(const area of ['west','east','isola'])f.trail[area].forEach(r=>r.stat='クローズ');
 assert.equal(p.parseRusutsuTerrain(f,now).metrics.runsOpen,0);
});
test('Rusutsu rejects missing, duplicate, unknown and stale operation evidence',()=>{
 for(const mutate of [f=>delete f.trail.east, f=>f.trail.west.pop(),f=>f.trail.west[1]=f.trail.west[0],f=>f.lift[0].stat='-',f=>f.other.update='123']) {
   const f=rusutsu();mutate(f);assert.throws(()=>p.parseRusutsuTerrain(f,now));
 }
 assert.throws(()=>p.parseRusutsuTerrain(rusutsu(),now+86400001),/current dated/);
});
const hakubaCounts={jiigatake:6,kashimayari:5,sanosaka:4,goryu:14,hakuba47:5,happo:20,iwatake:10,tsugaike:17,norikura:9,cortina:6};
const hrow=(name,state='OPEN',remark='')=>`<tr class="status_open"><td>${name}</td><td>${state}</td><td>${remark}</td></tr>`;
function member(name,clock='2027/01/01 10:30',rows=Array.from({length:hakubaCounts[name]},(_,i)=>hrow(name+i))) {
 return {name,html:`<h3>LIFT STATUS</h3><p id="y-updateDateLift-42">${clock} Update</p><table id="y-lift-table"><tr><th>lift name</th><th>current status</th><th>remarks</th></tr>${rows.join('')}</table>`};
}
test('Hakuba aggregates all ten dated ski-lift reports, never manufactures runs',()=>{
 const rows=p.HAKUBA_MEMBERS.map(n=>member(n));
 rows[0]=member('jiigatake','2027/01/01 10:00',[hrow('Lift 1'),hrow('Lift 2','HOLD'),hrow('Lift 3','CLOSED'),hrow('Snow escalator'),hrow('Lift 4','OPEN','For sightseeing only'),hrow('Lift 5（Night Ski）')]);
 const result=p.parseHakubaTerrain(rows,now);
 assert.equal(result.terrainReportedAt,'2027-01-01T01:00:00.000Z');
 assert.equal(result.metrics.liftsOpen,Object.values(hakubaCounts).reduce((a,b)=>a+b,0)-5);
 assert.equal(result.metrics.runsOpen,undefined);
 assert.equal(result.metrics.runsTotal,undefined);
 assert.equal(result.componentReports.length,10);
 assert.throws(()=>p.parseHakubaTerrain(rows.slice(1),now),/incomplete/);
 const err=structuredClone(rows);err[0].html=err[0].html.replace('2027/01/01','2026/12/28');
 assert.throws(()=>p.parseHakubaTerrain(err,now),/current dated/);
 const truncated=structuredClone(rows);truncated[1]=member('kashimayari','2027/01/01 10:00',[hrow('One')]);
 assert.throws(()=>p.parseHakubaTerrain(truncated,now),/incomplete/);
});
const nisekoCounts={'GRAND HIRAFU':9,HANAZONO:4,'NISEKO VILLAGE':8,ANNUPURI:6};
const nrow=(name,status)=>`<li class="p-status__lift"><p class="p-status__lift-name">${name}</p><span class="p-status__lift-status"><img src="icon.svg"><span>${status}</span></span></li>`;
function niseko() {
 return '<time datetime="2027-01-01T07:41" data-snow-datetime>7:41AM</time><h3>コース・オープンクローズ情報</h3>'+Object.entries(nisekoCounts).map(([name,count])=>`<h4 class="p-status__status__united-ttl">${name}</h4><ul class="p-status__lifts">${Array.from({length:count},(_,i)=>nrow(name+i,i===0?'減速運転':i===1?'待機調整中':'運行中')).join('')}</ul>`).join('');
}
test('Niseko lift status requires complete four-area roster, distinguishes checked vs reported clock',()=>{
 const f=niseko(),r=p.parseNisekoTerrain(f,now);
 assert.equal(r.metrics.liftsOpen,23);assert.equal(r.metrics.liftsTotal,27);assert.equal(r.metrics.runsOpen,undefined);
 assert.equal(r.terrainTimestampKind,'checked');assert.equal(r.terrainReportedAt,stamp);
 assert.throws(()=>p.parseNisekoTerrain(f.replace('HANAZONO</h4>','ANNUPURI</h4>'),now),/duplicate|roster/);
 assert.throws(()=>p.parseNisekoTerrain(f.replace(nrow('HANAZONO0','減速運転'),''),now),/incomplete/);
 assert.throws(()=>p.parseNisekoTerrain(f.replace('2027-01-01','2026-12-20'),now),/current dated/);
 const assessed=assessConditions({...r,checkedAt:stamp,status:'ok'},stamp,now);
 assert.equal(assessed.terrainStatus,'ready');assert.equal(assessed.metrics.runsOpen,null);
});
function arai(clock='2027-01-01 11:58') {
 const courseNames=['Be Free(ON PISTE)','Encore(ON PISTE)','Legendary(OFF PISTE)','Bear Valley(ON PISTE)','Myoko Long Run(ON PISTE)','Exciter(OFF PISTE)','Mamushigaeshi(OFF PISTE)','Tategami(ON PISTE)','Roppongi Road(ON PISTE)','Discovery(OFF PISTE)','Umanose(ON PISTE)','Sunrise(ON PISTE)','Village Road(ON PISTE)','Pony(ON PISTE)'];
 const liftNames=['Zendana Lift','Kokenashi Lift','Arai Gondola','Sanroku 1st lift','Sanroku 2nd lift'];
 const shared={updtTimeVl:clock,araiPublStCd:'LH069002'};
 return [{code:'0000',data:courseNames.map((cmnCdNm,i)=>({...shared,cmnCdNm,skiCorsSnwsStCd:i===0?'LH172001':i===1?'LH172006':'LH172003'}))},
 {code:'0000',data:liftNames.map((gndlNm,i)=>({...shared,gndlNm,gndlStCd:i===0?'LH065001':i===1?'LH065002':'LH065003'}))}];
}
test('Arai requires both dated public lists, counts only fully skiable named courses',()=>{
 assert.deepEqual(p.parseAraiTerrain(...arai(),now).metrics,{runsOpen:1,runsTotal:14,liftsOpen:1,liftsTotal:5});
 assert.throws(()=>p.parseAraiTerrain(...arai('2026-12-28 16:00'),now),/current dated/);
 for(const mutate of [a=>a[0].data.pop(),a=>a[1].data[1].gndlNm=a[1].data[0].gndlNm,a=>a[0].data[0].araiPublStCd='LH069001',a=>a[0].data[0].skiCorsSnwsStCd='?',a=>a[1].code='error']) {
  const a=arai();mutate(a);assert.throws(()=>p.parseAraiTerrain(...a,now));
 }
});
test('All four Japanese destinations now have canonical official source configurations',async()=>{
 const src=collectionEntries(JSON.parse(await fs.readFile(new URL('../data/resort-condition-sources.json',import.meta.url))));
 for(const name of ['hakuba valley','niseko united','rusutsu','lotte arai'])assert.notEqual(src.get(name).adapter,'open-meteo');
 assert.equal(src.get('hakuba valley').timezone,'Asia/Tokyo');
});
test('Official Niseko widget backup requires exact four-member public rosters and current corroboration',()=>{
 const at=Date.parse('2027-01-01T04:30:00Z');
 const dt=new Date(at).toISOString();
 const members=Object.entries(p.NISEKO_FEEDS).map(([id,ids])=>({id,lifts:{results:ids.map((id,i)=>({id,name:'Lift '+id,status:i===0?'OPERATION_TEMPORARILY_SUSPENDED':'OPERATING',start_time:'8:30',end_time:'16:00',updateDate:dt}))},weather:{results:[{updateDate:dt},{updateDate:dt}]}}));
 const result=p.parseNisekoFeed(members,at);
 assert.deepEqual(result.metrics,{liftsOpen:23,liftsTotal:27});
 const bad=structuredClone(members);bad[0].lifts.results.pop();assert.throws(()=>p.parseNisekoFeed(bad,at),/incomplete/);
 const stale=structuredClone(members);stale[0].weather.results[0].updateDate='2026-12-28T00:00:00Z';assert.throws(()=>p.parseNisekoFeed(stale,at),/stale/);
 // All operating lifts are outside the actual published hours later in the day.
 assert.equal(p.parseNisekoFeed(members,Date.parse('2027-01-01T10:00:00Z')).metrics.liftsOpen,0);
});

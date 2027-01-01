import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import * as p from '../scripts/southern-terrain.mjs';
import {collectionEntries} from '../scripts/fetch_resort_conditions.mjs';
import {assessConditions,liftReportMatches} from '../js/condition-data.js';

const summer=Date.parse('2027-01-01T16:08:00Z');
const winter=Date.parse('2027-07-01T00:30:00Z');
const winterStamp='2027-07-01T00:00:00Z';
const fallsReport=(date,open=0,lifts=0,expected=true,note='')=>`<p>${note}</p><span id="liftStatusIssuedxx">${date}</span><h2 id="liftsOpenXX">${lifts}</h2><h4>${expected?'EXPECTED':'CURRENT'} LIFTS</h4><h2 id="runsOpenXX">${open}</h2><h4>OPEN TRAILS</h4><h2 id="runsGroomedXX">0</h2>`;
const summerCases=[
 ['Perisher',()=>p.parsePerisher('<h2>Farewell to the 2026 Season</h2>','','',summer)],
 ['Falls Creek',()=>p.parseFalls(fallsReport('Sat 02 January, 02:55AM',0,0,true,'Discover summer at Falls Creek'),'',summer)],
 ['Hotham',()=>p.parseHotham('<h4>Signing off for the 2026 season</h4>','',summer)],
 ['Thredbo',()=>p.parseThredbo('Winter 2026 Skiing &amp; Snowboarding Operations Are Now Closed for the Season','<h6>Summer Lifts</h6><div>MTB open</div>',summer)],
 ['Mt Buller',()=>p.parseBuller('last day of the season for 2026','','',summer)],
 ['Coronet Peak',()=>p.parseNZSki({name:'Coronet Peak - Winter',id:3,MountainStatus:'Closed',dateOpen:'2027-05-29',MountainDescriptionWhenClosed:'wrap for winter 2026',updatedAt:'2026-12-21T21:01:39Z'},'coronet',summer)],
 ['The Remarkables',()=>p.parseNZSki({name:'The Remarkables',id:4,MountainStatus:'Closed',dateClosed:'2026-10-10',MountainDescriptionWhenClosed:'see you in winter 2027',updatedAt:'2026-12-08T18:44:44Z'},'remarkables',summer)],
 ['Valle Nevado',()=>p.parseValle('Our ski slopes are closed until the 2027 winter season','',summer)]
];
for(const [name,parse] of summerCases)test(name+' official summer closure is distinct from zero and error',()=>{
 const result=parse();assert.equal(result.terrainStatus,'seasonally-unavailable');assert.deepEqual(result.metrics,{});
 const assessment=assessConditions({...result,status:'unavailable',checkedAt:new Date(summer).toISOString()},new Date(summer).toISOString(),summer);
 assert.equal(assessment.terrainStatus,'seasonally-unavailable');assert.equal(assessment.metrics.liftsOpen,null);assert.equal(assessment.metrics.runsOpen,null);
 assert.equal(liftReportMatches({liveTerrainStatus:assessment.terrainStatus,metrics:assessment.metrics},'none'),false);
});
test('closure notice from the prior season is not accepted during the next winter, or in a later year',()=>{
 assert.throws(()=>p.parsePerisher('Farewell to the 2026 Season','','',winter),/timestamp/);
 assert.throws(()=>p.parsePerisher('Farewell to the 2026 Season','','',Date.parse('2028-01-01T00:00Z')),/timestamp/);
 assert.throws(()=>p.parseThredbo('Winter 2026 Skiing & Snowboarding Operations Are Now Closed for the Season','<h6>Summer Lifts</h6>',winter),/unavailable/);
});
test('Perisher four-area winter roster excludes parks and undated lift count',()=>{
 const row=(name,open)=>`<tr><td>Blue</td><td>${name}</td><td></td><td></td><td><i class="fa ${open?'fa-check':'fa-times'}"></i></td></tr>`;
 const table=(name,n)=>`<h2 class="p-trail-status-list-title">${name}</h2><table>${Array.from({length:n},(_,i)=>row(name+i,i===0)).join('')}</table>`;
 const html='(Last Updated: 01/07/2027 10:00am)'+['Perisher Valley','Smiggin Holes','Blue Cow','Guthega'].map(x=>table(x,8)).join('')+table('Parks and Pipes',8);
 const r=p.parsePerisher('winter',html,'',winter);
 assert.equal(r.metrics.runsOpen,4);assert.equal(r.metrics.runsTotal,32);assert.equal(r.metrics.liftsOpen,undefined);
 assert.throws(()=>p.parsePerisher('winter',html.replace('Smiggin Holes','Other'),'',winter),/four ski-area/);
 assert.throws(()=>p.parsePerisher('winter',html.replace('01/07/2027','01/06/2027'),'',winter),/timestamp/);
});
test('Falls Creek reported trail counts reconcile across three difficulty tables; expected lifts are withheld',()=>{
 const tables='<p>Last Update: <span>Thu 01 July, 10:00AM</span></p>'+Array.from({length:3},(_,i)=>`<table><th>Run</th><th>Status</th><tr><td>Run ${i}</td><td></td><td></td><td><i class="fal fa-${i===0?'check':'times'}"></i></td></tr></table>`).join('');
 const date='Thu 01 July, 10:00AM';
 assert.deepEqual(p.parseFalls(fallsReport(date,1,4),tables,winter).metrics,{runsOpen:1,runsTotal:3,groomedRuns:0});
 assert.equal(p.parseFalls(fallsReport(date,1,4,false),tables,winter).metrics.liftsOpen,4);
 assert.throws(()=>p.parseFalls(fallsReport(date,2),tables,winter),/disagree/);
});
test('Hotham explicit open-lift and open-trail summaries, including zero, require a current report',()=>{
 const html='<p>Issued: <span>Thu 01 July 10:00AM</span></p><p>Open Lifts</p><h2>0/14</h2><p>Open Trails</p><h2>5/105</h2><p>Groomed Trails</p><h2>3</h2>';
 assert.deepEqual(p.parseHotham('',html,winter).metrics,{liftsOpen:0,liftsTotal:14,runsOpen:5,runsTotal:105,groomedRuns:3});
 assert.throws(()=>p.parseHotham('',html.replace('5/105','106/105'),winter),/Invalid/);
 assert.throws(()=>p.parseHotham('',html.replace('Thu 01 July','Wed 01 June'),winter),/timestamp/);
});
test('Thredbo candidate winter headings exclude summer and scheduled/scenic lifts',()=>{
 const item=(name,state)=>`<div class="status-block"><div class="name">${name}</div><div class="status-label" title="${state}"></div></div>`;
 const list=(title,items)=>`<h6 class="block-title">${title}</h6>${items}<div class="update-info">Updated at 1 July 2027, 10:00 am</div>`;
 const result=p.parseThredbo('',list('Winter Lifts',item('Chair','open')+item('Upper lift','Normal Operation Tomorrow')+item('Scenic Chair','open'))+list('Ski Trails',item('Blue','open')+item('Black','closed'))+list('MTB Trails',item('Bike','open')),winter);
 assert.deepEqual(result.metrics,{liftsOpen:1,liftsTotal:2,runsOpen:1,runsTotal:2});
 assert.throws(()=>p.parseThredbo('',list('Summer Lifts',item('Bike','open')),winter),/unavailable/);
 assert.throws(()=>p.parseThredbo('',list('Winter Lifts',item('Chair','new unknown state')),winter),/Unknown/);
});
test('NZSki winter feed uses correct mountain ID, time, trail category and scoped lift states',()=>{
 const data={id:3,name:'Coronet Peak - Winter',updatedAt:winterStamp,MountainStatus:'Open',lifts:Array.from({length:8},(_,i)=>({id:i,name:'Lift '+i,status:i===0?'Open':i===1?'Open From':'Closed'})),trails:Array.from({length:32},(_,i)=>({id:i,name:'Trail '+i,trailDifficulty:i<30?'Intermediate | Trails':'Terrain Park | Parks',hide:i===29,status:i<3?'Open':'Closed'}))};
 assert.deepEqual(p.parseNZSki(data,'coronet',winter).metrics,{runsOpen:3,runsTotal:29,liftsOpen:1,liftsTotal:8});
 assert.throws(()=>p.parseNZSki({...data,name:'Coronet Peak'},'coronet',winter),/identity/);
 assert.throws(()=>p.parseNZSki({...data,updatedAt:'2026-01-01T00:00:00Z'},'coronet',winter),/timestamp/);
 assert.throws(()=>p.parseNZSki({...data,MountainStatus:'Closed'},'coronet',winter),/conflicts/);
});
test('Mt Buller API requires matching complete winter rosters and recent operation changes',()=>{
 const liftPage='<p>Lift status last updated: 1 Jul 2027 10:00 am</p>';
 const trails=Array.from({length:81},(_,i)=>({id:'t'+i,name:'Trail '+i,status:i===0?'Open':'Closed',grooming:'No',updated_at:winterStamp}));
 const lifts=Array.from({length:19},(_,i)=>({id:'l'+i,name:'Lift '+i,status:i===0?'Open':'Closed',updated_at:winterStamp}));
 const widget={last_updated:winterStamp,open_lifts_count:1,all_lifts_count:19,open_trails_count:1,all_trails_count:81};
 const r=p.parseBullerApi('',liftPage,trails,lifts,widget,winter);
 assert.deepEqual(r.metrics,{runsOpen:1,runsTotal:81,liftsOpen:1,liftsTotal:19,groomedRuns:0});
 assert.throws(()=>p.parseBullerApi('',liftPage,trails,lifts,{...widget,open_trails_count:2},winter),/disagree/);
 assert.throws(()=>p.parseBullerApi('',liftPage,trails.map(t=>({...t,updated_at:'2026-01-01T00:00:00Z'})),lifts,widget,winter),/recent operation/);
});
test('Valle Nevado requires dated report, all alpine sectors and Spanish explicit states',()=>{
 const sectors=['Prado/Góndola','Sector Mirador','Ballicas','Andes','Sector Inca','Tres Puntas','Sector Ancla'];
 const liftRows=Array.from({length:13},(_,i)=>`<p class="paragraph-c8980e4">Lift ${i}</p><p>${i===0?'Abierto':'Cerrado'}</p>`).join('');
 const rows=sectors.map(s=>`<h3>${s}</h3>`+Array.from({length:6},(_,i)=>`<p class="paragraph-test">${s} ${i}</p><p>No Fresado</p><p>${i===0?'Abierto':'Cerrado'}</p>`).join('')).join('');
 const h=`<h2>Andariveles</h2>${liftRows}<h2>Pistas</h2>${rows}</section>`;
 const report='Updated on 30/06/27 20:00HRS';
 const r=p.parseValle(report,h,winter);
 assert.deepEqual(r.metrics,{runsOpen:7,runsTotal:42,liftsOpen:1,liftsTotal:13});
 assert.throws(()=>p.parseValle(report,h.replace('Sector Ancla</h3>','Other</h3>'),winter),/seven alpine/);
 assert.throws(()=>p.parseValle('Updated on 01/01/27 09:00HRS',h,winter),/timestamp/);
});
test('every canonical resort is configured, including eight southern sources',async()=>{
 const entries=collectionEntries(JSON.parse(await fs.readFile(new URL('../data/resort-condition-sources.json',import.meta.url))));
 assert.equal(entries.size,106);assert.equal([...entries.values()].filter(e=>e.adapter==='southern-terrain').length,8);assert.equal([...entries.values()].filter(e=>e.adapter==='open-meteo').length,0);
});

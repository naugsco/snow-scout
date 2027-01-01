import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../scripts/europe-terrain.mjs';
import {normalizeConditionMetrics,assessConditions,liftReportMatches} from '../js/condition-data.js';
import {summarizeVailTerrain,collectionEntries} from '../scripts/fetch_resort_conditions.mjs';
import {parseMtnfeedPayload} from '../scripts/resort-parsers.mjs';
import fs from 'node:fs/promises';
const now=Date.parse('2027-01-01T05:12:00Z'),stamp=new Date(now).toISOString();
test('piste kilometres and lift counts are independent, fractional km survive, impossible pairs are withheld',()=>{
 const {metrics}=normalizeConditionMetrics({pisteKmOpen:84.9,pisteKmTotal:141.1,liftsOpen:10,liftsTotal:24});
 assert.equal(metrics.pisteKmOpen,84.9);assert.equal(metrics.runsOpen,null);assert.equal(metrics.liftsOpen,10);
 const bad=normalizeConditionMetrics({pisteKmOpen:142,pisteKmTotal:141.1,liftsOpen:25,liftsTotal:24}).metrics;
 assert.equal(bad.pisteKmOpen,null);assert.equal(bad.liftsOpen,null);
 const expired=assessConditions({status:'ok',checkedAt:stamp,terrainReportedAt:'2026-12-29T00:00:00Z',metrics},stamp,now);
 assert.equal(expired.metrics.pisteKmOpen,null);assert.equal(expired.metrics.liftsOpen,null);
});
test('reported lift filter does not confuse unknown, stale, zero or open values',()=>{
 const r=n=>({liveTerrainStatus:'ready',metrics:{liftsOpen:n}});
 assert.ok(liftReportMatches(r(2),'open'));assert.ok(!liftReportMatches(r(0),'open'));assert.ok(!liftReportMatches(r(null),'open'));
 assert.ok(liftReportMatches(r(0),'none'));assert.ok(!liftReportMatches(r(null),'none'));assert.ok(liftReportMatches(r(null),'unknown'));
 assert.ok(liftReportMatches({...r(3),liveTerrainStatus:'stale'},'unknown'));assert.ok(!liftReportMatches({...r(3),liveTerrainStatus:'stale'},'open'));
});
test('multilingual statuses only count explicitly open and exclude forecast, suspension and preparation',()=>{
 for(const s of ['Open','Ouvert','Ouverte','Offen','Aperto'])assert.equal(p.euroStatus(s),'open');
 for(const s of ['Forecast','Prévision','In preparation','scheduled','on_hold'])assert.equal(p.euroStatus(s),'pending');
 for(const s of ['Fermé','Closed (off season)','Out of service','chiuso','Closed danger of wind/colde','Closed danger of wind/cold','Closed due to wind','Closed due to strong winds','Closed due tu atmosphere','Closed due to atmosphere'])assert.equal(p.euroStatus(s),'closed');
 assert.equal(p.euroStatus('—'),null);
 assert.equal(p.euroStatus('Open tomorrow'),null);
 assert.equal(p.euroStatus('Closed?'),null);
});
const swiss=(name='Crans - Montana',clock='01.01.2027, 04:00')=>`<title>Snow report ${name}: weather</title><h2>Winter sports report</h2>Lifts open 10/24 <h3>Piste</h3>Pistes open (open today/total) 84.9/141.1 km <p>Runs down to resort 2/5</p>Cross-country skiing 0.0/18.4 km Last update: ${clock}`;
test('Swiss winter reports use named destination and explicit alpine km, never runs down to village or Nordic km',()=>{
 const r=p.parseSwissSnow(swiss(),'Crans - Montana',now);assert.deepEqual(r.metrics,{pisteKmOpen:84.9,pisteKmTotal:141.1,liftsOpen:10,liftsTotal:24});
 assert.throws(()=>p.parseSwissSnow(swiss('Different'),'Crans - Montana',now));assert.throws(()=>p.parseSwissSnow(swiss('Crans - Montana','28.12.2026, 04:00'),'Crans - Montana',now));
});
test('KitzSki selects its own dated winter provider counts, not SkiWelt',()=>{
 const html='<div data-region="skiwelt" data-season="winter"><li class="lifts" data-count="80" data-open="80"></li></div><div data-region="kitzski" data-season="winter">Live data from KitzSki <li class="lifts" data-count="58" data-open="55"></li><li class="slopes" data-count="104" data-open="79"></li>Last updated at 01.01.2027 06:01:16 Time Data provision by KitzSki</div>';
 assert.deepEqual(p.parseKitz(html,now).metrics,{runsOpen:79,runsTotal:104,liftsOpen:55,liftsTotal:58});assert.throws(()=>p.parseKitz(html.replace('data-open="79"','data-open="105"'),now));
});
function tignesFixture(areas,clock='31 décembre 2026 - 16h06') {
 const row=(name,state)=>`<div class="datas__detail"><div class="datas__detail-header"><span class="datas__detail-name">${name}</span><span class="datas__detail-status ferme">${state}</span></div></div>`;
 return {success:true,data:{details:areas.map(a=>`<div class="secteur-pistes__row"><h3>${a}</h3><div class="datas__titre">1 / 2 remontées mécaniques</div>${row(a+' Chair','Ouvert')}${row(a+' Other','Fermé')}<div class="datas__maj">Mise à jour le ${clock}</div><div class="datas__titre">2 / 2 pistes</div>${row(a+' One - Ski Alpin','Ouvert')}${row(a+' Two - Ski Alpin','Prévision')}<div class="datas__maj">Mise à jour le ${clock}</div></div>`).join('')}};
}
test('Tignes and Val d’Isère require four distinct alpine sectors and actual row states',()=>{
 const t=['GRANDE MOTTE','TOVIERE','PALET','AIGUILLE PERCEE'];
 const v=['BELLEVARDE','FORNET/ISERAN','PISAILLAS','SOLAISE'];
 assert.deepEqual(p.parseTignesVal(tignesFixture(t),'tignes',now).metrics,{runsOpen:4,runsTotal:8,liftsOpen:4,liftsTotal:8});
 assert.deepEqual(p.parseTignesVal(tignesFixture(v),'val d is re',now).metrics,{runsOpen:4,runsTotal:8,liftsOpen:4,liftsTotal:8});
 assert.throws(()=>p.parseTignesVal(tignesFixture(t.slice(1)),'tignes',now));assert.throws(()=>p.parseTignesVal(tignesFixture(t,'28 décembre 2026 - 16h06'),'tignes',now));
});
test('Paradiski requires both non-overlapping member ski inventories and does not add overlapping lifts',()=>{
 const arcs=p.parseLesArcs('Les Arcs / Peisey-Vallandry Updated on 01/01/27 à 3h02 Openings Open lifts 1/52 Open pistes 3/115 Fun areas 0/19',now);
 const ids=['498','500','3796','501','502','503','504'];
 const stat={sectors:ids,poi:ids.map(id=>({id,lifts:[{id:'L'+id,name:'Lift '+id}],trails:[{id:'R'+id,name:'Piste '+id,trailType:'DOWNHILL_SKIING',trailLevel:'BLUE'}]}))};
 const dyn={poi:ids.map(id=>({id,lifts:[{id:'L'+id,openingStatus:'OPEN'}],trails:[{id:'R'+id,openingStatus:'OPEN'}]}))};
 const plagne=p.parseLaPlagne(stat,dyn,now);
 assert.deepEqual(p.parseParadiski(arcs,plagne,now).metrics,{runsOpen:10,runsTotal:122});
 assert.throws(()=>p.parseLaPlagne(stat,{poi:dyn.poi.slice(1)},now));
 assert.throws(()=>p.parseParadiski(arcs,null,now));
});
test('Three Valleys detailed roster counts actual Opens not forecast-inclusive headline',()=>{
 const group=(name)=>`<button><span>${name}</span><span class="prl__state-table-action-label">2/2</span></button><div class="prl__state-track"><div class="prl__state-track-item"><span class="tag tag--success">Opened</span></div><div class="prl__state-track-item"><span class="tag tag--warning">Forecast</span></div></div>`;
 const html='<div class="prl__resume">3 Vallées&#039; openings live<ul><li>Lifts 8/8</li><li>Slopes 8/8</li></ul></div>'+Array.from({length:4},()=>group('Lifts')+group('Alpine ski slopes')).join('')+'<button>';
 assert.deepEqual(p.parseThreeVallees(html,now).metrics,{liftsOpen:4,liftsTotal:8});
 const all=html.replaceAll('>Forecast<','>Opened<');assert.deepEqual(p.parseThreeVallees(all,now).metrics,{runsOpen:8,runsTotal:8,liftsOpen:8,liftsTotal:8});
 assert.throws(()=>p.parseThreeVallees(html.replace('2/2','2/3'),now));
});
test('Verbier aggregates four complete groups and excludes yellow/connection routes',()=>{
 const row=(name,st,type)=>`<section class="facility-item"><h3 class="facility-item__title">${name}</h3><div class="h5 text-grey mb-0 facility-item__subtitle">${type}</div><span class="facility-item__status-text">${st}</span></section>`;
 const html=['Lifts','Slopes'].flatMap(k=>['Verbier','La Tzoumaz','Bruson','4 Vallées'].map(a=>`<h2>${k} in ${a}</h2>`+row('One','open',k==='Lifts'?'Cable car':'Blue')+row('Two','in preparation',k==='Lifts'?'Ski lift':'Red')+row('Three','open',k==='Lifts'?'Ski lift':'Yellow')+'Last status change 01.01.2027 06:00')).join('');
 assert.deepEqual(p.parseVerbier(html,now).metrics,{runsOpen:4,runsTotal:8,liftsOpen:8,liftsTotal:12});
 assert.throws(()=>p.parseVerbier(html.replace('Lifts in Bruson','Lifts in Verbier'),now));
});
function lumiplan(areas) {
 const row=(name,type,st)=>`<div class="POI_info"><img src="image/type/${type}.svg"><span class="nom">${name}</span><img src="image/etats/lp_runway_trail_${st}.svg"></div>`;
 return 'Last Update 01/01/2027 at 6:01 AM'+areas.map(name=>`<div class="meteo_card"><div class="bloc_title"><h2>${name}</h2></div>`+row('One','DOWNHILL_SKIING_BLUE','opened')+row('Two','DOWNHILL_SKIING_RED','scheduled')+row('Nordic','CROSS_COUNTRY_SKIING','opened')+row('Lift','CHAIRLIFT','closed')).join('');
}
test('Lumiplan scope requires each named alpine sector and excludes other activity types',()=>{
 const megeve=['Megève - ROCHEBRUNE',"Megève - MONT D'ARBOIS"];
 const cham=['BREVENT','FLEGERE','DOMAINE DE BALME','LES HOUCHES','GRANDS MONTETS','LA VORMAINE','PLANARDS','POYA','LES CHOSALETS'];
 assert.deepEqual(p.parseLumiplan(lumiplan([...megeve,'Saint Gervais']),'megeve',now).metrics,{runsOpen:2,runsTotal:4,liftsOpen:0,liftsTotal:2});
 assert.equal(p.parseLumiplan(lumiplan(cham),'chamonix',now).metrics.runsOpen,9);
 assert.throws(()=>p.parseLumiplan(lumiplan(cham.slice(1)),'chamonix',now));
});
test('Diavolezza only uses its six named numbered slopes, ignores Lagalb, not entire Engadin',()=>{
 const row=(id,n,st)=>`<tr><td><span data-label="Nr.">${id}</span></td><td>${n}</td><td><span class="status">${st}</span></td></tr>`;
 const html='<table>'+['01','2a','2b','03','04','05','21'].map((id,i)=>row(id,i===1?'Diavolezza Gletscher':'Run '+id,i===6?'Open':i===0?'Open':'Out of service')).join('')+'</table>';
 assert.deepEqual(p.parseDiavolezza(html,now).metrics,{runsOpen:1,runsTotal:6});
 assert.throws(()=>p.parseDiavolezza(html.replace('data-label="Nr.">05','data-label="Nr.">25'),now));
});
test('Diavolezza wind/cold closures count closed; full exact lift labels required',()=>{
 const row=(id,n,st)=>`<tr><td><span data-label="Nr.">${id}</span></td><td>${n}</td><td><span class="status">${st}</span></td></tr>`;
 const lifts=(name,type,st)=>`<div><p class="margin-bottom-none">${name}<br><span class="description color-gray">${type}</span></p></div><div class="small-4"><p class="status text-right medium-text-left">${st}</p></div>`;
 const liftHtml=lifts('Diavolezza','LSB','Open')+lifts('Diavolezzafirn','SSB 4','Closed danger of wind/colde')+lifts('Zauberteppich Alp Bondo','Magic Carpet','Closed due tu atmosphere')+lifts('Ponylift Diavolezza','Pony','Open')+lifts('Lagalb','LSB','Open');
 const html=liftHtml+'<table>'+['01','2a','2b','03','04','05'].map((id,i)=>row(id,i===1?'Diavolezza Gletscher':'Run '+id,i===0?'Open':'Closed danger of wind/colde')).join('')+'</table>';
 assert.deepEqual(p.parseDiavolezza(html,now).metrics,{runsOpen:1,runsTotal:6,liftsOpen:2,liftsTotal:4});
 assert.deepEqual(p.parseDiavolezza(html.replace('>Open</p>','>Open tomorrow</p>'),now).metrics,{runsOpen:1,runsTotal:6});
 assert.deepEqual(p.parseDiavolezza(html+liftHtml,now).metrics,{runsOpen:1,runsTotal:6});
 assert.throws(()=>p.parseDiavolezza(html.replace('>Closed danger of wind/colde</span>','>Unknown status</span>'),now),/Unknown European operation status/);
});
test('Lech complete region tables use stable ids, exclude ski routes and fail if load-more remains',()=>{
 const row=(id,type)=>`<tr><td headers="liveInfoTable-name">Facility ${id}</td><td headers="liveInfoTable-state">open</td><td headers="liveInfoTable-type">${type}</td><td><button data-url="x?focus=R_${id}_group"></button></td></tr>`;
 const slopes={success:true,html:Array.from({length:21},(_,i)=>row(i,i===20?'ski route':'slope')).join('')};
 const lifts={success:true,html:Array.from({length:10},(_,i)=>row(i,'Cable car')).join('')};
 assert.deepEqual(p.parseLech(slopes,lifts,now).metrics,{runsOpen:20,runsTotal:20,liftsOpen:10,liftsTotal:10});
 assert.throws(()=>p.parseLech({...slopes,html:slopes.html+'<button>show more</button>'},lifts,now));
});
test('Dolomiti access challenge or unspecified region does not qualify',()=>assert.throws(()=>p.parseDolomiti('<html>403 Forbidden</html>',now)));
test('existing Vail lift summary is separate from trail inventory and summer zero is not lift access',()=>{
 const html='<div class="terrain_summary__tab_main" data-terrain-status-id="lifts"><div class="terrain_summary__circle" data-open="3" data-total="10"></div></div>';
 assert.equal(summarizeVailTerrain({GroomingAreas:[{Trails:[{Id:1,IsOpen:true}]}]},html).liftsOpen,3);
 assert.equal(summarizeVailTerrain({GroomingAreas:[{Trails:[]}]},html).liftsOpen,undefined);
});
test('all fourteen European destinations are canonical official configurations',async()=>{
 const es=collectionEntries(JSON.parse(await fs.readFile(new URL('../data/resort-condition-sources.json',import.meta.url))));
 assert.equal([...es.values()].filter(e=>e.adapter==='europe-terrain').length,14);
});

test('Mtnfeed lift counts require reconciled member rosters and recent change evidence',()=>{
 const r={Name:'Test',LastUpdate:stamp,SnowReport:{LastUpdate:stamp,TotalOpenLifts:1,TotalLifts:2,TotalOpenTrails:1,TotalTrails:1,AllMountain:{}},MountainAreas:[{Trails:[{StatusEnglish:'open',UpdateDate:stamp,Difficulty:'Blue',Grooming:'No'}],Lifts:[{Id:1,Name:'Lift one',StatusEnglish:'open',UpdateDate:stamp},{Id:2,Name:'Lift two',StatusEnglish:'closed',UpdateDate:stamp}]}]};
 const options={parseTime:x=>x,parseDepth:()=>null,winter:true,now};
 const result=parseMtnfeedPayload({Resorts:[r]},options);assert.equal(result.metrics.liftsOpen,1);assert.equal(result.metrics.liftsTotal,2);
 const expected=structuredClone(r);expected.SnowReport.TotalOpenLifts=2;expected.MountainAreas[0].Lifts[0].StatusEnglish='scheduled';assert.equal(parseMtnfeedPayload({Resorts:[expected]},options).metrics.liftsOpen,0);
 const bad=structuredClone(r);bad.MountainAreas[0].Lifts.pop();assert.equal(parseMtnfeedPayload({Resorts:[bad]},options).metrics.liftsOpen,undefined);
 assert.equal(parseMtnfeedPayload({Resorts:[r]},{...options,winter:false}).metrics.liftsOpen,null);
});
test('alternate Val d’Isère server-rendered page counts scoped alpine status, not forecast or fun zones',()=>{
 const row=(n,st,icon)=>`<li class="item"><span class="${icon}"></span><span class="title">${n}</span><span class="status closed">${st}</span></li>`;
 const html='Opening of slopes and lifts'+['GRANDE MOTTE','TOVIERE','PALET','AIGUILLE PERCEE'].map(a=>`<span class="sector-name">${a}</span><div class="valnum pistes"><span class="val">2/2</span></div><div class="valnum remontees"><span class="val">1/1</span></div><ul class="sector-content list-unstyled">${row('A','Open','wicon-009-station-ski-alpin')}${row('B','Coming soon','wicon-009-station-ski-alpin')}${row('Park','Open','wicon-snowpark')}</ul><ul class="sector-content list-unstyled">${row('Chair','Closed','lift')}</ul>`).join('');
 assert.deepEqual(p.parseTignesValSSR(html,'tignes',now).metrics,{runsOpen:4,runsTotal:8,liftsOpen:0,liftsTotal:4});
 assert.throws(()=>p.parseTignesValSSR(html.replace('TOVIERE','PALET'),'tignes',now));
});
test('Kitz alternate official tourism summary provides only lifts, not assumed run counts',()=>{
 const r=p.parseKitzAlternate('KitzSki ski area <div class="openlifts-description ps-1">56 / 59 now open</div>',now);
 assert.deepEqual(r.metrics,{liftsOpen:56,liftsTotal:59});
 assert.throws(()=>p.parseKitzAlternate('KitzSki ski area <div class="openlifts-description ps-1">60 / 59 now open</div>',now));
});

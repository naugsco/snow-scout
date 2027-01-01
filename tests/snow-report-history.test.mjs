import assert from 'node:assert/strict';
import {test} from 'node:test';
import {historyRow,addSnapshot,reconstructSnowfall,reconstructSnapshot} from '../scripts/snow-report-history.mjs';

const zone='America/Los_Angeles';
const stamp=d=>new Date(Date.UTC(2026,11,28+d,14)).toISOString();
function report(d,total,snow24h,snow48h=null,snow72h=null,patch={}){
  const at=stamp(d);
  return {adapter:'vail',snowSourceKind:'reported',snowStatus:'ready',snowReportedAt:at,checkedAt:at,
    sources:{conditions:'https://resort.example/report'},metrics:{snow24h,snow48h,snow72h},
    seasonSnowfall:{source:'resort',reportedAt:at,inches:total,modelCheckFrom:'2026-09-'+(25+d)},...patch};
}
const prior=[report(0,100,0),report(1,114,14),report(2,131,17,31)];
const current=report(3,150,19,36);
const rows=prior.map(r=>historyRow(r,zone));
test('reconstructs 72h using three direct consecutive daily amounts and published 48h',()=>{
  const r=reconstructSnowfall(current,rows,zone);
  assert.equal(r.metrics.snow72h,50);assert.equal(r.metrics.snow48h,36);
  assert.deepEqual(Object.keys(r.snowfallReconstruction.windows),['snow72h']);
  assert.deepEqual(r.snowfallReconstruction.windows.snow72h.reportDays,['2026-12-29','2026-12-30','2026-12-31']);
  assert.match(r.note,/Approximate report-day totals/);
});
test('reconstructs missing 48h only when direct 72h agrees, and both if absent',()=>{
  const a=reconstructSnowfall(report(3,150,19,null,50),rows,zone);
  assert.equal(a.metrics.snow48h,36);assert.equal(a.metrics.snow72h,50);
  assert.equal(reconstructSnowfall(report(3,150,19,null,49),rows,zone).metrics.snow48h,null);
  const b=reconstructSnowfall(report(3,150,19),rows,zone);
  assert.deepEqual([b.metrics.snow48h,b.metrics.snow72h],[36,50]);
});
test('no direct reports overwritten and no missing day, duplicate, reset or source mismatch accepted',()=>{
  assert.equal(reconstructSnowfall(report(3,150,19,36,50),rows,zone).snowfallReconstruction,undefined);
  for(const badRows of [rows.slice(1),[rows[0],rows[1],rows[1]],rows.map(r=>({...r,source:'other'})),rows.map(r=>({...r,season:'2025'})),rows.map(r=>({...r,total:r.total+10}))]){
    assert.equal(reconstructSnowfall(current,badRows,zone).metrics.snow72h,null);
  }
  assert.equal(reconstructSnowfall(report(3,150,19,35),rows,zone).metrics.snow72h,null);
});
test('daily revisions are reconciled against observed season counters and ambiguous chains withheld',()=>{
  const conflicting=historyRow(report(1,114,16),zone);
  assert.equal(reconstructSnowfall(current,[...rows,conflicting],zone).metrics.snow72h,50);
  // When multiple independent paths produce distinct day sums, don't pick arbitrarily.
  const alt0=historyRow(report(0,99,0),zone),alt1=historyRow(report(1,114,15),zone);
  // No direct prior 48h for this scenario, so both paths are internally valid.
  const no48=historyRow(report(2,131,17),zone);
  assert.equal(reconstructSnowfall(current,[rows[0],alt0,rows[1],alt1,no48],zone).metrics.snow72h,null);
});
test('stale, modeled, missing or mismatched season counter snapshots cannot become official history',()=>{
  for(const r of [report(3,150,19,null,null,{snowSourceKind:'model'}),report(3,150,19,null,null,{snowStatus:'stale'}),
      report(3,150,19,null,null,{seasonSnowfall:null}),report(3,150,19,null,null,{checkedAt:'2027-01-05T00:00:00Z'}),
      report(3,150,19,null,null,{seasonSnowfall:{source:'resort',reportedAt:stamp(2),inches:150,modelCheckFrom:'2026-09-25'}})]){
    assert.equal(historyRow(r,zone),null);
  }
  assert.equal(historyRow(current,null),null);
});
test('archive deduplicates repeated reports and never treats reconstructed readings as direct',()=>{
  const f={test:{timezone:zone,weatherLocation:{latitude:40}}};
  const snapshot={generatedAt:stamp(3),resorts:{test:current}};
  const h=addSnapshot(null,snapshot,f);
  const repeated=addSnapshot(h,snapshot,f);
  assert.equal(repeated.resorts.test.length,1);
  const derived=reconstructSnowfall(current,rows,zone);
  const hr=historyRow(derived,zone);assert.equal(hr.snow72h,null);
  const output=reconstructSnapshot(snapshot,{resorts:{test:rows}},f);
  assert.equal(output.resorts.test.metrics.snow72h,50);
  assert.equal(output.generatedAt,snapshot.generatedAt);
});

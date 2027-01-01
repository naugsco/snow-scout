import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutHeatmap, heatColor, rankResorts, metricValue, snowScore } from '../js/heatmap-metrics.js';

test('missing metrics remain distinct from zero and sort after known values', () => {
  const resorts = [
    { name: 'Missing', metrics: { snow24h: null } },
    { name: 'Zero', metrics: { snow24h: 0 } },
    { name: 'Fresh', metrics: { snow24h: 12 } }
  ];
  assert.deepEqual(rankResorts(resorts, 'snow24h').map((row) => row.value), [12, 0, null]);
  assert.equal(metricValue({ metrics: { snow24h: -1 } }, 'snow24h'), null);
  assert.equal(snowScore({ forecast72h: 10, snow24h: null, daysSinceSnow: 0 }), null);
  assert.ok(Math.abs(snowScore({ forecast72h: 10 }, {version:1,status:'ok',hours:336,snowfallInches:8,creditInches:4}) - 16.4) < 1e-10);
});

test('the color scale is orange to white to blue; equal values are neutral and missing is separate', () => {
  assert.equal(heatColor(0, 0, 100).background, 'rgb(243, 154, 80)');
  assert.equal(heatColor(50, 0, 100).background, 'rgb(241, 244, 247)');
  assert.equal(heatColor(100, 0, 100).background, 'rgb(37, 137, 239)');
  assert.equal(heatColor(0, 0, 0).background, 'rgb(241, 244, 247)');
  assert.notEqual(heatColor(null, 0, 100).background, heatColor(0, 0, 100).background);
});

test('treemap fills desktop/mobile canvases without overlaps, including all-zero and missing values', () => {
  assert.deepEqual(layoutHeatmap([{ value: 2 }], 0, 600), []);
  for (const count of [1, 2, 20, 105]) {
    for (const [width, height] of [[1465, 690], [366, 960], [366, 6300]]) {
      for (const kind of ['mixed', 'zero']) {
        const rows = Array.from({ length: count }, (_, i) => ({ resort: { id: i }, value: kind === 'zero' ? 0 : i % 7 === 0 ? null : count - i }));
        const rects = layoutHeatmap(rows, width, height);
        assert.equal(rects.length, count);
        const area = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
        assert.ok(Math.abs(area - width * height) < 0.0001);
        for (let i = 0; i < rects.length; i++) {
          const a = rects[i];
          assert.ok(a.width > 0 && a.height > 0);
          assert.ok(a.x >= -0.0001 && a.y >= -0.0001 && a.x + a.width <= width + 0.0001 && a.y + a.height <= height + 0.0001);
          for (let j = i + 1; j < rects.length; j++) {
            const b = rects[j];
            const overlapWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
            const overlapHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
            assert.ok(overlapWidth < 0.0001 || overlapHeight < 0.0001);
          }
        }
      }
    }
  }
});


test('Powder Alert reserves readable row height without overlaps or gaps',()=>{
  for(const [width,height] of [[1000,820],[366,1560]]) {
    const rows=Array.from({length:12},(_,i)=>({value:52-i*4}));
    const rects=layoutHeatmap(rows,width,height,{minRowHeight:220});
    assert.ok(rects.every(rect=>rect.height>=220));
    assert.ok(Math.abs(rects.reduce((sum,rect)=>sum+rect.width*rect.height,0)-width*height)<.0001);
    assert.ok(rects.every(rect=>rect.x>=0&&rect.y>=0&&rect.x+rect.width<=width+.0001&&rect.y+rect.height<=height+.0001));
  }
});

test('base depth ranks resort reports ahead of model estimates, with unknown values last', () => {
  const resort = (name, baseDepth, kind) => ({ name, metrics: { baseDepth }, liveConditionsKind: kind });
  const ranked = rankResorts([
    resort('Model deep', 40, 'model'), resort('Unknown', null, 'reported'),
    resort('Reported shallow', 12, 'reported'), resort('Reported deep', 36, 'reported'), resort('Model zero', 0, 'model')
  ], 'baseDepth');
  assert.deepEqual(ranked.map((row) => row.resort.name), ['Reported deep', 'Reported shallow', 'Model deep', 'Model zero', 'Unknown']);
  // Other metrics keep plain value order regardless of source.
  const fresh = rankResorts([{ name: 'M', metrics: { snow24h: 9 }, liveConditionsKind: 'model' }, { name: 'R', metrics: { snow24h: 3 }, liveConditionsKind: 'reported' }], 'snow24h');
  assert.deepEqual(fresh.map((row) => row.resort.name), ['M', 'R']);
});

test('model base depths are muted: minimum tile size and outside the scale, even when largest', async () => {
  const { isMutedRow } = await import('../js/heatmap-metrics.js');
  const reported = { resort: { liveConditionsKind: 'reported' }, value: 50 };
  const model = { resort: { liveConditionsKind: 'model' }, value: 62.6 };
  assert.equal(isMutedRow(model, 'baseDepth'), true);
  assert.equal(isMutedRow(reported, 'baseDepth'), false);
  assert.equal(isMutedRow({ ...model, value: null }, 'baseDepth'), false);
  assert.equal(isMutedRow(model, 'snow24h'), false, 'other metrics are never muted');
  const rects = layoutHeatmap([{ ...reported, muted: false }, { ...reported, value: 10, muted: false }, { ...model, muted: true }], 300, 100);
  assert.ok(rects[2].width * rects[2].height < rects[0].width * rects[0].height, 'model tile is smaller than the top report');
});


test('runs open ranks by percentage and requires valid open and total counts', () => {
  const resort = (name, runsOpen, runsTotal) => ({ name, metrics: { runsOpen, runsTotal } });
  const rows = rankResorts([resort('Large', 40, 100), resort('Small', 9, 10),
    resort('Closed', 0, 20), resort('Missing total', 4, null), resort('Zero total', 0, 0),
    resort('Missing open', null, 10), resort('Invalid', 11, 10)], 'runsOpen');
  assert.deepEqual(rows.slice(0, 3).map(row => [row.resort.name, row.value]),
    [['Small', 90], ['Large', 40], ['Closed', 0]]);
  assert.ok(rows.slice(3).every(row => row.value === null));
});

test('lifts open heatmap requires both current official counts, not a raw count or an inferred zero', async () => {
  const { liftPercentage, liftTileStatus, metricColorRange, HEATMAP_METRICS } = await import('../js/heatmap-metrics.js');
  const resort=(name,liftsOpen,liftsTotal,liveTerrainStatus='ready')=>({name,liveTerrainStatus,metrics:{liftsOpen,liftsTotal}});
  const positive=resort('Large',40,80);
  const all=resort('All',6,6);
  const zero=resort('Closed now',0,8);
  const missing=[
    resort('Missing denominator',7,null),resort('Missing numerator',null,15),resort('Zero denominator',0,0),
    resort('Invalid numerator',9,8),resort('Negative',-1,5),resort('Fractional',1.5,5),
    resort('Stale',4,5,'stale'),resort('Summer',0,6,'seasonally-unavailable'),resort('Failed',0,6,'error')
  ];
  assert.equal(liftPercentage(positive),50);
  assert.equal(liftPercentage(all),100);
  assert.equal(liftPercentage(zero),0);
  assert.equal(liftTileStatus(positive),'40 of 80 lifts');
  assert.equal(liftTileStatus(zero),'0 of 8 lifts');
  for(const r of missing){assert.equal(liftPercentage(r),null,r.name);assert.equal(liftTileStatus(r),'No information found',r.name);}
  const ranked=rankResorts([...missing,positive,zero,all],'liftsOpen');
  assert.deepEqual(ranked.slice(0,3).map(r=>r.value),[100,50,0]);
  assert.ok(ranked.slice(3).every(r=>r.value===null));
  assert.deepEqual(metricColorRange('liftsOpen',[50,100]),[0,100]);
  assert.deepEqual(metricColorRange('liftsOpen',[]),[0,100]);
  assert.notEqual(heatColor(0,...metricColorRange('liftsOpen',[0])).background,heatColor(null,0,100).background);
  assert.equal(HEATMAP_METRICS.findIndex(m=>m.id==='liftsOpen'),HEATMAP_METRICS.findIndex(m=>m.id==='runsOpen')+1);
});

test('legacy lift-filter links select the replacement metric without filtering away resorts', async()=>{
  const previous=globalThis.location;
  try{
    globalThis.location={hash:'#sort=powderAlert&lifts=open&region=north-america'};
    const {parseHash}=await import('../js/router.js');
    const parsed=parseHash([]);
    assert.equal(parsed.sortMode,'liftsOpen');
    assert.equal(parsed.regionFilter,'north-america');
    assert.equal('liftFilter' in parsed,false);
    globalThis.location={hash:'#sort=liftsOpen'};
    assert.equal(parseHash([]).sortMode,'liftsOpen');
  }finally{globalThis.location=previous;}
});

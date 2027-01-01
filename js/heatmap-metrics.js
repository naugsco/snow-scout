import { currentSnowfall } from './season-snowfall.js?v=20261121-season-reports';

import { isQualityMetric, qualityAssessment } from './snow-quality.js?v=20270101-snow-reconstruction';

import { isFresh } from './condition-data.js?v=20270101-lift-percentage';
import { preservationCredit } from './snow-preservation.js?v=20261109-preservation';
import { forecastIsCurrent } from './weather-data.js?v=20261109-powder-alert';

import { powderAlert } from './powder-alert.js?v=20261109-powder-alert';

export const HEATMAP_METRICS = [
  { id: 'snow48h', label: 'Recent snow', period: '48h', icon: 'cloud-snow', caption: 'last 48h', description: '48-hour snowfall' },
  { id: 'season', label: 'Total snowfall', period: 'Season', icon: 'layers', caption: 'season to date', description: 'Season snowfall · Resort reports, model estimate where none' },
  { id: 'baseDepth', label: 'Base depth', period: 'Snow on ground', icon: 'mountain-snow', caption: 'base depth', description: 'Base depth · Resort reports first, then model estimates' },
  { id: 'snow24h', label: 'Most fresh', period: '24h', icon: 'snowflake', caption: 'last 24h', description: '24-hour snowfall' },
  { id: 'forecast72h', label: 'Biggest forecast', period: 'Next 72h', icon: 'cloud', caption: 'next 72h', description: 'Forecast snowfall · Next 72 hours' },
  { id: 'score', label: 'Snow potential', period: 'Snow + forecast', icon: 'sparkles', caption: 'potential score', description: 'Preserved snow + 72-hour forecast' },
  { id: 'bestToday', label: 'Best today', period: 'Verified open', icon: 'snowflake', caption: 'points · experimental', description: 'Weather-adjusted snow · Verified open terrain' },
  { id: 'powderAlert', label: 'Powder Alert', period: 'Snow + arrival', icon: 'snowflake', caption: 'Powder Alert score', description: '6″+ forecast days · Sooner snow ranks higher' },
  { id: 'runsOpen', label: 'Runs open', period: '% of runs', icon: 'mountain', caption: 'runs open', description: 'Percentage of ski runs reported open' },
  { id: 'liftsOpen', label: 'Lifts open', period: '% of lifts', icon: 'cable-car', caption: 'lifts open', description: 'Ski lifts reported open · 0–100% of the resort’s lift inventory' }
];

export function snowScore(metrics, preservation) {
  const credit = preservationCredit(preservation);
  if (!Number.isFinite(metrics.forecast72h) || metrics.forecast72h < 0 || credit === null) return null;
  return metrics.forecast72h * 1.1 + credit * 1.35;
}

// A percentage requires both current official winter counts, from the same inventory.
export function liftPercentage(resort) {
  const { liftsOpen, liftsTotal } = resort?.metrics || {};
  return resort?.liveTerrainStatus === 'ready' && Number.isInteger(liftsOpen) && liftsOpen >= 0 &&
    Number.isInteger(liftsTotal) && liftsTotal > 0 && liftsOpen <= liftsTotal
    ? liftsOpen / liftsTotal * 100 : null;
}

export function liftTileStatus(resort) {
  const percent = liftPercentage(resort);
  if (percent !== null) return `${resort.metrics.liftsOpen} of ${resort.metrics.liftsTotal} lifts`;
  return 'No information found';
}

// Use the same absolute palette for any set of filtered resorts, so 0% and 100%
// never swap colors or look neutral simply because all visible reports match.
export function metricColorRange(metric, values) {
  return metric === 'liftsOpen' ? [0, 100] : [Math.min(...values), Math.max(...values)];
}

export function metricValue(resort, metric, catalog = null) {
  if (metric === 'liftsOpen') return liftPercentage(resort);
  if (metric === 'runsOpen') {
    const { runsOpen, runsTotal } = resort.metrics;
    return Number.isFinite(runsOpen) && runsOpen >= 0 && Number.isFinite(runsTotal) && runsTotal > 0 && runsOpen <= runsTotal
      ? runsOpen / runsTotal * 100 : null;
  }
  if (metric === 'powderAlert') return powderAlert(resort.liveForecast).score;
  if (metric === 'season') return currentSnowfall(resort, catalog).total;
  if (metric === 'score') return forecastIsCurrent(resort.liveForecast) && isFresh(resort.liveForecast?.snowPreservation?.asOf)
    ? snowScore({forecast72h:resort.liveForecast.forecast72h},resort.liveForecast.snowPreservation) : null;
  if (isQualityMetric(metric)) return qualityAssessment(resort, metric).value;
  const value = resort.metrics[metric];
  return Number.isFinite(value) && value >= 0 ? value : null;
}

// Base depth: resort-reported values rank ahead of model snow depth, which can be far off
// (one grid point, no grooming or snowmaking); unknown values come last.
const sourceTier = (row, metric) => metric !== 'baseDepth' ? 0
  : row.value === null ? 2 : row.resort.liveConditionsKind === 'model' ? 1 : 0;

// Model base depths stay visible but are kept out of the size and color scale, so a model
// value cannot look like the leading resort report.
export const MUTED_TILE_COLOR = { background: '#3a4757', foreground: '#dbe5f0' };
export function isMutedRow(row, metric) {
  return metric === 'baseDepth' && row.value !== null && row.resort?.liveConditionsKind === 'model';
}

export function rankResorts(list, metric, catalog) {
  return list.map((resort) => ({ resort, value: metricValue(resort, metric, catalog) }))
    .filter(row => (!isQualityMetric(metric) && metric !== 'powderAlert') || row.value !== null)
    .sort((a, b) => {
      const tier = sourceTier(a, metric) - sourceTier(b, metric);
      if (tier) return tier;
      if (a.value === null) return b.value === null ? a.resort.name.localeCompare(b.resort.name) : 1;
      if (b.value === null) return -1;
      return b.value - a.value || a.resort.name.localeCompare(b.resort.name);
    });
}

// White is the midpoint; unknown values use a separate neutral surface.
export function heatColor(value, minimum, maximum) {
  if (value === null) return { background: '#263342', foreground: '#c4d3e5' };
  const t = maximum > minimum ? Math.max(0, Math.min(1, (value - minimum) / (maximum - minimum))) : 0.5;
  const stops = [[243, 154, 80], [241, 244, 247], [37, 137, 239]];
  const [a, b] = t <= 0.5 ? [stops[0], stops[1]] : [stops[1], stops[2]];
  const fraction = t <= 0.5 ? t * 2 : (t - 0.5) * 2;
  const rgb = a.map((channel, i) => Math.round(channel + (b[i] - channel) * fraction));
  return { background: `rgb(${rgb.join(', ')})`, foreground: t > 0.83 ? '#fff' : '#0b1b35' };
}

// A row treemap: contiguous rectangles fill the canvas, with a minimum area
// for low/zero/missing values so every displayed resort remains readable.
export function layoutHeatmap(rows, width, height, { minRowHeight = 0 } = {}) {
  if (!rows.length || width <= 0 || height <= 0) return [];
  const known = rows.filter((row) => !row.muted).map((row) => row.value).filter(Number.isFinite);
  const minimum = Math.min(0, ...known);
  const maximum = Math.max(1, ...known) - minimum;
  const weights = rows.map((row) => row.value === null || row.muted ? maximum * 0.28 : Math.max(row.value - minimum, maximum * 0.28));
  const rowCount = Math.max(1, Math.min(rows.length, Math.round(Math.sqrt(rows.length * height / width * 1.35)), minRowHeight ? Math.max(1,Math.floor(height/minRowHeight)) : rows.length));
  const reservedHeight = Math.min(minRowHeight,height/rowCount);
  const groups = [];
  let cursor = 0;
  for (let i = 0; i < rowCount; i++) {
    const remaining = rows.length - cursor;
    const count = i === rowCount - 1 ? remaining : Math.max(1, Math.round(remaining / (rowCount - i) * (0.78 + i / rowCount * 0.3)));
    groups.push({ start: cursor, count, weight: weights.slice(cursor, cursor + count).reduce((sum, value) => sum + value, 0) });
    cursor += count;
  }
  const total = weights.reduce((sum, value) => sum + value, 0);
  let y = 0;
  return groups.flatMap((group, groupIndex) => {
    const h = groupIndex === groups.length - 1 ? height - y : reservedHeight + (height-reservedHeight*rowCount) * group.weight / total;
    let x = 0;
    const rects = rows.slice(group.start, group.start + group.count).map((row, i) => {
      const w = i === group.count - 1 ? width - x : width * weights[group.start + i] / group.weight;
      const rect = { ...row, x, y, width: w, height: h };
      x += w;
      return rect;
    });
    y += h;
    return rects;
  });
}

import { renderDetailPanel, setActiveTab } from './detail-panel.js?v=20270101-southern-operations';
import { state, saveFavorites } from './state.js?v=20270101-southern-operations';
import { resorts } from './resorts.js?v=20270101-southern-operations';
import { loadOptionalSourceData, loadLiveForecastForResort } from './data-loader.js?v=20270101-southern-operations';
import { mountainUrl } from './mountain-config.js?v=20261021-sources-verified';
import { DEFAULT_WEBCAM_PAGES } from './constants.js?v=20261225-sierra';
import { webcamPages } from './utils.js?v=20261106-mountain-weather';
import { bindWeatherControls } from './weather-controls.js?v=20261204-buffered-weather';
import { hydrateIcons } from './ui-icons.js?v=20261021-sources-verified';
import { mountainConfig, mountainSlug } from './mountain-config.js?v=20261021-sources-verified';
import { createMountain } from './painted-mountain.js?v=20261204-buffered-weather';
import { trailLegend } from './trail-style.js?v=20261021-sources-verified';

hydrateIcons();

const el = id => document.getElementById(id);
const requested = new URLSearchParams(location.search).get('resort');
const resort = resorts.find(item => mountainSlug(item.name) === requested);
const card = el('detail-overlay');
document.querySelector('.mountain-app').insertBefore(card, document.querySelector('.map-view'));
let arrived = false;
let cardOpen = true;
function refreshDetails() { if (arrived && cardOpen) renderDetailPanel(); }
function openDetails() {
  if (!resort) return;
  cardOpen = true;
  state.selectedId = resort.id;
  refreshDetails();
}
function closeDetails() {
  cardOpen = false;
  card.style.display = 'none';
  el('resort-details').focus();
}
el('detail-close').addEventListener('click', closeDetails);
el('detail-favorite').addEventListener('click', () => {
  if (state.favorites.has(resort.id)) state.favorites.delete(resort.id);
  else state.favorites.add(resort.id);
  saveFavorites(); refreshDetails();
});
document.querySelectorAll('.tab-btn').forEach(button => button.addEventListener('click', () => setActiveTab(button.dataset.tab)));
el('resort-details').addEventListener('click', event => { event.preventDefault(); openDetails(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && cardOpen) closeDetails(); });
matchMedia('(min-width: 1100px)').addEventListener('change', refreshDetails);
let map, config, mode = 'orbit', liftsVisible = true;

function fail(message) {
  console.error('Painted mountain:', message);
  el('loading').hidden = true;
  el('mountain-error').hidden = false;
  el('mountain-error').querySelector('p').textContent = message;
  el('mountain-view').dataset.error = message;
}

function chooseMode(value) {
  mode = value;
  map.setMode(value);
  el('orbit').setAttribute('aria-pressed', value === 'orbit');
  el('tilt').setAttribute('aria-pressed', value === 'tilt');
  el('map-hint').querySelector('span').textContent = `${value === 'orbit' ? 'Drag to rotate' : 'Drag to tilt'} · Scroll to zoom`;
}

function update(patch) {
  if (patch.arrived) { arrived = true; openDetails(); }
  if (patch.ready) {
    el('loading').hidden = true;
    document.querySelectorAll('button[disabled]').forEach(button => { button.disabled = false; });
    el('mountain-area').disabled = false;
    el('mountain-view').dataset.ready = 'true';
    el('map-status').textContent = config.trailsUrl
      ? `${patch.runCount} mapped trail segments and ${patch.liftCount} lift segments loaded. Community mapping may be incomplete.`
      : 'Painted terrain loaded. Mapped trails and lifts are not available for this resort yet.';
  }
  if (patch.view) {
    el('mountain-name').textContent = resort.name.toUpperCase();
    el('mountain-description').textContent = config.trailsUrl ? 'Painted winter terrain · Real terrain & mapped trails' : 'Painted winter terrain · Trail overlay unavailable';
    el('area-picker').hidden = !config.views.length;
    el('coverage-info').hidden = false;
    el('trail-legend').hidden = !config.trailsUrl;
    el('coverage-note').hidden = Boolean(config.trailsUrl);
  }
  if ('selection' in patch) {
    el('trail-selection').hidden = !patch.selection;
    if (patch.selection) {
      const selection = patch.selection;
      el('trail-selection').querySelector('span').textContent = selection.kind === 'lift' ? 'MAPPED LIFT' : `${selection.difficulty || 'unrated'} RUN`.toUpperCase();
      el('trail-selection').querySelector('strong').textContent = selection.name || 'Unnamed mapped route';
    }
  }
}

el('reload').addEventListener('click', () => location.reload());
el('close-trail').addEventListener('click', () => update({selection: null}));
el('orbit').addEventListener('click', () => { chooseMode('orbit'); map.rotate(); });
el('tilt').addEventListener('click', () => { chooseMode('tilt'); map.tilt(); });
el('reset').addEventListener('click', () => { chooseMode('orbit'); map.reset(); });
el('zoom-in').addEventListener('click', () => map.zoom(0.8));
el('zoom-out').addEventListener('click', () => map.zoom(1.25));
el('lifts').addEventListener('click', () => {
  liftsVisible = !liftsVisible;
  map.showLifts(liftsVisible);
  el('lifts').setAttribute('aria-pressed', liftsVisible);
});
el('mountain-area').addEventListener('change', async () => {
  el('mountain-area').disabled = true;
  update({selection: null});
  try {
    await map.focusArea(el('mountain-area').value);
    chooseMode('orbit');
    liftsVisible = true;
    el('lifts').setAttribute('aria-pressed', true);
  } catch (error) {
    fail(error.message);
  } finally {
    el('mountain-area').disabled = false;
  }
});

if (!resort) {
  fail('Choose a resort from Snow Scout to open its 3D mountain.');
} else {
  state.selectedId = resort.id;
  Object.assign(webcamPages, DEFAULT_WEBCAM_PAGES);
  loadOptionalSourceData(refreshDetails);
  loadLiveForecastForResort(resort, refreshDetails).catch(error => console.error('Resort forecast:', error.message));
  config = mountainConfig(resort);
  document.title = `${resort.name} in 3D — Snow Scout`;
  el('resort-details').href = `./#resort=${encodeURIComponent(mountainSlug(resort.name))}`;
  el('close-mountain').href = el('resort-details').href;
  el('osm-credit').hidden = !config.trailsUrl;
  if (config.coverage.source === 'OpenSkiData') {
    el('osm-credit').href = 'https://www.openskidata.org/#license';
    el('osm-credit').textContent = "OpenSkiData / OpenSkiMap.org · © OpenStreetMap contributors (ODbL) · Skimap.org · Who's On First · © Mapterhorn";
  }
  for (const view of config.views.slice().sort((a,b)=>a.name.localeCompare(b.name))) {
    const option = document.createElement('option');
    option.value = view.id;
    option.textContent = view.name;
    el('mountain-area').appendChild(option);
  }
  el('coverage-counts').textContent = `${config.coverage.trails.toLocaleString()} trail segments · ${config.coverage.lifts.toLocaleString()} lift segments`;
  el('mapped-areas').textContent = `Mapped areas: ${config.coverage.areas.map(area=>area.name).join(' · ')}. ${config.coverage.note}`;
  el('coverage-date').textContent = `Source: ${config.coverage.source}. Map snapshot: ${config.coverage.timestamp.slice(0,10)}.`;
  el('download-trails').href = config.trailsUrl;
  el('trail-legend').querySelectorAll(':scope > span').forEach(span=>span.remove());
  for (const [name, icon] of trailLegend(config.convention)) {
    const item = document.createElement('span');
    const image = document.createElement('img');
    image.className = 'icon'; image.alt = '';
    image.src = `assets/mountain-icons/${icon}`;
    item.append(image, document.createTextNode(name));
    el('trail-legend').insertBefore(item, el('lifts'));
  }
  update({view: 'resort'});
  createMountain(el('mountain-view'), update, fail, config, {
    flyIn: new URLSearchParams(location.search).get('fly') === '1',
    resorts,
    onResortSelect: selected => {
      if (selected.id === resort.id) { openDetails(); return; }
      location.assign(`${mountainUrl(selected)}&fly=1`);
    }
  })
    .then(instance => {
      map = instance;
      bindWeatherControls(map.weather, document, ids => map.setWeatherVisible(ids.size > 0 && map.weather.getLayerOpacity() > 0));
    })
    .catch(error => fail(error.message));
  window.addEventListener('pagehide', () => { if (map) { map.destroy(); map = null; } });
  // Recreate the WebGL viewer when returning through the browser's back cache.
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}

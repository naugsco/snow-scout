import { WEATHER_CONFIG } from './weather-config.js?v=20261106-weather-backend';
import { createWeatherTileLoader } from './weather-tile-loader.js?v=20261204-buffered-weather';
import { weatherTilePlan, composeWeatherImage, weatherImageProvider } from './weather-imagery.js?v=20261204-buffered-weather';

const channels = new Map();
const radarLoader = createWeatherTileLoader({ spacingMs: 100, limit: 90 });
let radarBlockedUntil = 0;
const OVERVIEW = weatherTilePlan();
const OWM_LAYERS = { clouds: 'clouds_new', precipitation: 'precipitation_new', temp: 'temp_new' };
const LABELS = { radar: 'Radar', clouds: 'Clouds', precipitation: 'Precipitation', temp: 'Temperature' };
const CREDITS = {
  radar: '<a href="https://www.rainviewer.com" target="_blank">RainViewer</a>',
  weather: '<a href="https://openweathermap.org" target="_blank">OpenWeatherMap</a>'
};
function weatherChannel(base) {
  if (!channels.has(base)) channels.set(base, { paused: false, listeners: new Set(), loader: createWeatherTileLoader({ spacingMs: 1600, limit: 40, maxBytes: 0 }) });
  return channels.get(base);
}

export function createWeatherLayers(viewer, { weatherApiBase = WEATHER_CONFIG.apiBase,
  loaders, compose = composeWeatherImage, imageProvider = weatherImageProvider } = {}) {
  const channel = weatherChannel(weatherApiBase);
  const weatherTiles = loaders?.weather || channel.loader, radarTiles = loaders?.radar || radarLoader;
  const records = new Map(), images = new Map(), imageTasks = new Map();
  let imageBytes = 0, opacity = 0.6, disposed = false, onFrameChange, onLayerError;
  let radarFrames = [], radarHost = '', radarIndex = -1, requestedIndex = -1;
  let radarTimer = null, refineTimer = null, swapVersion = 0, cameraInMotion = false;
  const notify = () => { if (!disposed) { onFrameChange?.(); viewer.scene?.requestRender?.(); } };
  const owns = (id, record) => !disposed && records.get(id) === record;
  const ignoreAbort = error => error.name === 'AbortError';
  function phase(record, value, loaded = 0, total = 0) {
    record.phase = value; record.loaded = loaded; record.total = total; notify();
  }
  function removeDisplay(layer) { if (layer) viewer.imageryLayers.remove(layer, true); }
  function removeLayer(id) {
    const record = records.get(id);
    if (!record) return;
    records.delete(id); record.abort.abort(); record.detailAbort?.abort(); record.warmAbort?.abort();
    removeDisplay(record.layer); if (record.overview !== record.layer) removeDisplay(record.overview);
    if (id === 'radar') { stopRadarAnimation(); swapVersion++; radarIndex = -1; requestedIndex = -1; }
    notify();
  }
  function onWeatherPaused(message) {
    for (const id of [...records.keys()]) if (id !== 'radar') removeLayer(id);
    onLayerError?.(message); notify();
  }
  channel.listeners.add(onWeatherPaused);
  function fail(id, record, error) {
    if (ignoreAbort(error) || !owns(id, record)) return;
    if (id === 'radar') {
      radarBlockedUntil = Date.now() + 60000;
      removeLayer(id); radarTiles.cancelAll(error);
      onLayerError?.(`${error.message} Radar stopped; wait one minute before retrying.`);
    } else if (!channel.paused) {
      channel.paused = true;
      for (const listener of channel.listeners) listener(`${error.message} Weather requests stopped; check the service before reloading.`);
    }
  }
  async function ensureWeatherService() {
    if (!weatherApiBase) throw new Error('Weather overlays need the controlled weather service. Direct OpenWeather access is disabled.');
    if (channel.paused) throw new Error('Weather overlays paused after a provider error. Wait, then reload to retry.');
    const response = await fetch(`${weatherApiBase}/status`, { cache: 'no-store' });
    if (!response.ok) throw new Error('Controlled weather service is unavailable.');
    const status = await response.json();
    if (!status.enabled) throw new Error(status.message || 'Weather overlays are paused.');
  }
  async function fetchRadarFrames(signal) {
    const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', { cache: 'no-store', signal });
    if (!response.ok) throw new Error(`Radar unavailable (HTTP ${response.status}).`);
    const data = await response.json();
    if (!data.host || !Array.isArray(data.radar?.past) || !data.radar.past.length) throw new Error('Radar returned no observed frames.');
    radarHost = data.host; radarFrames = data.radar.past.map(frame => ({ time: frame.time, path: frame.path }));
    if (Date.now() / 1000 - radarFrames.at(-1).time > 1800) throw new Error('Radar observations are more than 30 minutes old. Please retry later.');
  }
  function tileUrl(id, planTile, index) {
    const { z, x, y } = planTile;
    return id === 'radar' ? `${radarHost}${radarFrames[index].path}/512/${z}/${x}/${y}/6/1_1.png`
      : `${weatherApiBase}/tiles/${OWM_LAYERS[id]}/${z}/${x}/${y}.png`;
  }
  function retainImage(key, image) {
    if (image.expires <= Date.now()) return;
    images.set(key, image); imageBytes += image.blob.size;
    while (images.size > 32 || imageBytes > 8 * 1024 * 1024) {
      const oldest = images.keys().next().value; imageBytes -= images.get(oldest).blob.size; images.delete(oldest);
    }
  }
  function prepareImage(id, record, plan, { index = radarIndex, priority = 0, signal = record.abort.signal, progress = true } = {}) {
    const loader = id === 'radar' ? radarTiles : weatherTiles;
    const urls = plan.tiles.map(tile => tileUrl(id, tile, index));
    urls.forEach(url => loader.promote?.(url, priority));
    const key = id === 'radar' ? `${radarFrames[index].path}/${plan.key}` : null;
    if (key && images.has(key) && images.get(key).expires <= Date.now()) {
      imageBytes -= images.get(key).blob.size; images.delete(key);
    }
    if (key && images.has(key)) {
      const image = images.get(key); images.delete(key); images.set(key, image); return Promise.resolve(image);
    }
    if (key && imageTasks.has(key)) return imageTasks.get(key);
    let loaded = 0;
    if (progress) { record.loaded = 0; record.total = urls.length; notify(); }
    const task = Promise.all(urls.map(url => loader.load(url, { signal, priority }).then(blob => {
      loaded++; if (progress && owns(id, record) && !signal.aborted) { record.loaded = loaded; notify(); } return blob;
    }))).then(async blobs => {
      signal.throwIfAborted(); const image = await compose(plan, blobs); signal.throwIfAborted();
      image.expires = Math.min(...blobs.map(blob => loader.freshUntil(blob)));
      if (key) retainImage(key, image);
      return image;
    }).finally(() => { if (key && imageTasks.get(key) === task) imageTasks.delete(key); });
    if (key) imageTasks.set(key, task);
    return task;
  }
  async function display(id, record, image, valid = () => owns(id, record)) {
    const provider = await imageProvider(image, CREDITS[id === 'radar' ? 'radar' : 'weather']);
    if (!valid()) return null;
    const old = record.layer;
    const index = old ? viewer.imageryLayers.indexOf?.(old) : undefined;
    const layer = viewer.imageryLayers.addImageryProvider(provider, index); layer.alpha = opacity;
    record.layer = layer;
    if (old !== record.overview) removeDisplay(old);
    if (record.overview) record.overview.show = false;
    layer.show = true; notify(); return layer;
  }
  function viewPlan(id) {
    const rectangle = viewer.camera?.computeViewRectangle(viewer.scene.globe.ellipsoid);
    return rectangle ? weatherTilePlan(rectangle, id === 'radar' ? 7 : 6, id === 'radar' ? 4 : 12) : OVERVIEW;
  }
  async function refine(id, record) {
    if (!owns(id, record) || !record.layer || (id === 'radar' && radarTimer)) return;
    const plan = viewPlan(id);
    if (plan.level <= 1 || record.detailKey === plan.key) return;
    record.detailAbort?.abort(); record.detailAbort = new AbortController();
    const signal = AbortSignal.any([record.abort.signal, record.detailAbort.signal]);
    const index = radarIndex; phase(record, 'refining');
    try {
      const image = await prepareImage(id, record, plan, { signal, index, priority: 1 });
      if (signal.aborted || !owns(id, record)) return;
      await display(id, record, image, () => owns(id, record) && !signal.aborted && (id !== 'radar' || radarIndex === index));
      if (!signal.aborted && owns(id, record)) { record.detailKey = plan.key; phase(record, 'ready'); }
    } catch (error) { fail(id, record, error); }
  }
  function scheduleRefinement() {
    clearTimeout(refineTimer);
    if (cameraInMotion || disposed) return;
    refineTimer = setTimeout(() => {
      refineTimer = null;
      for (const [id, record] of records) refine(id, record);
    }, 500);
  }
  function cameraMoving() {
    cameraInMotion = true;
    clearTimeout(refineTimer); refineTimer = null;
    for (const [id, record] of records) {
      record.detailAbort?.abort(); record.detailKey = null;
      if (id !== 'radar' && record.overview) {
        if (record.layer !== record.overview) removeDisplay(record.layer);
        record.layer = record.overview; record.overview.show = true;
      }
      if (record.layer) phase(record, 'ready');
    }
  }
  function cameraStopped() {
    cameraInMotion = false;
    const radar = records.get('radar');
    if (radarTimer && radar) {
      const plan = viewPlan('radar');
      if (plan.key !== radar.targetPlan.key) { swapVersion++; requestedIndex = -1; warmRadar(radar, plan); }
    }
    scheduleRefinement();
  }
  const detachMoveStart = viewer.camera?.moveStart.addEventListener(cameraMoving);
  const detachMoveEnd = viewer.camera?.moveEnd.addEventListener(cameraStopped);

  function warmRadar(record, plan) {
    record.warmAbort?.abort(); record.warmAbort = new AbortController(); record.targetPlan = plan;
    // A warm global timeline keeps playing while a newly selected region loads.
    const overviewReady = radarFrames.every(frame => (images.get(`${frame.path}/${OVERVIEW.key}`)?.expires || 0) > Date.now());
    record.playPlan = overviewReady && plan.key !== OVERVIEW.key ? OVERVIEW : plan;
    const signal = AbortSignal.any([record.abort.signal, record.warmAbort.signal]);
    const warming = [];
    for (let step = 1; step <= radarFrames.length; step++) {
      const index = (radarIndex + step) % radarFrames.length;
      warming.push(prepareImage('radar', record, plan, { index, signal, priority: step === 1 ? 0 : 2, progress: false }));
    }
    Promise.all(warming).then(() => {
      if (owns('radar', record) && !signal.aborted) { record.playPlan = plan; notify(); }
    }, error => fail('radar', record, error));
  }
  async function showRadarFrame(index) {
    const record = records.get('radar');
    if (!record || index < 0 || index >= radarFrames.length) return;
    const version = ++swapVersion; requestedIndex = index; phase(record, record.layer ? 'buffering' : 'loading');
    record.detailAbort?.abort(); record.detailKey = null;
    const plan = radarTimer ? record.playPlan : OVERVIEW;
    const signal = radarTimer ? AbortSignal.any([record.abort.signal, record.warmAbort.signal]) : record.abort.signal;
    try {
      const image = await prepareImage('radar', record, plan, { index, signal });
      const valid = () => owns('radar', record) && !signal.aborted && version === swapVersion;
      if (!valid()) return;
      const layer = await display('radar', record, image, valid);
      if (!layer || !valid()) return;
      radarIndex = index; requestedIndex = -1; phase(record, 'ready');
      if (!radarTimer) scheduleRefinement();
    } catch (error) { if (version === swapVersion) { requestedIndex = -1; fail('radar', record, error); } }
  }
  async function addLayer(id) {
    if (disposed) throw new Error('Weather map has been closed.');
    if (id !== 'radar' && !OWM_LAYERS[id]) throw new Error(`Unknown weather layer: ${id}`);
    if (records.has(id)) {
      if (id !== 'radar' || !radarFrames.length || Date.now() / 1000 - radarFrames.at(-1).time <= 900) return records.get(id).initial;
      removeLayer(id);
    }
    const record = { abort: new AbortController(), phase: 'loading', loaded: 0, total: 4, layer: null, overview: null };
    records.set(id, record); notify();
    record.initial = (async () => {
      try {
        if (id === 'radar') {
          if (Date.now() < radarBlockedUntil) throw new Error('Radar is cooling down. Wait one minute, then retry.');
          if (!radarFrames.length || Date.now() / 1000 - radarFrames.at(-1).time > 900) await fetchRadarFrames(record.abort.signal);
          if (!owns(id, record)) return;
          await showRadarFrame(radarFrames.length - 1);
        } else {
          await ensureWeatherService();
          if (!owns(id, record)) return;
          record.serviceReady = true;
          const image = await prepareImage(id, record, OVERVIEW);
          if (!owns(id, record)) return;
          record.overview = await display(id, record, image);
          phase(record, 'ready'); scheduleRefinement();
        }
      } catch (error) {
        if (ignoreAbort(error) || !owns(id, record)) return;
        if (record.serviceReady) fail(id, record, error); else removeLayer(id);
        throw error;
      }
    })();
    return record.initial;
  }
  function startRadarAnimation(intervalMs = 1200) {
    const record = records.get('radar');
    if (radarTimer || !record?.layer) return;
    record.detailAbort?.abort();
    // Per-frame image readiness controls playback; terrain and other layers do not.
    warmRadar(record, viewPlan('radar'));
    radarTimer = setInterval(() => {
      if (requestedIndex < 0) showRadarFrame((radarIndex + 1) % radarFrames.length);
    }, intervalMs);
    notify();
  }
  function stopRadarAnimation() {
    if (radarTimer !== null) clearInterval(radarTimer);
    radarTimer = null;
    const record = records.get('radar');
    if (record) {
      record.warmAbort?.abort(); swapVersion++; requestedIndex = -1;
      if (record.layer) phase(record, 'ready');
      scheduleRefinement();
    }
    notify();
  }
  function removeAllLayers() { for (const id of [...records.keys()]) removeLayer(id); }
  function getWeatherStatus() {
    const waiting = [...records.entries()].filter(([, r]) => ['loading', 'buffering', 'refining'].includes(r.phase));
    if (waiting.length) return waiting.map(([id, r]) => r.phase === 'buffering'
      ? 'Buffering radar… keeping the last frame visible.'
      : `${r.phase === 'refining' ? 'Refining' : 'Loading'} ${LABELS[id]}${r.phase === 'loading' ? ' overview' : ''}… ${r.loaded}/${r.total} tiles${r.phase === 'refining' ? ' · overview remains visible' : ''}.`).join(' ');
    const radar = records.get('radar');
    const staticLayers = [...records.keys()].filter(id => id !== 'radar');
    const staticLabel = staticLayers.length ? `${staticLayers.map(id => LABELS[id]).join(', ')} · Static weather maps.` : '';
    if (radar) {
      const plan = radar.playPlan || OVERVIEW;
      const buffered = radarFrames.filter(frame => (images.get(`${frame.path}/${plan.key}`)?.expires || 0) > Date.now()).length;
      const refining = radarTimer && radar.targetPlan.key !== plan.key ? ' · refining region' : '';
      return `Observed radar${radarTimer ? ` playing · ${buffered}/${radarFrames.length} frames buffered${refining}` : ''}. ${staticLabel} Regional resolution; coverage varies.`;
    }
    return staticLabel || 'Choose a weather layer. Coverage varies by region.';
  }
  return {
    addLayer, removeLayer, removeAllLayers, showRadarFrame, startRadarAnimation, stopRadarAnimation,
    toggleLayer: async id => records.has(id) ? removeLayer(id) : addLayer(id),
    showLayer: async id => records.has(id) ? removeLayer(id) : addLayer(id),
    removeActiveLayer: removeAllLayers,
    isLayerActive: id => records.has(id), getActiveLayerIds: () => new Set(records.keys()),
    getActiveLayerId: () => records.has('radar') ? 'radar' : records.keys().next().value || null,
    getRadarFrames: () => radarFrames, getRadarFrameIndex: () => radarIndex,
    isAnimating: () => radarTimer !== null,
    toggleRadarAnimation: () => radarTimer !== null ? stopRadarAnimation() : startRadarAnimation(),
    getLayerOpacity: () => opacity,
    setLayerOpacity(value) { opacity = value; for (const record of records.values()) { if (record.layer) record.layer.alpha = value; if (record.overview) record.overview.alpha = value; } },
    setOnFrameChange: callback => { onFrameChange = callback; }, setOnLayerError: callback => { onLayerError = callback; },
    getWeatherStatus,
    getLayerStatus: id => records.get(id)?.phase || 'off',
    formatRadarTime: time => new Date(time * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    destroy() {
      disposed = true; channel.listeners.delete(onWeatherPaused); detachMoveStart?.(); detachMoveEnd?.();
      removeAllLayers(); clearTimeout(refineTimer); images.clear(); imageBytes = 0;
    }
  };
}

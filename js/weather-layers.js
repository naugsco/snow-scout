import { WEATHER_CONFIG } from './weather-config.js?v=20261106-weather-backend';
const weatherChannels = new Map();
// RainViewer's public allowance is 100 requests/IP/minute. Share a smaller
// document budget across both maps, leaving room for metadata requests.
const radarRequestStarts = [];
let radarBlockedUntil = 0;
function reserveTileRequest(starts, limit, blockedUntil = 0) {
  const now = Date.now();
  while (starts.length && starts[0] <= now - 60000) starts.shift();
  if (now < blockedUntil || starts.length >= limit) return null;
  const reservation = { time: now };
  starts.push(reservation.time);
  return reservation;
}
function weatherChannel(base) {
  if (!weatherChannels.has(base)) weatherChannels.set(base,{paused:false,listeners:new Set(),starts:[]});
  return weatherChannels.get(base);
}
export function createWeatherLayers(viewer, { weatherApiBase = WEATHER_CONFIG.apiBase } = {}) {
  // ============================================================
  // Weather layer state — supports multiple simultaneous layers
  // ============================================================
  const activeLayers = new Map();   // layerId → Cesium ImageryLayer (for OWM layers)
  let layerOpacity = 0.6;
  let disposed = false;
  let radarFrames = [];         // [{time, path}]
  let radarFrameIndex = -1;
  let radarAnimTimer = null;
  let radarHost = '';
  let onFrameChange = null;     // callback for UI updates
  const channel = weatherChannel(weatherApiBase);
  function pauseWeather(message) {
    channel.paused=true;
    for(const listener of channel.listeners) listener(message);
  }
  function onWeatherPaused(message) {
    for (const id of [...activeLayers.keys()]) removeLayer(id);
    onLayerError?.(message);
    onFrameChange?.();
  }
  channel.listeners.add(onWeatherPaused);
  const pendingLayers = new Map();
  let onLayerError = null;
  const observedProviders = new WeakSet();
  function setOnLayerError(callback) { onLayerError = callback; }

  // Sparse cache: at most three radar frames are retained.
  let radarLayers = [];         // parallel array to radarFrames

  // ============================================================
  // Config loader — fetch API key from gitignored config
  // ============================================================
  async function ensureWeatherService() {
    if (!weatherApiBase) throw new Error('Weather overlays need the controlled weather service. Direct OpenWeather access is disabled.');
    if(channel.paused) throw new Error('Weather overlays paused after a provider error. Wait, then reload to retry.');
    const response=await fetch(`${weatherApiBase}/status`,{cache:'no-store'});
    if(!response.ok) throw new Error('Controlled weather service is unavailable.');
    const health=await response.json();
    if(!health.enabled) throw new Error(health.message || 'Weather overlays are paused.');
  }

  // ============================================================
  // RainViewer radar
  // ============================================================
  async function fetchRadarFrames() {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`Radar is unavailable (HTTP ${res.status}).`);
    const data = await res.json();
    if (!data.host || !Array.isArray(data.radar?.past) || !data.radar.past.length) throw new Error('Radar returned no observed frames.');
    radarHost = data.host;
    radarFrames = (data.radar?.past || []).map((f) => ({
      time: f.time,
      path: f.path
    }));
    // The public API supplies observed radar, not snowfall forecasts.
    return radarFrames;
  }

  function createRadarProvider(frame) {
    // color 6 = universal blue, smooth 1, snow 1
    const url = `${radarHost}${frame.path}/512/{z}/{x}/{y}/6/1_1.png`;
    const provider = new Cesium.UrlTemplateImageryProvider({
      url,
      tileWidth: 512,
      tileHeight: 512,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      minimumLevel: 0,
      maximumLevel: 7,
      credit: new Cesium.Credit('<a href="https://www.rainviewer.com" target="_blank">RainViewer</a>')
    });
    const requestImage = provider.requestImage.bind(provider);
    provider.requestImage = (...args) => {
      if (disposed) return undefined;
      const reservation = reserveTileRequest(radarRequestStarts, 90, radarBlockedUntil);
      if (!reservation) return undefined; // Cesium defers throttled tiles.
      const image = requestImage(...args);
      if (image === undefined) radarRequestStarts.splice(radarRequestStarts.lastIndexOf(reservation.time), 1);
      return image;
    };
    return provider;
  }

  /**
   * Create radar layers on demand instead of retaining the entire timeline.
   */
  function radarLayerAt(index) {
    if (!radarLayers[index]) {
      const provider = createRadarProvider(radarFrames[index]);
      observeProvider(provider, 'Radar');
      const layer = viewer.imageryLayers.addImageryProvider(provider);
      layer.alpha = 0;
      layer.show = false;
      radarLayers[index] = layer;
    }
    return radarLayers[index];
  }

  function buildRadarLayerCache() {
    clearRadarLayerCache();
    radarLayerAt(radarFrames.length - 1);
  }

  function clearRadarLayerCache() {
    radarLayers.forEach(layer => viewer.imageryLayers.remove(layer, true));
    radarLayers = [];
  }

  // ============================================================
  // OpenWeatherMap layers (cached providers to avoid redundant tile fetches)
  // ============================================================
  const owmProviderCache = new Map();

  function createOwmProvider(layer) {
    if (owmProviderCache.has(layer)) return owmProviderCache.get(layer);
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: `${weatherApiBase}/tiles/${layer}/{z}/{x}/{y}.png`,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      minimumLevel: 0,
      maximumLevel: 6,
      credit: new Cesium.Credit('<a href="https://openweathermap.org" target="_blank">OpenWeatherMap</a>')
    });
    const originalRequestImage=provider.requestImage.bind(provider);
    provider.requestImage=(...args)=> {
      if(disposed || channel.paused) return undefined;
      // Pace all layers/viewers below the gateway's 45/minute account budget.
      // Returning undefined lets Cesium request this tile when capacity returns.
      const reservation = reserveTileRequest(channel.starts, 40);
      if (!reservation) return undefined;
      const image = originalRequestImage(...args);
      if (image === undefined) channel.starts.splice(channel.starts.lastIndexOf(reservation.time), 1);
      return image;
    };
    owmProviderCache.set(layer, provider);
    return provider;
  }

  function observeProvider(provider, label, controlled = false) {
    if (observedProviders.has(provider)) return;
    observedProviders.add(provider);
    provider.errorEvent.addEventListener((error) => {
      if(controlled) {
        if(error) error.retry=false;
        if(!channel.paused) pauseWeather('Weather overlay requests stopped after a tile error. Check the service status before reloading.');
        return;
      }
      if (disposed) return;
      if (label === 'Radar') {
        if (error) error.retry = false;
        radarBlockedUntil = Date.now() + 60000;
        removeLayer('radar');
        onLayerError?.('Radar tile requests stopped after a provider error. Wait one minute, then reopen Radar.');
        onFrameChange?.();
        return;
      }
      onLayerError?.(`${label} could not load a map tile. Try again or check the provider configuration.`);
    });
  }

  const OWM_LAYERS = {
    clouds: 'clouds_new',
    precipitation: 'precipitation_new',
    temp: 'temp_new'
  };

  // ============================================================
  // Public API
  // ============================================================
  function setOnFrameChange(cb) {
    onFrameChange = cb;
  }

  function getLayerOpacity() {
    return layerOpacity;
  }

  function getActiveLayerId() {
    // Return first active layer for backwards compat, or null
    if (activeLayers.size === 0 && !radarLayers.length) return null;
    // Check radar first
    if (radarLayers.length) return 'radar';
    const ids = Array.from(activeLayers.keys());
    return ids[0] || null;
  }

  function getActiveLayerIds() {
    const ids = new Set(activeLayers.keys());
    if (radarLayers.length) ids.add('radar');
    return ids;
  }

  function getRadarFrames() {
    return radarFrames;
  }

  function getRadarFrameIndex() {
    return radarFrameIndex;
  }

  function isAnimating() {
    return radarAnimTimer !== null;
  }

  function isLayerActive(id) {
    if (id === 'radar') return radarLayers.length > 0;
    return activeLayers.has(id);
  }

  function removeLayer(id) {
    if (id === 'radar') {
      stopRadarAnimation();
      clearRadarLayerCache();
      radarFrameIndex = -1;
    } else if (activeLayers.has(id)) {
      const layer = activeLayers.get(id);
      viewer.imageryLayers.remove(layer, true);
      activeLayers.delete(id);
    }
  }

  function destroy() { disposed = true; channel.listeners.delete(onWeatherPaused); removeAllLayers(); }

  function removeAllLayers() {
    // Remove all OWM layers
    activeLayers.forEach((layer) => {
      viewer.imageryLayers.remove(layer, true);
    });
    activeLayers.clear();
    // Clear radar
    stopRadarAnimation();
    clearRadarLayerCache();
    radarFrameIndex = -1;
  }

  async function toggleLayer(id) {
    if (isLayerActive(id)) {
      removeLayer(id);
      return;
    }
    await addLayer(id);
  }

  async function addLayer(id) {
    if (disposed) throw new Error('Weather map has been closed.');
    if (isLayerActive(id)) {
      if (id !== 'radar' || Date.now() / 1000 - radarFrames.at(-1).time <= 900) return;
      removeLayer(id);
    }
    if (pendingLayers.has(id)) return pendingLayers.get(id);
    const task = (async () => {
      if (id === 'radar') {
        if (Date.now() < radarBlockedUntil) throw new Error('Radar is cooling down after a provider error. Wait one minute, then retry.');
        if (!radarFrames.length || Date.now() / 1000 - radarFrames[radarFrames.length - 1].time > 900) await fetchRadarFrames();
        const latest = radarFrames[radarFrames.length - 1];
        if (Date.now() / 1000 - latest.time > 1800) throw new Error('Radar observations are more than 30 minutes old. Please retry later.');
        // The imagery provider validates tiles; a separate probe adds traffic.
        if (disposed) return;
        buildRadarLayerCache();
        radarFrameIndex = radarFrames.length - 1;
        radarLayers[radarFrameIndex].show = true;
        radarLayers[radarFrameIndex].alpha = layerOpacity;
        if (onFrameChange) onFrameChange();
      } else if (OWM_LAYERS[id]) {
        await ensureWeatherService();
        const label = { clouds: 'Clouds', precipitation: 'Precipitation', temp: 'Temperature' }[id];
        if (disposed || channel.paused) return;
        const provider = createOwmProvider(OWM_LAYERS[id]);
        observeProvider(provider, label, true);
        const layer = viewer.imageryLayers.addImageryProvider(provider);
        layer.alpha = layerOpacity;
        activeLayers.set(id, layer);
      } else throw new Error(`Unknown weather layer: ${id}`);
    })();
    pendingLayers.set(id, task);
    try { await task; }
    finally { pendingLayers.delete(id); }
  }

  // Legacy single-layer API (kept for backwards compat)
  function removeActiveLayer() {
    removeAllLayers();
  }

  async function showLayer(id) {
    await toggleLayer(id);
  }

  function setLayerOpacity(value) {
    layerOpacity = value;
    // Update all active OWM layers
    activeLayers.forEach((layer) => {
      layer.alpha = value;
    });
    // Also update the currently visible radar frame
    if (radarLayers.length && radarFrameIndex >= 0 && radarFrameIndex < radarLayers.length) {
      radarLayers[radarFrameIndex].alpha = value;
    }
  }

  // ============================================================
  // Radar animation — smooth frame swapping via show/hide
  // ============================================================
  function showRadarFrame(index) {
    if (!radarLayers.length || index < 0 || index >= radarFrames.length) return;
    // Hide current frame
    if (radarFrameIndex >= 0 && radarFrameIndex < radarLayers.length) {
      radarLayers[radarFrameIndex].show = false;
      radarLayers[radarFrameIndex].alpha = 0;
    }
    // Show new frame
    radarFrameIndex = index;
    const layer = radarLayerAt(index);
    layer.show = true;
    layer.alpha = layerOpacity;
    // Retain only the current, previous, and next frames on mobile and desktop.
    const keep = new Set([index, (index + 1) % radarFrames.length, (index - 1 + radarFrames.length) % radarFrames.length]);
    radarLayers.forEach((cached, frameIndex) => {
      if (!keep.has(frameIndex)) {
        viewer.imageryLayers.remove(cached, true);
        delete radarLayers[frameIndex];
      }
    });
    if (onFrameChange) onFrameChange();
  }

  function startRadarAnimation(intervalMs = 1200) {
    if (radarAnimTimer) return;
    if (!radarLayers.length) return;
    radarAnimTimer = setInterval(() => {
      // Let the visible frame finish loading, including budget-deferred tiles,
      // before advancing; otherwise playback repeatedly discards pending work.
      if (viewer.scene?.globe?.tilesLoaded === false) return;
      const next = (radarFrameIndex + 1) % radarFrames.length;
      showRadarFrame(next);
    }, intervalMs);
  }

  function stopRadarAnimation() {
    if (radarAnimTimer) {
      clearInterval(radarAnimTimer);
      radarAnimTimer = null;
    }
  }

  function toggleRadarAnimation() {
    if (radarAnimTimer) stopRadarAnimation();
    else startRadarAnimation();
  }

  function formatRadarTime(unixTime) {
    const d = new Date(unixTime * 1000);
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  return {
    destroy, setOnLayerError, setOnFrameChange, getLayerOpacity, getActiveLayerId,
    getActiveLayerIds, getRadarFrames, getRadarFrameIndex, isAnimating,
    isLayerActive, removeLayer, removeAllLayers, toggleLayer, addLayer,
    removeActiveLayer, showLayer, setLayerOpacity, showRadarFrame,
    startRadarAnimation, stopRadarAnimation, toggleRadarAnimation, formatRadarTime
  };
}

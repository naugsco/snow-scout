import { icon } from './ui-icons.js?v=20261021-sources-verified';

export function bindWeatherControls(weather, root = document, onChange = () => {}) {
  const {
    toggleLayer, addLayer, setLayerOpacity, getActiveLayerIds, isLayerActive,
    toggleRadarAnimation, isAnimating, showRadarFrame, getRadarFrames,
    getRadarFrameIndex, formatRadarTime, setOnFrameChange, setOnLayerError,
    getWeatherStatus, getLayerStatus
  } = weather;
  const el = id => root.querySelector('#' + id);
  const weatherPanel = el('weather-panel');
  const radarControls = el('radar-controls');
  const radarPlay = el('radar-play');
  const radarScrubber = el('radar-scrubber');
  const weatherStatus = el('weather-status');
  const weatherError = el('owm-toast');
  function reportWeatherError(message) {
    weatherError.textContent = message;
    weatherError.style.display = 'block';
    weatherStatus.textContent = '';
  }
  setOnLayerError(reportWeatherError);
  function updateWeatherUI() {
    const ids = getActiveLayerIds();
    onChange(ids);
    root.querySelectorAll('.weather-layer-btn').forEach((button) => {
      const active = ids.has(button.dataset.layer);
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-busy', String(active && getLayerStatus(button.dataset.layer) !== 'ready'));
    });
    radarControls.style.display = isLayerActive('radar') ? 'flex' : 'none';
    el('weather-toggle').classList.toggle('active', ids.size > 0);
    const frames = getRadarFrames();
    const index = getRadarFrameIndex();
    if (index >= 0 && frames[index]) {
      radarScrubber.max = frames.length - 1;
      radarScrubber.value = index;
      el('radar-time').textContent = formatRadarTime(frames[index].time);
      el('radar-badge').textContent = 'Observed · ' + new Date(frames[index].time * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    }
    radarPlay.innerHTML = icon(isAnimating() ? 'pause' : 'play');
    radarPlay.setAttribute('aria-label', isAnimating() ? 'Pause radar' : 'Play radar');
    if (weatherError.style.display !== 'block') weatherStatus.textContent = getWeatherStatus();
  }
  setOnFrameChange(updateWeatherUI);
  async function changeLayer(id, enable = false) {
    const button = root.querySelector(`[data-layer="${id}"]`);
    // A loading layer stays clickable so a second click cancels its queued work.
    weatherError.style.display = 'none';
    weatherStatus.textContent = 'Loading weather layer…';
    try {
      if (enable) await addLayer(id); else await toggleLayer(id);
    } catch (error) { if (error.name !== 'AbortError') reportWeatherError(error.message); }
    finally { button.disabled = false; updateWeatherUI(); }
  }
  el('weather-toggle').addEventListener('click', () => weatherPanel.classList.toggle('visible'));
  el('weather-close').addEventListener('click', () => weatherPanel.classList.remove('visible'));
  root.querySelectorAll('.weather-layer-btn').forEach((button) => button.addEventListener('click', () => changeLayer(button.dataset.layer)));
  el('weather-opacity').addEventListener('input', (event) => {
    setLayerOpacity(Number(event.target.value) / 100);
    updateWeatherUI();
  });
  radarPlay.addEventListener('click', () => { toggleRadarAnimation(); updateWeatherUI(); });
  radarScrubber.addEventListener('input', () => showRadarFrame(Number(radarScrubber.value)));

  updateWeatherUI();
  return { changeLayer, updateWeatherUI, reportWeatherError };
}

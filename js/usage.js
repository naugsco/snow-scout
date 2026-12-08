import { USAGE_ENDPOINT, MAX_ENTRIES, MAX_COUNT, validUsage } from './usage-events.js?v=20261208-usage';
import { normalizeResortName } from './utils.js?v=20261106-mountain-weather';

// Counts how the site is used: which resorts are opened, which filters and
// tabs are chosen, which tools are clicked. Counts are added up in the page
// and sent as one batch when the visitor hides or leaves it, so a visit costs
// about one request. Only counts of the words in usage-events.js are sent: no
// URL, typed text, cookie or visitor identifier.

export const resortSlug = (resort) => normalizeResortName(resort.name).replace(/\s+/g, '-');

export function createUsageTally(send) {
  let counts = new Map();
  return {
    count(event, value) {
      if (!validUsage(event, value)) return false;
      const key = JSON.stringify([event, value]);
      if (!counts.has(key) && counts.size >= MAX_ENTRIES) return false;
      counts.set(key, Math.min(MAX_COUNT, (counts.get(key) ?? 0) + 1));
      return true;
    },
    flush() {
      if (!counts.size) return;
      const events = [...counts].map(([key, count]) => [...JSON.parse(key), count]);
      counts = new Map();
      send(USAGE_ENDPOINT, JSON.stringify({ events }));
    },
  };
}

// Clicks on these controls count as using that feature. Some are re-rendered
// by the page, so a single listener on the document finds them by selector.
export const CLICK_EVENTS = [
  ['#tv-toggle', 'tool', 'tv_mode'],
  ['#trip-planner-toggle', 'tool', 'compare_trips'],
  ['#map-toggle', 'tool', 'map_view'],
  ['#weather-toggle', 'tool', 'weather_panel'],
  ['#radar-play', 'tool', 'radar_play'],
  ['#theme-toggle', 'tool', 'theme'],
  ['#unit-toggle', 'tool', 'units'],
  ['#detail-favorite', 'tool', 'favorite'],
  ['.preview-favorite', 'tool', 'favorite'],
  ['.preview-compare', 'tool', 'compare_add'],
  ['#compare-go', 'tool', 'compare_view'],
  ['#detail-mountain', 'tool', 'explore_3d'],
  ['.header-history', 'tool', 'snowfall_history'],
  ['#show-all-resorts', 'tool', 'show_all'],
  ['.weather-layer-btn', 'weather', (element) => element.dataset.layer],
  ['.preview-travel button', 'trip', 'preview_plan'],
  ['#travel-panel [data-airport]', 'trip', 'destination'],
];

export function bindUsageTracking(tally, { doc = document, win = window } = {}) {
  // Capture phase: some buttons (the theme toggle) replace their own contents
  // when clicked, which detaches the clicked icon before a bubbling listener
  // could ask which button it was in.
  doc.addEventListener('click', (event) => {
    for (const [selector, name, value] of CLICK_EVENTS) {
      const element = event.target?.closest?.(selector);
      if (element) tally.count(name, typeof value === 'function' ? value(element) : value);
    }
  }, true);
  doc.addEventListener('change', (event) => {
    const target = event.target;
    if (!target) return;
    if (target.id === 'search-input') { if (target.value.trim()) tally.count('search', 'used'); return; }
    if (target.id === 'airport-input') { if (/^[A-Z]{3}$/.test(target.value)) tally.count('trip', 'home_airport'); return; }
    if (!target.closest?.('.travel-form')) return;
    if (target.name === 'origin' && /^[A-Z]{3}$/.test(target.value)) tally.count('trip', 'origin');
    if (target.name === 'departure' || target.name === 'returnDate') tally.count('trip', 'dates');
  });
  // One request each time the visitor hides or leaves the page.
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') tally.flush(); });
  win.addEventListener('pagehide', () => tally.flush());
}

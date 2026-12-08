// What the site's usage counter may record. Shared by the page (js/usage.js),
// which never sends anything else, and the Worker (worker/usage.mjs), which
// refuses a batch holding anything else. Values are fixed words, resort slugs
// or region codes: never typed text, never anything about the visitor.
export const USAGE_ENDPOINT = 'https://snow-scout-weather.nick-naugle.workers.dev/api/usage';
export const MAX_BODY_BYTES = 4096;
export const MAX_ENTRIES = 40; // distinct event/value pairs in one batch
export const MAX_COUNT = 50; // highest count for one pair in one batch

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const words = (...list) => new Set(list);

export const USAGE_EVENTS = {
  // A resort's full details opened: heatmap tile, preview, globe, or a shared link.
  resort: (value) => value.length <= 60 && SLUG.test(value),
  // A tab in a resort's details.
  tab: words('overview', 'forecast', 'trail-map', 'webcams', 'travel'),
  // Filters and the ranking metric. favorites is the Saved view.
  region: (value) => value.length <= 60 && /^[a-z]+(-[a-z]+)*(:[A-Za-z][A-Za-z .'-]{0,39})?$/.test(value),
  pass: words('all', 'epic', 'ikon', 'mountain-collective', 'favorites'),
  sort: (value) => /^[a-zA-Z0-9]{1,24}$/.test(value),
  // A search was typed. What was typed is never recorded.
  search: words('used'),
  // Trip planning steps. Partner link clicks are counted separately (worker/clicks.mjs).
  trip: words('preview_plan', 'home_airport', 'origin', 'destination', 'dates'),
  weather: words('radar', 'clouds', 'precipitation', 'temp'),
  tool: words('tv_mode', 'compare_trips', 'map_view', 'weather_panel', 'radar_play', 'theme', 'units',
    'favorite', 'compare_add', 'compare_view', 'explore_3d', 'snowfall_history', 'show_all'),
};

export function validUsage(event, value) {
  if (typeof event !== 'string' || typeof value !== 'string' || !Object.hasOwn(USAGE_EVENTS, event)) return false;
  const rule = USAGE_EVENTS[event];
  return rule instanceof Set ? rule.has(value) : rule(value);
}

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

export function refreshWindowStart(now) {
  return Math.floor(now / TWO_HOURS_MS) * TWO_HOURS_MS;
}

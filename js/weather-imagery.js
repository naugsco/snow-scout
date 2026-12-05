const PI = Math.PI;
export const MERCATOR_LIMIT = Math.atan(Math.sinh(PI));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const mercatorY = latitude => (1 - Math.asinh(Math.tan(clamp(latitude, -MERCATOR_LIMIT, MERCATOR_LIMIT))) / PI) / 2;
const latitudeAt = y => Math.atan(Math.sinh(PI * (1 - 2 * y)));

// Fixed overview costs four upstream tiles, regardless of terrain tessellation.
export function weatherTilePlan(rectangle, maximumLevel = 6, maxTiles = 12) {
  const bounds = rectangle || { west: -PI, east: PI, south: -MERCATOR_LIMIT, north: MERCATOR_LIMIT };
  const width = bounds.east >= bounds.west ? bounds.east - bounds.west : bounds.east - bounds.west + 2 * PI;
  let level = rectangle ? clamp(Math.floor(Math.log2(2 * PI / Math.max(width, 1e-9))) + 1, 1, maximumLevel) : 1;
  let result;
  do {
    const n = 2 ** level;
    const westX = clamp((bounds.west + PI) / (2 * PI) * n, 0, n);
    const x0 = Math.min(n - 1, Math.floor(westX));
    const x1 = Math.min(x0 + n - 1, Math.max(x0, Math.ceil(westX + width / (2 * PI) * n - 1e-9) - 1));
    const y0 = clamp(Math.floor(mercatorY(bounds.north) * n), 0, n - 1);
    const y1 = clamp(Math.ceil(mercatorY(bounds.south) * n - 1e-9) - 1, y0, n - 1);
    const tiles = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push({ x: x % n, y, z: level, column: x - x0, row: y - y0 });
    result = { level, tiles, columns: x1 - x0 + 1, rows: y1 - y0 + 1,
      west: x0 / n * 2 * PI - PI, east: (x1 + 1) / n * 2 * PI - PI,
      north: latitudeAt(y0 / n), south: latitudeAt((y1 + 1) / n), y0, n };
    if (tiles.length <= maxTiles || level === 1) break;
    level--;
  } while (true);
  result.key = `${result.level}/${result.tiles.map(t => `${t.x},${t.y}`).join(';')}`;
  return result;
}

// Source rows are Mercator; SingleTileImageryProvider expects geographic rows.
// Reproject every latitude row rather than stretching a Mercator PNG over WGS84.
export function sourceRow(plan, latitude, tileSize) {
  return clamp((mercatorY(latitude) * plan.n - plan.y0) * tileSize, 0, plan.rows * tileSize - 1);
}
export async function composeWeatherImage(plan, blobs) {
  const decoded = await Promise.allSettled(blobs.map(blob => createImageBitmap(blob, { imageOrientation: 'none' })));
  const images = decoded.filter(result => result.status === 'fulfilled').map(result => result.value);
  try {
    const failure = decoded.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    const tileSize = images[0].width;
    if (images.some(i => i.width !== tileSize || i.height !== tileSize)) throw new Error('Weather tile dimensions do not match.');
    const mosaic = document.createElement('canvas');
    mosaic.width = plan.columns * tileSize; mosaic.height = plan.rows * tileSize;
    const context = mosaic.getContext('2d');
    plan.tiles.forEach((tile, i) => context.drawImage(images[i], tile.column * tileSize, tile.row * tileSize));
    const output = document.createElement('canvas');
    output.width = Math.min(2048, mosaic.width);
    output.height = Math.max(1, Math.min(2048, Math.round(output.width * (plan.north - plan.south) / (plan.east - plan.west))));
    const target = output.getContext('2d');
    for (let row = 0; row < output.height; row++) {
      const latitude = plan.north - (row + 0.5) / output.height * (plan.north - plan.south);
      target.drawImage(mosaic, 0, sourceRow(plan, latitude, tileSize), mosaic.width, 1, 0, row, output.width, 1);
    }
    const blob = await new Promise((resolve, reject) => output.toBlob(value => value ? resolve(value) : reject(new Error('Weather image could not be composed.')), 'image/png'));
    return { blob, plan };
  } finally { images.forEach(image => image.close()); }
}

export async function weatherImageProvider(image, credit) {
  const url = URL.createObjectURL(image.blob);
  const p = image.plan;
  // Cesium rectangles encode a dateline crossing with east < west.
  const east = p.east > PI ? p.east - 2 * PI : p.east;
  try {
    return await Cesium.SingleTileImageryProvider.fromUrl(url, {
      rectangle: new Cesium.Rectangle(p.west, p.south, east, p.north), credit: new Cesium.Credit(credit)
    });
  } finally { URL.revokeObjectURL(url); }
}

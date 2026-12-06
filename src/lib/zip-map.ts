import census from '../data/geography/chicago-zctas-2020.json' with { type: 'json' };

type Point = [number, number];
type Bounds = [number, number, number, number];

export const ZIP_BOUNDARY_SOURCE = 'U.S. Census Bureau, 2020 ZIP Code Tabulation Areas';

export function zipFromCoverage({ id, name }: { id: string; name: string }) {
  return /^(?:zip-)?(\d{5})$/.exec(id)?.[1] ?? /^(\d{5})\b/.exec(name)?.[1];
}

// Local equirectangular projection corrected for longitude at Chicago's latitude.
function project([lon, lat]: number[]): Point {
  return [Math.round((lon! + 88.5) * 8300), Math.round((42.5 - lat!) * 11100)];
}

const shapes = census.features.map(({ properties, geometry }) => {
  const polygons = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) as number[][][][];
  const rings = polygons.flat().map((ring) => ring.map(project));
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of rings.flat()) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  const path = rings.map((ring) => `M${ring.map((point) => point.join(',')).join(' ')}Z`).join('');
  const center: Point = [Math.round((bounds[0] + bounds[2]) / 2), Math.round((bounds[1] + bounds[3]) / 2)];
  return { zip: properties.zip, path, bounds, center };
});

export type ZipShape = (typeof shapes)[number];

export function zipFrame(zips: ZipShape[]): Bounds {
  const left = Math.min(...zips.map(({ bounds }) => bounds[0]));
  const top = Math.min(...zips.map(({ bounds }) => bounds[1]));
  const right = Math.max(...zips.map(({ bounds }) => bounds[2]));
  const bottom = Math.max(...zips.map(({ bounds }) => bounds[3]));
  const height = Math.round(Math.max(bottom - top, (right - left) / 1.36, 450) * 1.22);
  const width = Math.round(height * 1.36);
  return [Math.round((left + right - width) / 2), Math.round((top + bottom - height) / 2), width, height];
}

export function buildZipMap(zipCodes: string[]) {
  const tracked = new Set(zipCodes);
  const covered = shapes.filter(({ zip }) => tracked.has(zip));
  if (!covered.length) return [];
  const [left, top, width, height] = zipFrame(covered);
  return shapes.filter(({ bounds: [x1, y1, x2, y2] }) => x2 >= left && y2 >= top && x1 <= left + width && y1 <= top + height);
}

export function placeZipLabels(shapes: ZipShape[], fontSize: number, selectedZip?: string) {
  const selected = shapes.find(({ zip }) => zip === selectedZip);
  const labels = selected ? [selected] : [];
  for (const shape of shapes) {
    const [x, y] = shape.center;
    if (!labels.some(({ center: [otherX, otherY] }) => Math.abs(x - otherX) < fontSize * 3.6 && Math.abs(y - otherY) < fontSize * 1.25)) {
      labels.push(shape);
    }
  }
  return labels;
}

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const catalogPath = process.env.COOK_COUNTY_CATALOG_PATH ?? resolve('src/data/geography/cook-county.sqlite');
const pageSize = 25;
const pinLength = { cook: 14 };
export type CatalogCounty = keyof typeof pinLength;
let catalog: DatabaseSync | undefined;
let zipCounts: CountyZipCount[] | undefined;

interface SearchQuery { q?: string; zip?: string; zips?: readonly string[]; page: number }
export interface CountyZipCount { zip: string; count: number }
interface Home {
  pin: string;
  zip: string;
  city: string;
  address: string;
  year_built: number | null;
  sqft: number | null;
}

export const hasCookCountyCatalog = () => existsSync(catalogPath);

export function checkCookCountyCatalog(path: string): boolean {
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return Number(db.prepare('SELECT homes FROM catalog_metadata').get()?.homes ?? 0) > 0;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export function countyZipSelection(params: URLSearchParams) {
  const requested = params.getAll('zip').map((value) => value.trim()).filter(Boolean);
  const zips = [...new Set(requested.filter((zip) => /^\d{5}$/.test(zip)))].sort();
  return { zips, invalid: requested.some((zip) => !/^\d{5}$/.test(zip)) };
}

export function countyZipCounts(db: DatabaseSync): CountyZipCount[] {
  return db.prepare('SELECT zip, COUNT(*) AS count FROM homes GROUP BY zip ORDER BY zip').all()
    .map((row) => ({ zip: String(row.zip), count: Number(row.count) }));
}

export function findCountyParcel(db: DatabaseSync, county: CatalogCounty, pin: string, zips: readonly string[] = []) {
  if (pin.length !== pinLength[county] || !/^\d+$/.test(pin)) return undefined;
  const home = db.prepare('SELECT pin, zip, city, address, year_built, sqft FROM homes WHERE pin = ?').get(pin) as unknown as Home | undefined;
  return home && (!zips.length || zips.includes(home.zip)) ? home : undefined;
}

function searchZips(query: SearchQuery) {
  return [...new Set([...(query.zips ?? []), ...(query.zip ? [query.zip] : [])])];
}

export function searchCookCounty(db: DatabaseSync, query: SearchQuery) {
  const text = query.q?.trim().slice(0, 100) ?? '';
  const pin = /^[\d\s-]+$/.test(text) ? text.replace(/\D/g, '') : '';
  const tokens = text.match(/[\p{L}\p{N}]+/gu)?.slice(0, 10) ?? [];
  const conditions: string[] = [];
  const params: string[] = [];
  let from = 'homes';
  if (text && !tokens.length) return { total: 0, page: 1, pages: 1, items: [] as Home[] };
  if (pin.length >= 10) {
    conditions.push('homes.pin >= ? AND homes.pin < ?');
    params.push(pin, `${pin}\uffff`);
  } else if (tokens.length) {
    from += ' JOIN homes_fts ON homes_fts.rowid = homes.rowid';
    conditions.push('homes_fts MATCH ?');
    params.push(tokens.map((token) => `"${token}"*`).join(' AND '));
  }
  const zips = searchZips(query);
  if (zips.length === 1) {
    conditions.push('homes.zip = ?');
    params.push(zips[0]!);
  } else if (zips.length > 1) {
    conditions.push('homes.zip IN (' + zips.map(() => '?').join(', ') + ')');
    params.push(...zips);
  }
  const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
  const count = db.prepare(`SELECT COUNT(*) AS total FROM ${from}${where}`).get(...params);
  const total = Number(count?.total ?? 0);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(query.page, pages));
  const items = db.prepare(`
    SELECT homes.pin, homes.zip, homes.city, homes.address, homes.year_built, homes.sqft
    FROM ${from}${where}
    ORDER BY homes.zip, homes.pin
    LIMIT ? OFFSET ?
  `).all(...params, pageSize, (page - 1) * pageSize) as unknown as Home[];
  return { total, page, pages, items };
}

function readSnapshot(db: DatabaseSync, query: SearchQuery, county: CatalogCounty, counts: CountyZipCount[], parcel?: string) {
  const snapshot = db.prepare('SELECT compiled_at, source_year FROM catalog_metadata').get();
  if (!snapshot) throw new Error('County catalog metadata is missing.');
  return {
    ...searchCookCounty(db, query),
    zipCounts: counts,
    selectedParcel: parcel ? findCountyParcel(db, county, parcel, searchZips(query)) : undefined,
    asOf: String(snapshot.compiled_at),
    sourceYear: String(snapshot.source_year)
  };
}

export function countyCatalog(county: CatalogCounty, query: SearchQuery, parcel?: string) {
  catalog ??= new DatabaseSync(catalogPath, { readOnly: true });
  return readSnapshot(catalog, query, county, zipCounts ??= countyZipCounts(catalog), parcel);
}

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const catalogPath = process.env.COOK_COUNTY_CATALOG_PATH ?? resolve('src/data/geography/cook-county.sqlite');
const pageSize = 25;
let catalog: DatabaseSync | undefined;

interface SearchQuery { q?: string; zip?: string; page: number }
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
  if (query.zip) {
    conditions.push('homes.zip = ?');
    params.push(query.zip);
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

export function cookCountyCatalog(query: SearchQuery) {
  catalog ??= new DatabaseSync(catalogPath, { readOnly: true });
  const snapshot = catalog.prepare('SELECT compiled_at, source_year FROM catalog_metadata').get();
  if (!snapshot) throw new Error('Cook County catalog metadata is missing.');
  return {
    ...searchCookCounty(catalog, query),
    asOf: String(snapshot.compiled_at),
    sourceYear: String(snapshot.source_year)
  };
}

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { checkCookCountyCatalog, searchCookCounty } from './cook-county-search.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE homes (pin TEXT PRIMARY KEY, zip TEXT, city TEXT, address TEXT, class_code TEXT, year_built INTEGER, sqft INTEGER);
    CREATE VIRTUAL TABLE homes_fts USING fts5(address, city, content='homes', content_rowid='rowid');
    INSERT INTO homes VALUES
      ('01010100010000', '60607', 'Chicago', '100 W Van Buren St', '202', 1986, 1700),
      ('01010100020000', '60607', 'Chicago', '200 W Adams St', '203', 1972, 1400),
      ('02010100010000', '60462', 'Orland Park', '100 W Van Buren St', '204', 1950, NULL);
    INSERT INTO homes_fts(homes_fts) VALUES ('rebuild');
  `);
  return db;
}

test('county search combines token-prefix address and ZIP filters with an exact count', () => {
  const db = fixture();
  try {
    const result = searchCookCounty(db, { q: '100 w van bur', zip: '60607', page: 1 });
    assert.equal(result.total, 1);
    assert.equal(result.items[0]?.pin, '01010100010000');
    assert.equal(searchCookCounty(db, { q: '02-01-010-001-0000', page: 1 }).items[0]?.zip, '60462');
    assert.equal(searchCookCounty(db, { zip: '99999', page: 1 }).total, 0);
    assert.equal(searchCookCounty(db, { q: '***', page: 1 }).total, 0);
  } finally { db.close(); }
});

test('the catalog counts unique parcel IDs and clamps out-of-range pages', () => {
  const db = fixture();
  try {
    const result = searchCookCounty(db, { page: 10000 });
    assert.equal(result.total, 3);
    assert.equal(result.page, 1);
    assert.equal(result.items.length, 3);
  } finally { db.close(); }
});


test('catalog readiness rejects a missing or incomplete database file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'arr-catalog-test-'));
  try {
    const path = join(directory, 'catalog.sqlite');
    assert.equal(checkCookCountyCatalog(path), false);
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE catalog_metadata (homes INTEGER);');
    assert.equal(checkCookCountyCatalog(path), false);
    db.exec('INSERT INTO catalog_metadata VALUES (853607);');
    db.close();
    assert.equal(checkCookCountyCatalog(path), true);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

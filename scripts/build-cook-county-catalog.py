"""Join staged Cook County public property records and publish a read-only search file."""

import argparse
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sqlite3


def read_rows(root, name):
    source = root / name
    expected = int((source / 'complete').read_text())
    count = 0
    for file in sorted(source.glob('*.csv')):
        with file.open(newline='', encoding='utf-8') as data:
            for row in csv.DictReader(data):
                count += 1
                yield row
    if count != expected:
        raise ValueError(f'{name}: found {count:,} rows, expected {expected:,}')


def parcel_pin(value):
    return value.zfill(14) if re.fullmatch(r'\d{1,14}', value, re.ASCII) else None


def zip_code(value):
    return value if re.fullmatch(r'\d{5}', value, re.ASCII) else None


def positive_integer(value):
    whole, _, fraction = value.strip().partition('.')
    if not re.fullmatch(r'[0-9]+', whole) or fraction.strip('0'):
        return None
    return int(whole) or None


def build(cache, output, minimum):
    if output.exists():
        raise FileExistsError(f'Use a new output file: {output}')
    temporary = output.with_suffix('.incomplete')
    if temporary.exists():
        raise FileExistsError(f'Build already in progress or incomplete: {temporary}')
    db = sqlite3.connect(temporary)
    try:
        db.executescript('''
            PRAGMA journal_mode = OFF;
            PRAGMA synchronous = OFF;
            CREATE TABLE homes (
                pin TEXT PRIMARY KEY, zip TEXT NOT NULL, city TEXT NOT NULL, address TEXT NOT NULL,
                class_code TEXT NOT NULL, year_built INTEGER, sqft INTEGER, card INTEGER
            );
        ''')
        years = set()
        def universe():
            for row in read_rows(cache, 'universe'):
                pin, zip_value = parcel_pin(row['pin']), zip_code(row['zip_code'])
                if pin and zip_value:
                    years.add(row['year'].split('.')[0])
                    yield (pin, zip_value, row['cook_municipality_name'].strip(), row['class'])

        db.executemany('''
            INSERT INTO homes(pin, zip, city, address, class_code) VALUES(?,?,?,'',?)
            ON CONFLICT(pin) DO NOTHING
        ''', universe())
        candidates = db.execute('SELECT COUNT(*) FROM homes').fetchone()[0]
        if len(years) != 1:
            raise ValueError(f'Expected one current parcel-universe year, got {sorted(years)}')

        def addresses():
            for row in read_rows(cache, 'addresses'):
                pin = parcel_pin(row['pin'])
                address = row['prop_address_full'].strip()
                address_zip = row['prop_address_zipcode_1'].strip()
                if pin and address and (not address_zip or zip_code(address_zip)):
                    yield (address, row['prop_address_city_name'].strip(), pin, address_zip, address_zip)

        db.executemany('''
            UPDATE homes SET address = ?, city = COALESCE(NULLIF(?, ''), city)
            WHERE pin = ? AND (zip = ? OR ? = '') AND address = ''
        ''', addresses())
        db.execute("DELETE FROM homes WHERE address = ''")
        properties = db.execute('SELECT COUNT(*) FROM homes').fetchone()[0]
        if properties < minimum:
            raise ValueError(f'Only {properties:,} parcels with a property address and ZIP. Expected at least {minimum:,}.')

        def facts():
            for row in read_rows(cache, 'facts'):
                pin = parcel_pin(row['pin'])
                card = positive_integer(row['card'])
                if pin and card:
                    built = positive_integer(row['char_yrblt'])
                    if built and not 1700 <= built <= int(max(years)):
                        built = None
                    yield (built, positive_integer(row['char_bldg_sf']), card, pin, card)

        db.executemany('''
            UPDATE homes SET year_built = ?, sqft = ?, card = ?
            WHERE pin = ? AND (card IS NULL OR card > ?)
        ''', facts())
        db.execute('CREATE INDEX homes_zip_pin ON homes(zip,pin)')
        db.execute("CREATE VIRTUAL TABLE homes_fts USING fts5(address, city, content='homes', content_rowid='rowid')")
        db.execute("INSERT INTO homes_fts(homes_fts) VALUES ('rebuild')")
        db.execute("INSERT INTO homes_fts(homes_fts, rank) VALUES ('integrity-check', 1)")
        db.execute('CREATE TABLE catalog_metadata (compiled_at TEXT, source_year TEXT, homes INTEGER)')
        db.execute('INSERT INTO catalog_metadata VALUES(?,?,?)', (datetime.now(timezone.utc).isoformat(), max(years), properties))
        db.commit()
        db.execute('VACUUM')
        if db.execute('PRAGMA quick_check').fetchone() != ('ok',):
            raise ValueError('The generated SQLite catalog failed its integrity check.')
        summary = db.execute('SELECT COUNT(DISTINCT zip), COUNT(year_built), COUNT(sqft) FROM homes').fetchone()
    except BaseException:
        db.close()
        temporary.unlink(missing_ok=True)
        raise
    else:
        db.close()
        temporary.replace(output)
        print(json.dumps({'year': max(years), 'eligible_parcels': candidates, 'searchable_parcels': properties,
                          'excluded_address_missing_or_zip_mismatch': candidates-properties, 'zips': summary[0],
                          'with_year_built': summary[1], 'with_sqft': summary[2]}, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('cache', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--minimum', type=int, default=500000)
    options = parser.parse_args()
    build(options.cache, options.output, options.minimum)

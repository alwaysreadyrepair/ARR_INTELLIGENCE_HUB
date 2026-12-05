"""Build a PIN-indexed snapshot from the public Cook County Assessor permits feed."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import time
from urllib import error, parse, request


CATALOG = 'https://datacatalog.cookcountyil.gov'
DATA = '/resource/6yjf-dfxs.json'
METADATA = '/api/views/6yjf-dfxs.json'
COLUMNS = 'pin,permit_number,local_permit_number,date_issued,work_description,row_id'
PAGE_SIZE = 25_000


def read(path, params=None):
    url = CATALOG + path + ('?' + parse.urlencode(params) if params else '')
    req = request.Request(url, headers={'Accept': 'application/json', 'User-Agent': 'ARR Intelligence Hub (hub.arrhvac.dev)'})
    for attempt in range(3):
        try:
            with request.urlopen(req, timeout=45) as response:
                return json.load(response)
        except error.HTTPError as exc:
            if exc.code not in {429, 500, 502, 503, 504} or attempt == 2:
                raise
            time.sleep(2 ** (attempt + 1))
        except (error.URLError, TimeoutError):
            if attempt == 2:
                raise
            time.sleep(2 ** (attempt + 1))


def page(offset):
    return read(DATA, {'$select': COLUMNS, '$order': ':id ASC', '$limit': PAGE_SIZE, '$offset': offset})


def clean(row, source_date):
    pin = re.sub(r'[ -]', '', row.get('pin') or '')
    if not re.fullmatch(r'[0-9]{10,14}', pin):
        return None
    pin = pin.zfill(14)
    issued = (row.get('date_issued') or '')[:10]
    try:
        issued_date = date.fromisoformat(issued)
    except ValueError:
        return None
    if issued_date.year < 1900 or issued_date > source_date:
        return None
    number = (row.get('local_permit_number') or '').strip() or (row.get('permit_number') or '').strip()
    identity = (row.get('row_id') or '').strip() or f'{pin}:{issued}:{number}'
    permit = {'id': identity, 'issuedOn': issued}
    if number:
        permit['number'] = number
    description = (row.get('work_description') or '').strip()
    if description:
        permit['description'] = description
    return pin, permit


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def build(output):
    source_update = read(METADATA)['rowsUpdatedAt']
    as_of = datetime.fromtimestamp(source_update, timezone.utc)
    expected = int(read(DATA, {'$select': 'count(*)'})[0]['count'])
    if expected <= 0:
        raise ValueError('The county published an empty permit feed.')
    print(f'County snapshot reports {expected:,} rows as of {as_of.date()}.', flush=True)
    permits = defaultdict(dict)
    count = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for rows in pool.map(page, range(0, expected, PAGE_SIZE)):
            if len(rows) != min(PAGE_SIZE, expected - count):
                raise ValueError(f'The county returned an incomplete page after {count:,} rows.')
            count += len(rows)
            for row in rows:
                result = clean(row, as_of.date())
                if result is not None:
                    pin, permit = result
                    permits[pin][permit['id']] = permit
    if count != expected or read(METADATA)['rowsUpdatedAt'] != source_update:
        raise ValueError('The county feed changed during this export. Build the snapshot again.')
    if not permits:
        raise ValueError('The downloaded feed contains no permits with valid PINs and issue dates.')

    release = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    shards = defaultdict(dict)
    for pin, rows in permits.items():
        shards[pin[:3]][pin] = sorted(rows.values(), key=lambda row: row['issuedOn'], reverse=True)
    directory = output / 'releases' / release
    directory.mkdir(parents=True, exist_ok=False)
    for prefix, group in shards.items():
        write_json(directory / f'{prefix}.json', group)
    count = sum(len(rows) for rows in permits.values())
    write_json(output / 'current.json', {
        'version': 1, 'release': release, 'dataAsOf': as_of.isoformat(),
        'prefixes': sorted(shards), 'permits': count, 'parcels': len(permits)
    })
    print(f'Exported {count:,} dated permits for {len(permits):,} parcels in {len(shards)} shards. Release {release}.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='A new directory for the complete snapshot')
    options = parser.parse_args()
    if options.output.exists():
        parser.error('The output directory must be new.')
    build(options.output)

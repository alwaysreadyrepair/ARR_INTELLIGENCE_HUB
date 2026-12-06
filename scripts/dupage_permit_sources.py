"""Shared public ArcGIS parcel download and private permit snapshot format."""

import json
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PARCELS = 'https://services.arcgis.com/neJvtQ4PXvnQ86MJ/ArcGIS/rest/services/AssessmentParcels2025_RealEstateFile2025/FeatureServer/0'
PARCEL_FIELDS = 'OBJECTID,PIN,PROPADDRL1,PROPAPT,PROPCITY,PROPZIP,PROPCLASS,MUNICIPALITY,PARCELSTAT,FCVIMP'


def arcgis_query(layer, **params):
    query = urlencode({'f': 'json', **params})
    request = Request(f'{layer}/query?{query}', headers={'User-Agent': 'ARR Hub public permit snapshot'})
    with urlopen(request, timeout=25) as response:
        result = json.load(response)
    if 'error' in result:
        raise RuntimeError(f"ArcGIS query failed ({result['error'].get('code')})")
    return result


def download(layer, where, fields):
    ids = sorted(arcgis_query(layer, where=where, returnIdsOnly='true')['objectIds'])

    def page(start):
        batch = ids[start:start + 400]
        where_page = f'OBJECTID >= {batch[0]} AND OBJECTID <= {batch[-1]} AND ({where})'
        result = arcgis_query(layer, where=where_page, outFields=fields, returnGeometry='false', orderByFields='OBJECTID')
        rows = [row['attributes'] for row in result['features']]
        if [row['OBJECTID'] for row in rows] != batch:
            raise RuntimeError('Source records changed during download. Collect the release again.')
        return rows

    with ThreadPoolExecutor(max_workers=4) as executor:
        return [row for batch in executor.map(page, range(0, len(ids), 400)) for row in batch]


def text(value):
    return ' '.join((value or '').split())


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def write_release(output, parcels, permits, now, *, dates=None):
    issued = [permit['issuedOn'] for history in permits.values() for permit in history]
    counts = Counter(row['zip'] for row in parcels.values())
    if not issued:
        raise RuntimeError('No eligible permits matched the published parcels.')
    release = now.strftime('%Y%m%dT%H%M%S%fZ')
    directory = output / 'releases' / release
    directory.mkdir(parents=True, exist_ok=False)
    shards = defaultdict(dict)
    for pin, history in sorted(permits.items()):
        shards[pin[:3]][pin] = history
    for prefix, shard in shards.items():
        write_json(directory / f'{prefix}.json', shard)
    write_json(output / 'parcels.json', [parcels[pin] for pin in sorted(parcels)])
    manifest = dict(version=1, release=release, dataAsOf=now.isoformat(), prefixes=sorted(shards), issuedSince=min(issued))
    if dates:
        manifest.update(issuedSince=dates[0], issuedThrough=dates[1])
    write_json(output / 'current.json', manifest)
    print(json.dumps({
        'parcelsByZip': counts, 'parcelsWithPermits': sum(bool(history) for history in permits.values()),
        'permits': len(issued), 'hvac': sum(p['kind'] == 'hvac' for h in permits.values() for p in h),
        'firstIssued': min(issued), 'lastIssued': max(issued)
    }, sort_keys=True))

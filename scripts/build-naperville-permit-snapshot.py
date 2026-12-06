#!/usr/bin/env python3
"""Join public City of Naperville permits to improved DuPage residential parcels."""

import argparse
import json
import re
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PARCELS = 'https://services.arcgis.com/neJvtQ4PXvnQ86MJ/ArcGIS/rest/services/AssessmentParcels2025_RealEstateFile2025/FeatureServer/0'
PERMITS = 'https://services1.arcgis.com/rXJ6QApc2sOtl1Pd/arcgis/rest/services/Building_Permits_View/FeatureServer/0'
ZIPS = ('60540', '60563', '60564', '60565')
TOWNSHIPS = {'05': 'Milton', '07': 'Naperville', '08': 'Lisle'}
PARCEL_FIELDS = 'OBJECTID,PIN,PROPADDRL1,PROPAPT,PROPCITY,PROPZIP,PROPCLASS,MUNICIPALITY,PARCELSTAT,FCVIMP'
PERMIT_FIELDS = 'OBJECTID,PARCELNUMBER,ISSUEDATE,PERMITNUMBER,PERMITTYPE,PERMITWORKCLASS,PERMITSTATUS,DESCRIPTION,TOWNSHIP'
RESIDENTIAL_TYPES = {'RESIDENTIAL', 'RESIDENTIAL: OTHER IMPROVEMENTS', 'SUB-PERMIT'}
MISC_TRADES = {
    'FENCE', 'ELECTRICAL', 'PLUMBING', 'LAWN IRRIGATION SYSTEM',
    'SOLAR/PHOTOVOLTAIC', 'GENERATOR', 'DEVELOPMENT/SITE IMPROVEMENTS'
}
ISSUED_STATUSES = {'COMPLETE', 'EXPIRED', 'ISSUED', 'TEMPORARY OCCUPANCY', 'FINAL INSPECTION PASSED'}
HVAC = re.compile(r'\b(?:HVAC|FURNACES?|BOILERS?|HEAT[ -]PUMPS?|AIR[ -]CONDITION(?:ING|ERS?)|CENTRAL AIR|A\s*/\s*C)\b', re.I)
NO_HVAC = re.compile(r'\b(?:NO|WITHOUT|EXCLUDING)\s+(?:NEW\s+)?(?:HVAC|MECHANICAL|FURNACE|A\s*/\s*C)\b', re.I)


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


def eligible_parcels(rows):
    parcels = {}
    for row in rows:
        pin, zip_code = text(row['PIN']), text(row['PROPZIP'])
        address = text(row['PROPADDRL1'])
        if row['MUNICIPALITY'] != 'Naperville' or row['PROPCLASS'] != 'R' or zip_code not in ZIPS:
            continue
        if text(row['PROPCITY']) != 'NAPERVILLE' or (row['FCVIMP'] or 0) <= 0:
            continue
        if not re.fullmatch(r'[0-9]{10}', pin) or not re.match(r'^[0-9]+\w*\s+\S', address):
            continue
        township = TOWNSHIPS.get(pin[:2])
        if township is None:
            raise RuntimeError('The parcel source returned an unexpected township prefix.')
        parcel = {'pin': pin, 'address': address, 'zip': zip_code, 'township': township}
        if pin in parcels and parcels[pin] != parcel:
            raise RuntimeError('A DuPage PIN has conflicting qualifying addresses.')
        parcels[pin] = parcel
    return parcels


def issued_permits(rows, parcels, today):
    history = {pin: {} for pin in parcels}
    for row in rows:
        # Tyler's DuPage public PIN form appends four zeros to the ten-digit county PIN.
        city_pin = text(row['PARCELNUMBER'])
        pin = city_pin[:10]
        if not re.fullmatch(r'[0-9]{10}0000', city_pin) or pin not in history:
            continue
        if text(row['TOWNSHIP']).casefold() != parcels[pin]['township'].casefold():
            continue
        work_class = text(row['PERMITWORKCLASS'])
        permit_type = text(row['PERMITTYPE'])
        residential = permit_type in RESIDENTIAL_TYPES or (permit_type == 'MISCELLANEOUS' and work_class in MISC_TRADES)
        if not residential or row['PERMITSTATUS'] not in ISSUED_STATUSES:
            continue
        epoch = row['ISSUEDATE']
        if not isinstance(epoch, (int, float)) or not 0 < epoch < 4_102_444_800_000:
            continue
        issued = datetime.fromtimestamp(epoch / 1000, timezone.utc).date()
        number = text(row['PERMITNUMBER'])
        if issued > today or not re.fullmatch(r'[A-Z0-9][A-Z0-9 ./_-]{0,49}', number, re.I):
            continue
        description = text(row['DESCRIPTION'])
        hvac = bool(HVAC.search(description)) and not NO_HVAC.search(description)
        # Publish the official work class and derived HVAC classification. The free-text narrative can include contact details.
        work = work_class or permit_type
        permit = dict(id=number, number=number, issuedOn=issued.isoformat(), description=work, kind='hvac' if hvac else 'other')
        previous = history[pin].get(number)
        if previous is None or (permit['issuedOn'], hvac, work) > (previous['issuedOn'], previous['kind'] == 'hvac', previous['description']):
            history[pin][number] = permit
    return {pin: sorted(permits.values(), key=lambda permit: (permit['issuedOn'], permit['number']), reverse=True)
            for pin, permits in history.items()}


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def build(output, parcels, permits, now):
    issued = [permit['issuedOn'] for history in permits.values() for permit in history]
    counts = Counter(row['zip'] for row in parcels.values())
    if not issued or any(not counts[zip_code] for zip_code in ZIPS):
        raise RuntimeError('Public source results are incomplete for the pilot ZIPs.')
    release = now.strftime('%Y%m%dT%H%M%S%fZ')
    directory = output / 'releases' / release
    directory.mkdir(parents=True, exist_ok=False)
    shards = defaultdict(dict)
    for pin, history in sorted(permits.items()):
        shards[pin[:3]][pin] = history
    for prefix, shard in shards.items():
        write_json(directory / f'{prefix}.json', shard)
    write_json(output / 'parcels.json', [parcels[pin] for pin in sorted(parcels)])
    write_json(output / 'current.json', dict(version=1, release=release, dataAsOf=now.isoformat(),
                                             prefixes=sorted(shards), issuedSince=min(issued)))
    print(json.dumps({
        'parcelsByZip': counts, 'parcelsWithPermits': sum(bool(history) for history in permits.values()),
        'permits': len(issued), 'hvac': sum(p['kind'] == 'hvac' for h in permits.values() for p in h),
        'firstIssued': min(issued), 'lastIssued': max(issued)
    }, sort_keys=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='A new local directory outside the checkout')
    args = parser.parse_args()
    if args.output.exists():
        parser.error('The output directory must be new.')
    now = datetime.now(timezone.utc)
    where = "MUNICIPALITY = 'Naperville' AND PROPCLASS = 'R' AND PROPZIP IN (" + ','.join(repr(zip_code) for zip_code in ZIPS) + ')'
    with ThreadPoolExecutor(max_workers=2) as executor:
        parcel_job = executor.submit(download, PARCELS, where, PARCEL_FIELDS)
        permit_job = executor.submit(download, PERMITS, 'ISSUEDATE IS NOT NULL', PERMIT_FIELDS)
        parcels = eligible_parcels(parcel_job.result())
        permits = issued_permits(permit_job.result(), parcels, now.date())
    build(args.output, parcels, permits, now)


if __name__ == '__main__':
    main()

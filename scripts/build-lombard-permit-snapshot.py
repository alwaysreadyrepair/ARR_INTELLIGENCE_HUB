#!/usr/bin/env python3
"""Match the Village of Lombard issued-permit archive to unique county parcel addresses."""

import argparse
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from pyogrio.raw import read

from dupage_permit_sources import PARCELS, PARCEL_FIELDS, download, text, write_release

ZIP = '60148'
TOWNSHIPS = {'03': 'Addison', '05': 'Milton', '06': 'York'}
COLUMNS = ('USER_Permit_Type', 'USER_Subtype', 'USER_Issue_Date', 'USER_Permit_', 'USER_Address')
DIRECTIONS = {'NORTH': 'N', 'SOUTH': 'S', 'EAST': 'E', 'WEST': 'W'}
SUFFIXES = {
    'AVENUE': 'AVE', 'BOULEVARD': 'BLVD', 'CIRCLE': 'CIR', 'COURT': 'CT', 'DRIVE': 'DR',
    'LANE': 'LN', 'PARKWAY': 'PKWY', 'PLACE': 'PL', 'ROAD': 'RD', 'STREET': 'ST',
    'TERRACE': 'TER', 'TRAIL': 'TRL', 'WAY': 'WAY', 'AV': 'AVE'
}
HVAC = re.compile(r'\b(?:HVAC|FURNACES?|BOILERS?|HEAT[ -]PUMPS?|AIR[ -]CONDITION(?:ING|ERS?)|CENTRAL AIR|A\s*/\s*C)\b', re.I)


def address_key(address):
    words = re.sub(r'[.,]', '', text(address)).upper().split()
    if len(words) < 3 or not re.fullmatch(r'\d+[A-Z]?', words[0]):
        return None
    if len(words) >= 4:
        words[1] = DIRECTIONS.get(words[1], words[1])
    # Keep explicit unit designators and IDs in the key.
    unit = next((i for i in range(2, len(words)) if words[i] in {'APT', 'UNIT', 'SUITE', 'STE', '#'}
                 or words[i].startswith('#')), len(words))
    suffix = unit - 1
    if words[suffix] in DIRECTIONS:
        words[suffix] = DIRECTIONS[words[suffix]]
        suffix -= 1
    words[suffix] = SUFFIXES.get(words[suffix], words[suffix])
    return ' '.join(words)


def parcel_index(rows):
    addresses = defaultdict(set)
    by_pin = {}
    for row in rows:
        address, pin = text(row['PROPADDRL1']), text(row['PIN'])
        normalized = address_key(address)
        if not normalized or not re.fullmatch(r'\d{10}', pin):
            continue
        addresses[normalized].add(pin)
        if (row['MUNICIPALITY'] != 'Lombard' or text(row['PROPCITY']) != 'LOMBARD' or
                row['PROPZIP'] != ZIP or row['PROPCLASS'] != 'R' or (row['FCVIMP'] or 0) <= 0):
            continue
        township = TOWNSHIPS.get(pin[:2])
        if not township:
            raise RuntimeError('Unexpected Lombard residential township prefix.')
        candidate = {'pin': pin, 'address': address, 'zip': ZIP, 'township': township}
        if pin in by_pin and by_pin[pin] != candidate:
            raise RuntimeError('Conflicting Lombard parcel addresses.')
        by_pin[pin] = candidate
    unique = {key: next(iter(pins)) for key, pins in addresses.items() if len(pins) == 1}
    unique = {key: pin for key, pin in unique.items() if pin in by_pin}
    parcels = {pin: by_pin[pin] for pin in unique.values()}
    return parcels, unique


def permits_from_archive(path, parcels, addresses):
    # Use only original issuer fields. The same archive includes applicant and contact columns.
    metadata, _, _, arrays = read(path, layer='Sheet0_Geocoded', columns=COLUMNS, read_geometry=False)
    positions = {field: index for index, field in enumerate(metadata['fields'])}
    by_pin = {pin: {} for pin in parcels}
    issue_dates = []
    counts = Counter()
    for values in zip(*arrays, strict=True):
        permit_type, subtype, issued_text, number, address = (text(values[positions[key]]) for key in COLUMNS)
        if permit_type != 'Residential Building Permit':
            continue
        issued = datetime.strptime(issued_text, '%m/%d/%Y').date().isoformat()
        issue_dates.append(issued)
        if not re.fullmatch(r'[A-Z]{2,3}\d{2}-\d{6,8}', number):
            counts['invalid permit number'] += 1
            continue
        pin = addresses.get(address_key(address))
        if not pin:
            counts['no unique exact match'] += 1
            continue
        history = by_pin[pin]
        record = dict(id=number, number=number, issuedOn=issued, description=subtype or permit_type,
                      kind='hvac' if HVAC.search(subtype) else 'other')
        if number in history and history[number] != record:
            raise RuntimeError('Conflicting Lombard permit number within a parcel.')
        history[number] = record
        counts['matched'] += 1
    print(dict(counts), flush=True)
    return ({pin: sorted(history.values(), key=lambda permit: (permit['issuedOn'], permit['number']), reverse=True)
             for pin, history in by_pin.items()}, (min(issue_dates), max(issue_dates)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('geodatabase', type=Path, help='File Geodatabase from the Village’s public ArcGIS archive')
    parser.add_argument('output', type=Path, help='A new local directory outside the checkout')
    args = parser.parse_args()
    if args.output.exists():
        parser.error('The output directory must be new.')
    county_rows = download(PARCELS, "PROPZIP = '60148'", PARCEL_FIELDS)
    parcels, addresses = parcel_index(county_rows)
    permits, dates = permits_from_archive(args.geodatabase, parcels, addresses)
    write_release(args.output, parcels, permits, datetime.now(timezone.utc), dates=dates)


if __name__ == '__main__':
    main()
